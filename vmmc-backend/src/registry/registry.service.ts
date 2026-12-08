import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SCREENING_EXEMPT_ROLE } from '../common/screened';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { isPositiveResult } from '../monitoring/clinical-alerts';
import { SupabaseService } from '../supabase/supabase.service';
import {
  ApprovedApeRow,
  buildApeRows,
  buildImmunizationRows,
  buildPepRows,
  buildPreEmploymentRows,
  ClinicalClosureRow,
  CycleRecordRow,
  ImmunizationRow,
  nextCycleDueDate,
  PepLogRow,
  PersonRow,
  PreEmploymentRow,
} from './registry-builders';
import type { ApeRegistryRow, ClearanceCertificate, ImmunizationRegistryRow, PepRegistryRow, PreEmploymentRegistryRow } from './types';
import { ACTIVE_STATUS } from '../common/employment-status';
import { manilaDayStart, todayInManila } from '../common/manila-date';
import { openCases } from '../common/open-cases';
import { readPages } from '../common/read-pages';
import { currentExam, currentExams, examYears } from '../compliance/current-exam';

const SIGNATURE_BUCKET = 'signatures';
/** Long enough to open the certificate, review it and print it; the page re-fetches on every open. */
const SIGNATURE_URL_TTL_SECONDS = 900;

const PERSON_SELECT = 'id, employee_id, full_name, job_title, departments!employees_department_id_fkey ( name, code )';

/** Read models for the admin "Modules Registry": one row per active employee for each of the four tracking
 * modules, already bucketed and sorted. Searching and the status filter are applied by the page — the
 * data is one small table per module, so a keystroke never needs another round trip. */
