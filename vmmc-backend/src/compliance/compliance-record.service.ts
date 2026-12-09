import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { SCREENING_EXEMPT_ROLE } from '../common/screened';
import { EmployeeContext } from '../auth/types/role';
import { computeCycleDates, timelineStatus } from './sla-evaluator';
import { currentExam, examForUpload, examYears } from './current-exam';
import { DossierResponse, TrackerEntry } from './types';
import { ACTIVE_STATUS } from '../common/employment-status';
import { todayInManila } from '../common/manila-date';
import { apeBucket } from '../common/clearance-bucket';
import { openCases } from '../common/open-cases';
import { readPages } from '../common/read-pages';

interface EmployeeRow {
  id: string;
  employee_id: string;
  full_name: string;
  job_title: string | null;
  email: string;
  phone: string | null;
  department_id: string;
  departments: { id: string; name: string; code: string } | { id: string; name: string; code: string }[];
  compliance_records: ComplianceRecordRow[];
}

interface ComplianceRecordRow {
  cycle_year: number;
  status: TrackerEntry['status'];
  clinical_status: TrackerEntry['clinicalStatus'];
  due_date: string;
  window_open_date: string;
  birthday_date: string;
  approved_document_id: string | null;
}

interface ApprovedDocumentRow {
  id: string;
  cxr_result: TrackerEntry['cxrResult'];
  genexpert_result: TrackerEntry['genexpertResult'];
  exam_date: string | null;
}

function firstDept(dept: EmployeeRow['departments']) {
  return Array.isArray(dept) ? dept[0] : dept;
}

/** How many people's records are looked up in one request, so the list of ids stays short enough to send. */
const PEOPLE_PER_REQUEST = 50;

const RECORD_SELECT =
  'cycle_year, status, clinical_status, due_date, window_open_date, birthday_date, approved_document_id';

@Injectable()
export class ComplianceRecordService {
  constructor(private readonly supabaseService: SupabaseService) {}

  // This was previously re-checked (SLA lookup + full active-employee fetch + upsert) on every
  // single tracker/dossier read, which measurably slowed those endpoints down for no benefit,
  // so once the records have been checked today, re-checking them again on a read is pure overhead.
  // Remembered per day (next year's record appears on the day its window opens), and ONLY after the upsert
  // really succeeded (it used to be marked done even when the write failed, so one dropped connection meant
  // no records for the whole process lifetime). Two things keep the cache from hiding a new hire:
  //  - the daily scan passes `force`, so everyone added since the last scan gets a record that day;
  //  - `getCurrentCycleRecordId` creates a person's own record on the spot if it is missing (below).
  private ensuredDay: string | null = null;
  private readonly logger = new Logger(ComplianceRecordService.name);

  private async loadApeSla() {
    const { data } = await this.supabaseService
      .getClient()
      .from('sla_definitions')
      .select('id, first_reminder_days_before_birthday')
      .eq('tracking_type', 'APE')
      .eq('active', true)
      .maybeSingle();
    return data as { id: string; first_reminder_days_before_birthday: number } | null;
  }

  private buildRecordRow(
    employee: { id: string; birth_date: string },
    apeSla: { id: string; first_reminder_days_before_birthday: number },
    cycleYear: number,
  ) {
    const dates = computeCycleDates(new Date(employee.birth_date), cycleYear, apeSla.first_reminder_days_before_birthday);
    return {
      employee_id: employee.id,
      sla_definition_id: apeSla.id,
      cycle_year: cycleYear,
      birthday_date: dates.birthdayDate,
      window_open_date: dates.windowOpenDate,
      due_date: dates.dueDate,
    };
  }

