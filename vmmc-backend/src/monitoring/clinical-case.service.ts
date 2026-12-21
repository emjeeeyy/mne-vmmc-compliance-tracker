import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { EmployeeContext } from '../auth/types/role';
import { todayInManila } from '../documents/exam-date';
import { EscalationsService } from '../escalations/escalations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { isPositiveResult } from './clinical-alerts';
import { CloseCriticalCaseDto } from './dto/close-critical-case.dto';
import { EventClassifierService } from './event-classifier.service';
import { ComplianceRecordRow } from './types';
import { manilaYear } from '../common/manila-date';

interface ApprovedExam {
  id: string;
  compliance_record_id: string;
  cxr_result: string;
  genexpert_result: string;
  exam_date: string | null;
  reviewed_at: string | null;
}

export interface ClosedCriticalCase {
  closedAt: string;
  /** Open clinical-alert escalations that were resolved along with the case. */
  escalationsResolved: number;
}

/**
 * Closing a Critical case (team decision, 5 December 2026; the paper does not say who closes one).
 *
 * A positive approved result makes a record CRITICAL and raises a clinical alert. Nothing an administrator does can judge that result;
 * what an administrator can do is record that the physician has cleared the person. The administrator enters the physician's name, the
 * day, and an optional note, and the case closes: the person counts as cleared, the open clinical-alert escalation is
 * resolved, the person is told in the app, and the audit trail records who closed it and on whose clearance.
 *
 * A case does not end with the year (team decision, 8 December 2026): every record of the person that is still CRITICAL
 * is closed by the one clearance, whichever year it belongs to (common/open-cases.ts).
 *
 * The record's status and the event are written by the classifier (it is the only writer of `events` and of
 * `compliance_records.status/clinical_status`); this service checks the request, calls it, and does the follow-through.
 */
@Injectable()
export class ClinicalCaseService {
  private readonly logger = new Logger(ClinicalCaseService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly eventClassifier: EventClassifierService,
    private readonly escalationsService: EscalationsService,
    private readonly auditService: AuditService,
  ) {}

  async close(
    admin: EmployeeContext,
    employeeId: string,
    dto: CloseCriticalCaseDto,
    now: Date = new Date(),
  ): Promise<ClosedCriticalCase> {
    if (admin.role !== 'ADMIN') {
      throw new ForbiddenException(
        'Only an administrator can close a critical case.',
      );
    }
    // The same rule as a document review: nobody signs off their own result.
    if (admin.id === employeeId) {
      throw new ForbiddenException('You cannot close your own critical case.');
    }
    if (dto.clearanceDate > todayInManila(now)) {
      throw new BadRequestException(
        'The clearance date cannot be in the future. Enter the day the physician cleared the person.',
      );
    }

    const client = this.supabaseService.getClient();
    const { data: open, error: openError } = await client
      .from('compliance_records')
      .select(
        'id, employee_id, cycle_year, birthday_date, window_open_date, due_date, status, clinical_status',
      )
      .eq('employee_id', employeeId)
      .eq('clinical_status', 'CRITICAL')
      .order('cycle_year', { ascending: false })
      .returns<ComplianceRecordRow[]>();
    if (openError) throw openError;
    if (!open?.length) {
      const { data: current } = await client
        .from('compliance_records')
        .select('id')
        .eq('employee_id', employeeId)
        .eq('cycle_year', manilaYear(now))
        .maybeSingle();
      if (!current) {
        throw new NotFoundException(
          'This person has no compliance record for the current year.',
        );
      }
      throw new ConflictException(
        'This person has no open critical case. It may already have been closed.',
      );
    }

    const { data: exams, error: examsError } = await client
      .from('documents')
      .select(
        'id, compliance_record_id, cxr_result, genexpert_result, exam_date, reviewed_at',
      )
      .in(
        'compliance_record_id',
        open.map((record) => record.id),
      )
      .eq('review_status', 'APPROVED')
      .order('reviewed_at', { ascending: true })
      .returns<ApprovedExam[]>();
    if (examsError) throw examsError;
    const approved = exams ?? [];

    // The physician cannot have cleared the person before the exam that found the result was taken.
    const examDays = approved
      .filter(isPositiveResult)
      .map((exam) => exam.exam_date)
      .filter((day): day is string => Boolean(day))
      .sort();
    const latestExamDay = examDays[examDays.length - 1];
    if (latestExamDay && dto.clearanceDate < latestExamDay) {
      throw new BadRequestException(
        `The clearance date cannot be before the exam that found the result (taken ${latestExamDay}).`,
      );
    }

    const note = dto.note?.trim() || null;
    let closedAny = false;
    let escalationsResolved = 0;
    // Newest year first. Each one is finished completely (record, escalation, audit) before the next is started.
    for (const record of open) {
      const closed = await this.eventClassifier.closeCriticalCase(
        record,
        {
          physicianName: dto.physicianName,
          clearanceDate: dto.clearanceDate,
          note,
          recordedById: admin.id,
        },
        approved.find((exam) => exam.compliance_record_id === record.id)
          ?.reviewed_at ?? null,
        now,
      );
      if (!closed) continue; // someone else closed this one a moment ago
      closedAny = true;

      // The case is closed from here on, so nothing below may make the request fail: a retry would only be told it is closed.
      let resolved = 0;
      try {
        resolved = await this.escalationsService.resolveForRecord(record.id);
      } catch (error) {
        this.logger.error(
          `Closed the critical case of record ${record.id} but could not resolve its escalation: ${String(error)}`,
        );
      }
      escalationsResolved += resolved;

      await this.auditService.log({
        actorId: admin.id,
        action: 'CRITICAL_CASE_CLOSED',
        entityType: 'compliance-record',
        entityId: record.id,
        before: { clinicalStatus: 'CRITICAL', status: record.status },
        after: {
          clinicalStatus: 'COMPLIANT',
          physicianName: dto.physicianName,
          clearanceDate: dto.clearanceDate,
          note,
          escalationsResolved: resolved,
        },
      });
    }
    if (!closedAny) {
      throw new ConflictException(
        'This case was closed a moment ago by someone else.',
      );
    }

    return { closedAt: now.toISOString(), escalationsResolved };
  }
}
