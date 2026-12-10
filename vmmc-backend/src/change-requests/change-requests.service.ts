import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { EMPLOYMENT_STATUS_LABELS, normalizeEmploymentStatus } from '../common/employment-status';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { EventClassifierService } from '../monitoring/event-classifier.service';
import { SupabaseService } from '../supabase/supabase.service';
import { CreateChangeRequestDto } from './dto/create-change-request.dto';
import { RejectChangeRequestDto } from './dto/reject-change-request.dto';
import { ChangeRequestRow, EditableField } from './types';

/** job_title/birth_date/employment_status map straight onto an employees column;
 * department_code is handled separately in both directions since the stored value
 * (a department_id) and the human-facing one (its code) aren't the same string. */
const DIRECT_COLUMN: Partial<Record<EditableField, string>> = {
  job_title: 'job_title',
  birth_date: 'birth_date',
  employment_status: 'employment_status',
};

/** How each field reads in a sentence ("your job title"). */
const FIELD_LABELS: Record<EditableField, string> = {
  job_title: 'job title',
  birth_date: 'birth date',
  employment_status: 'employment status',
  department_code: 'department',
};

/** The sentence the requester reads in their notification list when a request is decided. Pure, so the wording is tested. */
export function describeDecision(
  fieldName: string,
  requestedValue: string,
  outcome: 'APPROVED' | 'REJECTED',
  reviewNotes?: string | null,
): string {
  const label = FIELD_LABELS[fieldName as EditableField] ?? fieldName;
  const status = fieldName === 'employment_status' ? normalizeEmploymentStatus(requestedValue) : null;
  const value = status ? EMPLOYMENT_STATUS_LABELS[status] : requestedValue;
  if (outcome === 'APPROVED') {
    const approved = `Your request to change your ${label} to "${value}" was approved.`;
    // The yearly exam dates come from the birth month, and approval now moves them (ComplianceRecordService.refreshCycleDates).
    return fieldName === 'birth_date' ? `${approved} Your exam window and deadline now follow the new date.` : approved;
  }
  const notes = reviewNotes?.trim();
  return `Your request to change your ${label} to "${value}" was not approved.${notes ? ` Reason: ${notes}` : ''}`;
}

interface ReviewerInfo {
  employee_id: string;
  full_name: string;
  job_title: string | null;
}

@Injectable()
export class ChangeRequestsService {
  private readonly logger = new Logger(ChangeRequestsService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly eventClassifier: EventClassifierService,
    private readonly complianceRecordService: ComplianceRecordService,
  ) {}

  async create(currentUser: EmployeeContext, dto: CreateChangeRequestDto) {
    const client = this.supabaseService.getClient();

    // An administrator approves every request, so one made for their own record could be approved by them alone.
    if (currentUser.role === 'ADMIN') {
      throw new BadRequestException('Administrators review change requests; they cannot ask for one on their own record.');
    }

    if (dto.fieldName === 'department_code') {
      const dept = await this.findDepartmentByCode(dto.requestedValue);
      if (!dept) throw new BadRequestException(`No department with code "${dto.requestedValue}".`);
    }
    if (dto.fieldName === 'birth_date' && Number.isNaN(Date.parse(dto.requestedValue))) {
      throw new BadRequestException('requestedValue must be a valid date for birth_date.');
    }
    // Employment status is a fixed list, not free text: an approved "On leave" or "resigned" used to be written as typed, and
    // since every report filters on exactly ACTIVE the person silently vanished from all of them while still being messaged.
    let requestedValue = dto.requestedValue;
    if (dto.fieldName === 'employment_status') {
      const status = normalizeEmploymentStatus(dto.requestedValue);
      if (!status) throw new BadRequestException('Employment status must be Active or Inactive.');
      requestedValue = status;
    }

    const currentValue = await this.captureCurrentValue(currentUser, dto.fieldName);

    const { data, error } = await client
      .from('change_requests')
      .insert({
        employee_id: currentUser.id,
        field_name: dto.fieldName,
        current_value: currentValue,
        requested_value: requestedValue,
        reason: dto.reason,
      })
      .select('*')
      .single<ChangeRequestRow>();
    if (error) throw new BadRequestException(error.message);
    return this.toResponse(data);
  }

  async findMine(currentUser: EmployeeContext) {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('change_requests')
      .select('*')
      .eq('employee_id', currentUser.id)
      .order('created_at', { ascending: false })
      .returns<ChangeRequestRow[]>();
    if (error) throw new BadRequestException(error.message);
    return (data ?? []).map((r) => this.toResponse(r));
  }

  /** ADMIN-only — every pending request across every employee, oldest first (same
   * triage order as the document Review Queue). */
  async findPending() {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('change_requests')
      .select('*, employees!change_requests_employee_id_fkey(employee_id, full_name, job_title)')
      .eq('status', 'PENDING')
      .order('created_at', { ascending: true });
    if (error) throw new BadRequestException(error.message);
    return (data ?? []).map((r) => this.toResponse(r, true));
  }