  /** The rows to have today: this year's, and next year's too once its window has opened (a birthday in early January opens
   * it in December).
   *
   * An exam is owed only if the person was already hired when its window opened, so someone who has just joined is not
   * overdue for a deadline from before their time. They get the first one they do owe, even while it is still ahead.
   * With no hire date on file every exam is owed, so a real missed one is never hidden (team decision, 9 December 2026). */
  private buildDueRows(
    employee: { id: string; birth_date: string; date_hired?: string | null },
    apeSla: { id: string; first_reminder_days_before_birthday: number },
    today: string,
  ) {
    const [, ...years] = examYears(today);
    const owed = years
      .map((year) => this.buildRecordRow(employee, apeSla, year))
      .filter((row) => !employee.date_hired || row.window_open_date >= employee.date_hired);
    const now = owed.filter((row) => row.cycle_year === years[0] || row.window_open_date <= today);
    return now.length > 0 ? now : owed.slice(0, 1);
  }

  /** Idempotent: creates the compliance_records rows due today for every active employee under
   * the APE SLA, but never touches status/clinical_status on a row that already exists.
   * `force` skips the once-a-day cache (the daily scan uses it, to pick up people added since). */
  async ensureCurrentCycleRecords(today: string = todayInManila(), options: { force?: boolean } = {}) {
    if (!options.force && this.ensuredDay === today) return;
    const client = this.supabaseService.getClient();

    const apeSla = await this.loadApeSla();
    if (!apeSla) return;

    const { data: employees } = await client
      .from('employees')
      .select('id, birth_date, date_hired')
      .eq('employment_status', ACTIVE_STATUS)
      .neq('role', SCREENING_EXEMPT_ROLE); // administrators are not screened (common/screened.ts)
    if (!employees || employees.length === 0) return;

    const rows = employees.flatMap((employee) => this.buildDueRows(employee, apeSla, today));

    const { error } = await client
      .from('compliance_records')
      .upsert(rows, { onConflict: 'employee_id,sla_definition_id,cycle_year', ignoreDuplicates: true });
    if (error) {
      // Not cached, even when today was already checked before this forced run, so the next call tries again.
      this.ensuredDay = null;
      this.logger.error(`Could not create the compliance records due on ${today}: ${error.message}`);
      return;
    }

    this.ensuredDay = today;
  }

  /** The id of the compliance record a file sent today counts for (current-exam.ts) — documents link to this. If the person
   * has no record yet (a new hire added since the last scan, in a server that has been up a while), it is created now, so
   * their upload links to a real record and its approval changes something, instead of silently doing nothing.
   * Administrators and people who are not active are not screened and get none (null). */
  async getCurrentCycleRecordId(employeeId: string, today: string = todayInManila()): Promise<string | null> {
    await this.ensureCurrentCycleRecords(today);
    const existing = await this.findUploadRecordId(employeeId, today);
    if (existing) return existing;
    return this.createRecordFor(employeeId, today);
  }

  private async findUploadRecordId(employeeId: string, today: string): Promise<string | null> {
    const { data } = await this.supabaseService
      .getClient()
      .from('compliance_records')
      .select('id, cycle_year, status, window_open_date')
      .eq('employee_id', employeeId)
      .in('cycle_year', examYears(today))
      .returns<{ id: string; cycle_year: number; status: string; window_open_date: string }[]>();
    return examForUpload(data ?? [], today)?.id ?? null;
  }

  private async createRecordFor(employeeId: string, today: string): Promise<string | null> {
    const client = this.supabaseService.getClient();
    const { data: employee } = await client
      .from('employees')
      .select('id, birth_date, date_hired')
      .eq('id', employeeId)
      .eq('employment_status', ACTIVE_STATUS)
      .neq('role', SCREENING_EXEMPT_ROLE)
      .maybeSingle();
    if (!employee) return null;
    const apeSla = await this.loadApeSla();
    if (!apeSla) return null;

    const { error } = await client
      .from('compliance_records')
      .upsert(this.buildDueRows(employee, apeSla, today), { onConflict: 'employee_id,sla_definition_id,cycle_year', ignoreDuplicates: true });
    if (error) {
      this.logger.error(`Could not create a compliance record on demand: ${error.message}`);
      return null;
    }
    return this.findUploadRecordId(employeeId, today);
  }