@Injectable()
export class RegistryService {
  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly complianceRecordService: ComplianceRecordService,
  ) {}

  /** `excludeAdmins` leaves administrators (HR) out (common/screened.ts): true for the exam and pre-employment tabs, which are
   * duties of the people being screened. False for the exposure and immunization tabs: an exposure is an incident that can
   * happen to anyone in the building, and vaccines are usually required of everyone who works there. The "Add Health Record"
   * person picker is built from these lists, so it follows the same rule. */
  private async activePeople(excludeAdmins = false): Promise<PersonRow[]> {
    let query = this.supabaseService.getClient().from('employees').select(PERSON_SELECT).eq('employment_status', ACTIVE_STATUS);
    if (excludeAdmins) query = query.neq('role', SCREENING_EXEMPT_ROLE);
    const { data, error } = await query.order('full_name').returns<PersonRow[]>();
    if (error) throw error;
    return data ?? [];
  }

  async getApe(): Promise<ApeRegistryRow[]> {
    const today = todayInManila();
    await this.complianceRecordService.ensureCurrentCycleRecords(today);
    const client = this.supabaseService.getClient();
    const [lastYear] = examYears(today);

    type YearRecordRow = CycleRecordRow & { cycle_year: number; window_open_date: string };
    const [people, records, approved, closures, open] = await Promise.all([
      this.activePeople(true),
      readPages<YearRecordRow>((from, to) =>
        client
          .from('compliance_records')
          .select('employee_id, cycle_year, window_open_date, status, clinical_status, due_date, approved_document_id')
          .in('cycle_year', examYears(today))
          .order('id')
          .range(from, to)
          .returns<YearRecordRow[]>(),
      ),
      client
        .from('documents')
        .select('id, employee_id, exam_date, cxr_result, genexpert_result')
        .eq('doc_type', 'APE')
        .eq('review_status', 'APPROVED')
        .returns<ApprovedApeRow[]>(),
      // Who cleared the people whose Critical case was closed lately (the physician's name and day are in the event).
      client
        .from('events')
        .select('employee_id, detected_at, payload')
        .eq('event_subtype', 'CRITICAL_CASE_CLOSED')
        .gte('detected_at', manilaDayStart(`${lastYear}-01-01`))
        .returns<ClinicalClosureRow[]>(),
      openCases(client),
    ]);
    if (approved.error) throw approved.error;
    if (closures.error) throw closures.error;
    return buildApeRows(people, currentExams(records, today), approved.data ?? [], today, closures.data ?? [], open);
  }

  async getPreEmployment(): Promise<PreEmploymentRegistryRow[]> {
    const [people, records] = await Promise.all([
      this.activePeople(true),
      this.supabaseService
        .getClient()
        .from('pre_employment')
        .select('employee_id, screening_result, fit_for_duty, cleared_at')
        .returns<PreEmploymentRow[]>(),
    ]);
    if (records.error) throw records.error;
    return buildPreEmploymentRows(people, records.data ?? []);
  }

  async getPep(): Promise<PepRegistryRow[]> {
    const [people, logs] = await Promise.all([
      this.activePeople(),
      this.supabaseService
        .getClient()
        .from('pep_logs')
        .select('id, employee_id, exposure_date, exposure_type, prophylaxis_status, follow_up_date')
        .returns<PepLogRow[]>(),
    ]);
    if (logs.error) throw logs.error;
    return buildPepRows(people, logs.data ?? []);
  }

  async getImmunizations(): Promise<ImmunizationRegistryRow[]> {
    const [people, doses] = await Promise.all([
      this.activePeople(),
      this.supabaseService
        .getClient()
        .from('immunizations')
        .select('employee_id, vaccine_type, dose, administered_date, next_due_date')
        .returns<ImmunizationRow[]>(),
    ]);
    if (doses.error) throw doses.error;
    return buildImmunizationRows(people, doses.data ?? []);
  }

  /** Data for the printable Annual TB Health Clearance Certificate. Only ever issued for a person who is
   * actually cleared on the exam they are on (approved APE, signed by the reviewing admin, no CRITICAL finding) — a
   * certificate that declares someone fit for duty must not be obtainable for anyone else. */
  async getClearanceCertificate(employeeId: string): Promise<ClearanceCertificate> {
    const client = this.supabaseService.getClient();
    const today = todayInManila();

    const { data: employee } = await client
      .from('employees')
      .select('id, employee_id, full_name, job_title, departments!employees_department_id_fkey ( name )')
      .eq('id', employeeId)
      .maybeSingle<{ id: string; employee_id: string; full_name: string; job_title: string | null; departments: { name: string } | { name: string }[] | null }>();
    if (!employee) throw new NotFoundException('Employee not found.');

    const { data: records } = await client
      .from('compliance_records')
      .select('cycle_year, window_open_date, status, clinical_status, due_date, approved_document_id')
      .eq('employee_id', employeeId)
      .in('cycle_year', examYears(today))
      .returns<{ cycle_year: number; window_open_date: string; status: string; clinical_status: string; due_date: string; approved_document_id: string | null }[]>();
    const record = currentExam(records ?? [], today);
    if (!record || record.status !== 'COMPLIANT' || !record.approved_document_id) {
      throw new ConflictException('A clearance certificate can only be issued once the annual physical exam has been approved.');
    }
    if (record.clinical_status === 'CRITICAL' || (await openCases(client, employeeId)).size > 0) {
      throw new ConflictException('A clearance certificate cannot be issued while a clinical alert is open for this person.');
    }

    const { data: document } = await client
      .from('documents')
      .select('cxr_result, genexpert_result, exam_date, reviewed_at, reviewed_by, signature_id')
      .eq('id', record.approved_document_id)
      .maybeSingle<{
        cxr_result: ClearanceCertificate['cxrResult'];
        genexpert_result: ClearanceCertificate['genexpertResult'];
        exam_date: string | null;
        reviewed_at: string | null;
        reviewed_by: string | null;
        signature_id: string | null;
      }>();
    if (!document?.reviewed_at || !document.reviewed_by) {
      throw new ConflictException('The approved exam has no reviewer on record, so a certificate cannot be issued.');
    }
    // A person cleared after a positive result is cleared by the physician, not by this exam. The certificate prints the exam's
    // findings beside "fit for duty", so for a positive exam it would contradict itself, and HR cannot declare fitness.
    if (isPositiveResult({ cxr_result: document.cxr_result, genexpert_result: document.genexpert_result })) {
      throw new ConflictException("A clearance certificate is not issued for a positive result, even after the physician's clearance has been recorded.");
    }

    const { data: reviewer } = await client
      .from('employees')
      .select('full_name, job_title')
      .eq('id', document.reviewed_by)
      .maybeSingle<{ full_name: string; job_title: string | null }>();

    const signatureUrl = await this.signatureUrl(document.signature_id);
    const department = Array.isArray(employee.departments) ? employee.departments[0] : employee.departments;

    return {
      employee: { fullName: employee.full_name, employeeId: employee.employee_id, jobTitle: employee.job_title, department: department?.name ?? 'Unassigned' },
      cxrResult: document.cxr_result,
      genexpertResult: document.genexpert_result,
      examDate: document.exam_date,
      issuedAt: document.reviewed_at,
      validUntil: nextCycleDueDate(record.due_date),
      signatory: { fullName: reviewer?.full_name ?? 'TB DOTS', jobTitle: reviewer?.job_title ?? null, signatureUrl },
    };
  }

  /** The reviewer's signature image, or null: a missing or unsignable image must not block printing the certificate. */
  private async signatureUrl(signatureId: string | null): Promise<string | null> {
    if (!signatureId) return null;
    const client = this.supabaseService.getClient();
    const { data: signature } = await client.from('digital_signatures').select('signature_path').eq('id', signatureId).maybeSingle<{ signature_path: string }>();
    if (!signature) return null;
    const { data } = await client.storage.from(SIGNATURE_BUCKET).createSignedUrl(signature.signature_path, SIGNATURE_URL_TTL_SECONDS);
    return data?.signedUrl ?? null;
  }
}