  async approve(currentUser: EmployeeContext, id: string) {
    const request = await this.getPendingOrThrow(id);
    await this.applyApproved(request);
    if (request.field_name === 'birth_date') await this.refreshExamDates(request);

    const { data, error } = await this.supabaseService
      .getClient()
      .from('change_requests')
      .update({ status: 'APPROVED', reviewed_by: currentUser.id, reviewed_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single<ChangeRequestRow>();
    if (error) throw new BadRequestException(error.message);
    await this.tellRequester(request, 'APPROVED', null);
    return this.toResponse(data);
  }

  async reject(currentUser: EmployeeContext, id: string, dto: RejectChangeRequestDto) {
    const request = await this.getPendingOrThrow(id);

    const { data, error } = await this.supabaseService
      .getClient()
      .from('change_requests')
      .update({
        status: 'REJECTED',
        reviewed_by: currentUser.id,
        reviewed_at: new Date().toISOString(),
        review_notes: dto.reviewNotes ?? null,
      })
      .eq('id', id)
      .select('*')
      .single<ChangeRequestRow>();
    if (error) throw new BadRequestException(error.message);
    await this.tellRequester(request, 'REJECTED', dto.reviewNotes ?? null);
    return this.toResponse(data);
  }

  /** A new birth date moves the exam's window and deadline. If that fails, the request stays pending (nothing is marked
   * approved) and the admin sees why, rather than the birth date changing while the deadline silently stays on the old month.
   * Approving again is safe: the employee update is the same value and the dates are recomputed from it. */
  private async refreshExamDates(request: ChangeRequestRow) {
    try {
      await this.complianceRecordService.refreshCycleDates(request.employee_id);
    } catch (error) {
      this.logger.error(`Birth date saved but the exam dates were not refreshed for change request ${request.id}: ${error instanceof Error ? error.message : String(error)}`);
      throw new BadRequestException('The new birth date was saved, but the exam dates could not be refreshed. Please press Approve again.');
    }
  }

  /** Tells the person who asked that their request was decided (an in-app notice; see classifyChangeRequestDecided). The
   * decision is already saved, so a failure here is logged and never turns a successful approval into an error. */
  private async tellRequester(request: ChangeRequestRow, outcome: 'APPROVED' | 'REJECTED', reviewNotes: string | null) {
    try {
      await this.eventClassifier.classifyChangeRequestDecided(
        request.id,
        request.employee_id,
        outcome,
        describeDecision(request.field_name, request.requested_value, outcome, reviewNotes),
      );
    } catch (error) {
      this.logger.error(`Could not notify the requester of change request ${request.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async getPendingOrThrow(id: string): Promise<ChangeRequestRow> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('change_requests')
      .select('*')
      .eq('id', id)
      .maybeSingle<ChangeRequestRow>();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('Change request not found.');
    if (data.status !== 'PENDING') {
      throw new BadRequestException(`This request has already been ${data.status.toLowerCase()}.`);
    }
    return data;
  }

  private async findDepartmentByCode(code: string): Promise<{ id: string } | null> {
    const { data } = await this.supabaseService
      .getClient()
      .from('departments')
      .select('id')
      .eq('code', code.toUpperCase())
      .maybeSingle();
    return data;
  }

  private async captureCurrentValue(currentUser: EmployeeContext, field: EditableField): Promise<string | null> {
    if (field === 'department_code') {
      const { data } = await this.supabaseService
        .getClient()
        .from('employees')
        .select('departments!employees_department_id_fkey(code)')
        .eq('id', currentUser.id)
        .maybeSingle();
      const dept = Array.isArray(data?.departments) ? data?.departments[0] : data?.departments;
      return dept?.code ?? null;
    }
    const column = DIRECT_COLUMN[field]!;
    const { data } = await this.supabaseService.getClient().from('employees').select(column).eq('id', currentUser.id).maybeSingle();
    return (data as Record<string, string | null> | null)?.[column] ?? null;
  }

  /** The one place that actually mutates the employee record — only reachable via approve(),
   * which only ever runs after getPendingOrThrow(), so this never double-applies a request. */
  private async applyApproved(request: ChangeRequestRow) {
    const client = this.supabaseService.getClient();

    if (request.field_name === 'department_code') {
      const dept = await this.findDepartmentByCode(request.requested_value);
      if (!dept) throw new BadRequestException(`No department with code "${request.requested_value}" — cannot approve.`);
      const { error } = await client
        .from('employees')
        .update({ department_id: dept.id, updated_at: new Date().toISOString() })
        .eq('id', request.employee_id);
      if (error) throw new BadRequestException(error.message);
      return;
    }

    const column = DIRECT_COLUMN[request.field_name as EditableField]!;
    let value = request.requested_value;
    if (request.field_name === 'employment_status') {
      // A request made before the list was fixed may hold free text: it must not be written as typed.
      const status = normalizeEmploymentStatus(value);
      if (!status) {
        throw new BadRequestException(`"${value}" is not a valid employment status (Active or Inactive), so this request cannot be approved. Reject it instead.`);
      }
      value = status;
    }
    const { error } = await client
      .from('employees')
      .update({ [column]: value, updated_at: new Date().toISOString() })
      .eq('id', request.employee_id);
    if (error) throw new BadRequestException(error.message);
  }

  private toResponse(row: ChangeRequestRow & { employees?: ReviewerInfo | ReviewerInfo[] }, withEmployee = false) {
    const employee = withEmployee ? (Array.isArray(row.employees) ? row.employees[0] : row.employees) : undefined;
    return {
      id: row.id,
      fieldName: row.field_name,
      currentValue: row.current_value,
      requestedValue: row.requested_value,
      reason: row.reason,
      status: row.status,
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at,
      reviewNotes: row.review_notes,
      createdAt: row.created_at,
      ...(employee && {
        employee: { employeeId: employee.employee_id, fullName: employee.full_name, jobTitle: employee.job_title },
      }),
    };
  }
}