  /** An approved birth-date change: moves the birthday, window and deadline of the exam the person is on, and of any after
   * it, to the person's stored birth date.
   *
   * The three dates are written once, when the record is created, so before this an approved change updated only the
   * employee row and the exam deadline stayed on the old birth month (found in the 5 Dec 2026 paper check). Left alone:
   *  - a record that is already cleared (COMPLIANT): that clearance stands, and the next record is made from the new date;
   *  - exams before the one the person is on (history), and a person with no record yet (theirs is created from the new date).
   * The timeline status is re-derived from the new dates (timelineStatus), so a person who was OVERDUE against the old month is
   * not left OVERDUE with a deadline that is still ahead. Events already sent against the old dates are append-only and stay;
   * the scan does not repeat a reminder type it has already sent for the record.
   *
   * Throws if the database fails, so the approval can say so and be retried (the update is the same each time).
   * Returns true when a record was changed. */
  async refreshCycleDates(employeeId: string, now: Date = new Date()): Promise<boolean> {
    const today = todayInManila(now);
    const client = this.supabaseService.getClient();

    const { data: employee, error: employeeError } = await client
      .from('employees')
      .select('id, birth_date')
      .eq('id', employeeId)
      .maybeSingle<{ id: string; birth_date: string }>();
    if (employeeError) throw new Error(employeeError.message);
    if (!employee) return false;

    const { data: records, error: recordError } = await client
      .from('compliance_records')
      .select('id, cycle_year, status, birthday_date, window_open_date, due_date')
      .eq('employee_id', employeeId)
      .in('cycle_year', examYears(today))
      .returns<{ id: string; cycle_year: number; status: TrackerEntry['status']; birthday_date: string; window_open_date: string; due_date: string }[]>();
    if (recordError) throw new Error(recordError.message);
    const onNow = currentExam(records ?? [], today);
    const open = (records ?? []).filter((r) => onNow && r.cycle_year >= onNow.cycle_year && r.status !== 'COMPLIANT');
    if (open.length === 0) return false;

    const apeSla = await this.loadApeSla();
    if (!apeSla) return false;

    let changed = false;
    for (const record of open) {
      const dates = computeCycleDates(new Date(employee.birth_date), record.cycle_year, apeSla.first_reminder_days_before_birthday);
      const status = timelineStatus(dates, today);
      if (
        dates.birthdayDate === record.birthday_date &&
        dates.windowOpenDate === record.window_open_date &&
        dates.dueDate === record.due_date &&
        status === record.status
      ) {
        continue;
      }

      const { error } = await client
        .from('compliance_records')
        .update({
          birthday_date: dates.birthdayDate,
          window_open_date: dates.windowOpenDate,
          due_date: dates.dueDate,
          status,
          updated_at: now.toISOString(),
        })
        .eq('id', record.id);
      if (error) throw new Error(error.message);
      changed = true;
    }
    return changed;
  }

  /** A staff list corrected the birth or hire date of people who have never signed in, so their exam records were made from
   * the wrong dates. A record nothing refers to is removed, to be made again from the right ones (the caller then runs
   * `ensureCurrentCycleRecords`). A record that a notice or a file refers to is history: it stays, with its dates moved.
   * Earlier years and cleared exams are never removed.
   *
   * Returns how many people are left with a record that, going by their hire date, they do not owe, for someone to look at.
   * Throws if the database fails. */
  async redoExamRecords(employeeIds: string[], now: Date = new Date()): Promise<number> {
    const today = todayInManila(now);
    const thisYear = examYears(today)[1];
    let toCheck = 0;

    for (let start = 0; start < employeeIds.length; start += PEOPLE_PER_REQUEST) {
      toCheck += await this.redoGroup(employeeIds.slice(start, start + PEOPLE_PER_REQUEST), thisYear, now);
    }
    return toCheck;
  }

  private async redoGroup(employeeIds: string[], thisYear: number, now: Date): Promise<number> {
    const client = this.supabaseService.getClient();
    const { data: records, error } = await client
      .from('compliance_records')
      .select('id, employee_id, cycle_year, status')
      .in('employee_id', employeeIds)
      .returns<{ id: string; employee_id: string; cycle_year: number; status: string }[]>();
    if (error) throw new Error(error.message);
    if (!records || records.length === 0) return 0;

    const recordIds = records.map((r) => r.id);
    const referenced = async (table: 'events' | 'documents') =>
      readPages<{ compliance_record_id: string }>((from, to) =>
        client.from(table).select('compliance_record_id').in('compliance_record_id', recordIds).order('id').range(from, to),
      );
    const used = new Set((await Promise.all([referenced('events'), referenced('documents')])).flat().map((r) => r.compliance_record_id));

    const removable = records.filter((r) => r.cycle_year >= thisYear && r.status !== 'COMPLIANT' && !used.has(r.id));
    if (removable.length > 0) {
      const { error: removeError } = await client.from('compliance_records').delete().in('id', removable.map((r) => r.id));
      if (removeError) throw new Error(removeError.message);
    }

    const kept = records.filter((r) => !removable.includes(r) && r.status !== 'COMPLIANT');
    if (kept.length === 0) return 0;

    const apeSla = await this.loadApeSla();
    const { data: people, error: peopleError } = await client
      .from('employees')
      .select('id, birth_date, date_hired')
      .in('id', [...new Set(kept.map((r) => r.employee_id))])
      .returns<{ id: string; birth_date: string; date_hired: string | null }[]>();
    if (peopleError) throw new Error(peopleError.message);

    let toCheck = 0;
    for (const person of people ?? []) {
      await this.refreshCycleDates(person.id, now);
      const notOwed = kept.some(
        (r) =>
          r.employee_id === person.id &&
          apeSla !== null &&
          Boolean(person.date_hired) &&
          this.buildRecordRow(person, apeSla, r.cycle_year).window_open_date < person.date_hired!,
      );
      if (notOwed) toCheck++;
    }
    return toCheck;
  }

  async getTracker(currentUser: EmployeeContext, search?: string, department?: string): Promise<TrackerEntry[]> {
    const today = todayInManila();
    await this.ensureCurrentCycleRecords(today);
    const client = this.supabaseService.getClient();

    let query = client
      .from('employees')
      .select(
        `id, employee_id, full_name, job_title, email, phone, department_id,
         departments!employees_department_id_fkey ( id, name, code ),
         compliance_records!inner ( ${RECORD_SELECT} )`,
      )
      .eq('employment_status', ACTIVE_STATUS)
      .neq('role', SCREENING_EXEMPT_ROLE)
      .in('compliance_records.cycle_year', examYears(today))
      .order('full_name');

    if (currentUser.role === 'UNIT_HEAD') {
      query = query.eq('department_id', currentUser.departmentId);
    } else if (department && department !== 'All Departments') {
      // Resolve the code to an id and filter on the plain employees.department_id column —
      // filtering the embedded departments resource directly needs the FK hint repeated
      // and is fragile; this side-steps that entirely.
      const { data: dept } = await client.from('departments').select('id').eq('code', department).maybeSingle();
      query = query.eq('department_id', dept?.id ?? '00000000-0000-0000-0000-000000000000');
    }

    if (search) {
      const escaped = search.replace(/[%,]/g, '');
      query = query.or(`full_name.ilike.%${escaped}%,employee_id.ilike.%${escaped}%`);
    }

    const { data, error } = await query.returns<EmployeeRow[]>();
    if (error) throw error;

    const rows = (data ?? []).flatMap((row) => this.onCurrentExam(row, today) ?? []);
    const [documentsById, open] = await Promise.all([this.fetchApprovedDocuments(rows), openCases(client)]);
    return rows.map((row) => this.toTrackerEntry(row, documentsById, open, today));
  }

  /** The person with only the record of the exam they are on, or null when they have none. */
  private onCurrentExam(row: EmployeeRow, today: string): EmployeeRow | null {
    const exam = currentExam(row.compliance_records, today);
    return exam ? { ...row, compliance_records: [exam] } : null;
  }

  async getDossier(currentUser: EmployeeContext, employeeId: string): Promise<DossierResponse> {
    const today = todayInManila();
    await this.ensureCurrentCycleRecords(today);
    const client = this.supabaseService.getClient();

    const { data, error } = await client
      .from('employees')
      .select(
        `id, employee_id, full_name, job_title, email, phone, department_id,
         departments!employees_department_id_fkey ( id, name, code ),
         compliance_records!inner ( ${RECORD_SELECT} )`,
      )
      .eq('id', employeeId)
      .neq('role', SCREENING_EXEMPT_ROLE)
      .in('compliance_records.cycle_year', examYears(today))
      .maybeSingle<EmployeeRow>();
    if (error) throw error;
    const person = data ? this.onCurrentExam(data, today) : null;
    if (!data || !person) throw new NotFoundException('Employee not found.');

    this.assertDossierAccess(currentUser, data.department_id, data.id);

    const [documentsById, open] = await Promise.all([
      this.fetchApprovedDocuments([person]),
      openCases(client, employeeId),
    ]);
    const entry = this.toTrackerEntry(person, documentsById, open, today);
    const record = person.compliance_records[0];

    return {
      ...entry,
      id: data.id,
      email: data.email,
      phone: data.phone,
      cycleYear: record.cycle_year,
      windowOpenDate: record.window_open_date,
      birthdayDate: record.birthday_date,
      documents: [],
    };
  }

  private async fetchApprovedDocuments(rows: EmployeeRow[]): Promise<Map<string, ApprovedDocumentRow>> {
    const ids = rows
      .map((row) => row.compliance_records[0]?.approved_document_id)
      .filter((id): id is string => Boolean(id));
    if (ids.length === 0) return new Map();

    const { data } = await this.supabaseService
      .getClient()
      .from('documents')
      .select('id, cxr_result, genexpert_result, exam_date')
      .in('id', ids)
      .returns<ApprovedDocumentRow[]>();

    return new Map((data ?? []).map((doc) => [doc.id, doc]));
  }

  private assertDossierAccess(currentUser: EmployeeContext, targetDepartmentId: string, targetEmployeeId: string) {
    if (currentUser.role === 'ADMIN') return;
    if (currentUser.role === 'UNIT_HEAD' && currentUser.departmentId === targetDepartmentId) return;
    if (currentUser.role === 'STAFF' && currentUser.id === targetEmployeeId) return;
    throw new ForbiddenException('You do not have permission to view this record.');
  }

  private toTrackerEntry(row: EmployeeRow, documentsById: Map<string, ApprovedDocumentRow>, open: Map<string, number>, today: string): TrackerEntry {
    const dept = firstDept(row.departments);
    const record = row.compliance_records[0];
    const approvedDoc = record.approved_document_id ? documentsById.get(record.approved_document_id) : undefined;

    // A case still open on any exam makes the person Critical today (common/open-cases.ts).
    const clinicalStatus = open.has(row.id) ? 'CRITICAL' : record.clinical_status;

    return {
      employeeId: row.employee_id,
      fullName: row.full_name,
      jobTitle: row.job_title,
      department: dept,
      status: record.status,
      clinicalStatus,
      dueDate: record.due_date,
      bucket: apeBucket({ status: record.status, clinical_status: clinicalStatus, due_date: record.due_date }, today),
      cxrResult: approvedDoc?.cxr_result ?? 'NOT_APPLICABLE',
      genexpertResult: approvedDoc?.genexpert_result ?? 'NOT_APPLICABLE',
      examDate: approvedDoc?.exam_date ?? null,
    };
  }
}
