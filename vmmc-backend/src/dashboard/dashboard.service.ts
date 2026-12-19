import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isScanPaused } from '../common/scan-pause';
import { EmployeeContext, NO_DEPARTMENT } from '../auth/types/role';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { SlaSettingsService } from '../compliance/sla-settings.service';
import { SCREENING_EXEMPT_ROLE } from '../common/screened';
import { SupabaseService } from '../supabase/supabase.service';
import { AcknowledgmentStats, AdminOverview, ClearanceBucket, ClearanceStatus, DepartmentClearance, FollowUpEntry, LeadTimeStats, MonthlyPoint, ScreeningChecklistItem, ScreeningProgress, SectionOverview, StaffOverview } from './types';
import { buildSectionOverview } from './section-overview';
import { ApeUploadRow, buildClearanceStatus } from './clearance-status';
import { exposureFollowUp, FollowUpRow, latestPerVaccine, nextDose } from './upcoming';
import { ACTIVE_STATUS } from '../common/employment-status';
import { daysFromTo, manilaYear, todayInManila } from '../common/manila-date';
import { openCases } from '../common/open-cases';
import { readPages } from '../common/read-pages';
import { clearanceBucket, DUE_SOON_DAYS } from '../common/clearance-bucket';
import { currentExam, currentExams, examForUpload, examYears } from '../compliance/current-exam';

const MONTH_LABELS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

interface RecordRow {
  id: string;
  status: string;
  clinical_status: string;
  cleared_at: string | null;
  due_date: string;
  birthday_date: string;
  window_open_date: string;
  employee_id: string;
  cycle_year: number;
  approved_document_id: string | null;
}

const RECORD_COLUMNS = 'id, cycle_year, status, clinical_status, cleared_at, due_date, birthday_date, window_open_date, employee_id, approved_document_id';

/** How many document ids go into one lookup, so the request address stays short however many people are cleared. */
const LEAD_TIME_LOOKUP_SIZE = 100;

/** The last date of a month (YYYY-MM-DD). */
function lastDayOfMonth(year: number, monthIndex: number): string {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).toISOString().slice(0, 10);
}

// The rule moved to common/clearance-bucket.ts so the tracker can use it too; these two stay importable from here.
export { clearanceBucket, DUE_SOON_DAYS };
export const FOLLOW_UP_LIMIT = 10;

export interface AdminEmployeeRow {
  id: string;
  employee_id: string;
  full_name: string;
  departments: { name: string; code: string } | { name: string; code: string }[] | null;
}

/** Charts and follow-up list for the admin landing page, from already-fetched rows. Pure (no DB access)
 * so the bucketing and ordering are tested directly, like buildScreeningProgress. */
export function buildAdminBreakdown(
  records: { id: string; employee_id: string; status: string; due_date: string }[],
  employees: AdminEmployeeRow[],
  today: string = todayInManila(),
): { clearanceCounts: AdminOverview['clearanceCounts']; departmentClearance: DepartmentClearance[]; followUps: Omit<FollowUpEntry, 'lastReminderAt'>[]; followUpTotal: number } {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const departments = new Map<string, DepartmentClearance>();
  const counts = { upToDate: 0, dueSoon: 0, overdue: 0 };
  const overdue: Omit<FollowUpEntry, 'lastReminderAt'>[] = [];

  for (const record of records) {
    const employee = byId.get(record.employee_id);
    if (!employee) continue;
    const dept = (Array.isArray(employee.departments) ? employee.departments[0] : employee.departments) ?? { name: 'Unassigned', code: '—' };
    const row = departments.get(dept.code) ?? { name: dept.name, code: dept.code, upToDate: 0, dueSoon: 0, overdue: 0 };
    const bucket = clearanceBucket(record, today);
    if (bucket === 'OVERDUE') {
      row.overdue++;
      counts.overdue++;
      overdue.push({ recordId: record.id, employeeId: employee.employee_id, fullName: employee.full_name, department: dept.name, module: 'APE Exam', dueDate: record.due_date });
    } else if (bucket === 'DUE_SOON') {
      row.dueSoon++;
      counts.dueSoon++;
    } else {
      row.upToDate++;
      counts.upToDate++;
    }
    departments.set(dept.code, row);
  }

  overdue.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const departmentClearance = [...departments.values()].sort(
    (a, b) => b.upToDate + b.dueSoon + b.overdue - (a.upToDate + a.dueSoon + a.overdue) || a.name.localeCompare(b.name),
  );
  return { clearanceCounts: counts, departmentClearance, followUps: overdue.slice(0, FOLLOW_UP_LIMIT), followUpTotal: overdue.length };
}

export interface EscalationAckRow {
  status: string;
  acknowledged_at: string | null;
  created_at: string;
}

/** The time-to-acknowledge figure, from already-fetched rows. Pure (no DB access), like buildAdminBreakdown.
 * `thisCycle` are the escalations raised this cycle (their acknowledged ones make the average); `olderOpen` is how many
 * still-OPEN escalations were raised before this cycle, so a long-ignored one is not forgotten at New Year.
 * An escalation resolved without ever being acknowledged is neither acknowledged nor waiting: it was dealt with, and
 * has no acknowledgment time to average. A timestamp that is missing or unreadable is skipped, and a clock that ran
 * backwards counts as 0 minutes, so one bad row cannot turn the average into a negative number or NaN. */
export function summariseAcknowledgments(thisCycle: EscalationAckRow[], olderOpen: number = 0): AcknowledgmentStats {
  const minutes: number[] = [];
  for (const row of thisCycle) {
    if (!row.acknowledged_at) continue;
    const elapsed = Date.parse(row.acknowledged_at) - Date.parse(row.created_at);
    if (Number.isNaN(elapsed)) continue;
    minutes.push(Math.max(0, elapsed) / 60_000);
  }
  return {
    averageMinutes: minutes.length > 0 ? Math.round(minutes.reduce((sum, m) => sum + m, 0) / minutes.length) : null,
    acknowledged: minutes.length,
    waiting: thisCycle.filter((row) => row.status === 'OPEN').length + olderOpen,
  };
}

export interface LeadTimeRow {
  /** The exam's deadline: the last day of the birth month (YYYY-MM-DD). */
  due_date: string;
  /** When the exam file the clearance rests on was uploaded; null when that file could not be found. */
  uploaded_at: string | null;
}

/** The lead-time figure, from already-fetched rows. Pure (no DB access). Each row's lead time is the whole calendar days
 * from the day the exam was uploaded, in Manila, to the deadline: positive is early, 0 is the deadline day itself, negative
 * is late. A row with no readable upload time or deadline is skipped (it cannot be measured, and a guess would move the
 * average); the average is rounded to whole days. */
export function summariseLeadTimes(rows: LeadTimeRow[]): LeadTimeStats {
  const days: number[] = [];
  for (const row of rows) {
    if (!row.uploaded_at) continue;
    const uploaded = Date.parse(row.uploaded_at);
    if (Number.isNaN(uploaded)) continue;
    const lead = daysFromTo(todayInManila(new Date(uploaded)), row.due_date);
    if (Number.isFinite(lead)) days.push(lead);
  }
  return {
    // `+ 0` turns a rounded -0 into 0, so an average just under a day late does not read as "negative zero".
    averageDays: days.length > 0 ? Math.round(days.reduce((sum, d) => sum + d, 0) / days.length) + 0 : null,
    measured: days.length,
    onTime: days.filter((d) => d >= 0).length,
    late: days.filter((d) => d < 0).length,
  };
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
}

export interface TiterRow {
  review_status: string;
  rejection_reason?: string | null;
  /** What the reviewer recorded on an approved titer: REACTIVE, NON_REACTIVE or NOT_APPLICABLE. Optional so older callers and tests still fit. */
  titer_result?: string | null;
}

/** What the Hep B row says when the approved titer was read non-reactive. The same wording as the notice the person gets
 * (it does not say "non-reactive" or "not immune"), so the dashboard and the notice agree. */
export const HEPB_FOLLOW_UP_DETAIL = 'Follow-up needed';

/** Which of a person's Hep B titer uploads decides the dashboard row: an approved one first, then one still waiting
 * for review, then (only if every upload was rejected) the newest rejection. `rows` must be newest first.
 * It used to read just the newest upload whatever its status, so a rejected titer showed "Pending review", and
 * uploading a second copy after an approval flipped a Verified row back to Due. */
export function pickTiter(rows: TiterRow[]): TiterRow | null {
  return (
    rows.find((r) => r.review_status === 'APPROVED') ??
    rows.find((r) => r.review_status === 'PENDING') ??
    rows.find((r) => r.review_status === 'REJECTED') ??
    null
  );
}

/** Which of a person's immunization certificate uploads speaks for the Immunization row when the doses on file do not settle it:
 * one still waiting for review first, then (only if none is waiting) the newest rejection. `rows` must be newest first. An
 * approved certificate is deliberately not looked at: approving records the dose, and the dose decides. Unlike the Hep B
 * titer (`pickTiter`, where an approved one ends the matter) an immunization recurs, so an old approved certificate must
 * not hide a new one that is waiting. */
export function pickImmunizationUpload(rows: TiterRow[]): TiterRow | null {
  return rows.find((r) => r.review_status === 'PENDING') ?? rows.find((r) => r.review_status === 'REJECTED') ?? null;
}

export interface DoseRow {
  vaccine_type: string;
  dose?: number | null;
  administered_date?: string | null;
  quarter: string | null;
  next_due_date: string | null;
}

/** Which dose decides the dashboard's Immunization row. Judged per vaccine, the way the nightly job and the registry
 * already do: only the latest dose of each vaccine counts (a newer dose supersedes an old overdue one), and if any
 * vaccine's latest dose is past its next-due date the most overdue one decides the row. Otherwise the newest dose
 * overall labels it. Before, the single newest dose of ANY vaccine was used, so a flu shot last week hid an overdue
 * Hep B booster. A dose with no next-due date is a finished series and never overdue (same rule as the nightly job). */
export function pickImmunization(rows: DoseRow[], today: string = todayInManila()): DoseRow | null {
  const latest = latestPerVaccine(rows);
  const overdue = latest
    .filter((d) => d.next_due_date && d.next_due_date < today)
    .sort((a, b) => a.next_due_date!.localeCompare(b.next_due_date!));
  return overdue[0] ?? latest[0] ?? null;
}

/** Row wordings that also mean "there is nothing to send right now". */
const PENDING_REVIEW = 'Pending review';
const UNDER_CLINICAL_REVIEW = 'Under clinical review';

/** The X-ray row, said the same way as the status card above it. */
function apeRow(clearance: ClearanceStatus): ScreeningChecklistItem {
  const row = { key: 'APE' as const, label: 'APE Chest X-Ray' };
  if (clearance.state === 'CLEARED') return { ...row, status: 'VERIFIED', detail: null };
  if (clearance.state === 'CLINICAL_REVIEW') return { ...row, status: 'DUE', detail: UNDER_CLINICAL_REVIEW };
  if (clearance.submission === 'PENDING') return { ...row, status: 'DUE', detail: PENDING_REVIEW };
  if (clearance.submission === 'REJECTED') return { ...row, status: 'DUE', detail: 'Rejected, resubmit', reason: clearance.reason };
  if (clearance.state === 'OVERDUE') return { ...row, status: 'DUE', detail: 'Overdue' };
  return clearance.dueDate
    ? { ...row, status: 'DUE', detail: `Due ${formatDate(clearance.dueDate)}` }
    : { ...row, status: 'MISSING', detail: 'Not yet started' };
}

/** One line naming what is still owed. A follow-up counts: the item is verified but the person still has to act. */
export function pendingSummary(items: ScreeningChecklistItem[]): string {
  const owed = items.filter((item) => item.status !== 'VERIFIED' || item.followUp);
  return owed.length === 0 ? 'No pending actions — clearance is up to date.' : `Pending: ${owed.map((item) => item.label).join(', ')}`;
}

/** The 3 screening categories this system actually tracks for an individual STAFF member —
 * deliberately fixed at 3, never padded to match a design mockup's literal count. The Immunization row is decided by the doses
 * on file (an administrator enters them, or records them when approving a staff member's uploaded certificate); an uploaded
 * certificate that is still waiting for review, or was rejected, only changes what the row says while the doses do not settle it.
 * A pure function (no DB access) so it's directly unit-testable, same pattern as
 * `sla-evaluator.ts`'s `computeCycleDates` — exhaustively tested without mocking Supabase at all.
 * It takes ONE titer and ONE dose; `pickTiter` / `pickImmunization` choose which, from everything on file. */
export function buildScreeningProgress(
  own: Pick<RecordRow, 'status' | 'due_date'> | null,
  latestTiter: TiterRow | null,
  latestImmunization: DoseRow | null,
  today: string = todayInManila(),
  immunizationUpload: TiterRow | null = null,
  clearance: ClearanceStatus | null = null,
): ScreeningProgress {
  const apeItem: ScreeningChecklistItem = clearance
    ? apeRow(clearance)
    : own
    ? own.status === 'COMPLIANT'
      ? { key: 'APE', label: 'APE Chest X-Ray', status: 'VERIFIED', detail: null }
      : { key: 'APE', label: 'APE Chest X-Ray', status: 'DUE', detail: `Due ${formatDate(own.due_date)}` }
    : { key: 'APE', label: 'APE Chest X-Ray', status: 'MISSING', detail: 'Not yet started' };

  const titerItem: ScreeningChecklistItem = !latestTiter
    ? { key: 'HEPB_TITER', label: 'Hep B Titers', status: 'MISSING', detail: 'Not yet submitted' }
    : latestTiter.review_status === 'APPROVED'
      ? latestTiter.titer_result === 'NON_REACTIVE'
        ? // Still VERIFIED, so the progress count is unchanged: the person did submit it and it was reviewed. `followUp` only
          // tells the screen to say "Follow-up needed" instead of a plain green "Verified", which would contradict the notice.
          { key: 'HEPB_TITER', label: 'Hep B Titers', status: 'VERIFIED', detail: HEPB_FOLLOW_UP_DETAIL, followUp: true }
        : { key: 'HEPB_TITER', label: 'Hep B Titers', status: 'VERIFIED', detail: null }
      : latestTiter.review_status === 'REJECTED'
        ? { key: 'HEPB_TITER', label: 'Hep B Titers', status: 'DUE', detail: 'Rejected, resubmit', reason: latestTiter.rejection_reason?.trim() || null }
        : { key: 'HEPB_TITER', label: 'Hep B Titers', status: 'DUE', detail: PENDING_REVIEW };

  const immunizationLabel = latestImmunization
    ? `${latestImmunization.quarter ?? ''} ${latestImmunization.vaccine_type} Immunization`.trim()
    : 'Immunization';
  const overdue = Boolean(latestImmunization?.next_due_date && latestImmunization.next_due_date < today);
  // The name of a vaccine is not shown beside a certificate that has not been read yet: the row would claim a vaccine nobody has confirmed.
  const waiting = { key: 'IMMUNIZATION' as const, label: 'Immunization', status: 'DUE' as const };
  const immunizationItem: ScreeningChecklistItem =
    latestImmunization && !overdue
      ? { key: 'IMMUNIZATION', label: immunizationLabel, status: 'VERIFIED', detail: null }
      : // Nothing on file, or the latest dose is overdue: a certificate already handed in is what the person needs to see.
        immunizationUpload?.review_status === 'PENDING'
        ? { ...waiting, detail: PENDING_REVIEW }
        : latestImmunization
          ? { key: 'IMMUNIZATION', label: immunizationLabel, status: 'DUE', detail: `Due ${formatDate(latestImmunization.next_due_date!)}` }
          : immunizationUpload?.review_status === 'REJECTED'
            ? { ...waiting, detail: 'Rejected, resubmit', reason: immunizationUpload.rejection_reason?.trim() || null }
            : { key: 'IMMUNIZATION', label: immunizationLabel, status: 'MISSING', detail: 'None on file' };

  const items = [apeItem, titerItem, immunizationItem].map((item) => ({
    ...item,
    canSubmit: item.status !== 'VERIFIED' && item.detail !== PENDING_REVIEW && item.detail !== UNDER_CLINICAL_REVIEW,
  }));
  const verifiedCount = items.filter((i) => i.status === 'VERIFIED').length;
  const total = 3;

  return { verifiedCount, total, percent: Math.round((verifiedCount / total) * 100), items };
}

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly slaSettingsService: SlaSettingsService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly complianceRecordService?: ComplianceRecordService,
  ) {}

  async getOverview(currentUser: EmployeeContext): Promise<StaffOverview | AdminOverview> {
    return currentUser.role === 'ADMIN' ? this.getAdminOverview() : this.getStaffOverview(currentUser);
  }

  async getTrend(currentUser: EmployeeContext, scope: 'dept' | 'hospital'): Promise<MonthlyPoint[]> {
    const cycleYear = manilaYear();
    const departmentId = scope === 'dept' ? (currentUser.departmentId ?? NO_DEPARTMENT) : undefined;
    return this.computeMonthlyTrend(cycleYear, departmentId);
  }

  private async getStaffOverview(currentUser: EmployeeContext): Promise<StaffOverview> {
    const client = this.supabaseService.getClient();
    const today = todayInManila();
    const cycleYear = manilaYear();

    // Independent of each other — run in parallel rather than paying round trips in sequence.
    const [
      { data: department },
      storedRecords,
      { data: titers, error: titersError },
      { data: doses, error: dosesError },
      { data: immunizationUploads, error: immunizationUploadsError },
      { data: apeUploads, error: apeUploadsError },
      open,
      { data: exposures, error: exposuresError },
    ] = await Promise.all([
      client.from('departments').select('name, code').eq('id', currentUser.departmentId).maybeSingle(),
      this.fetchRecords(examYears(today), currentUser.departmentId ?? NO_DEPARTMENT),
      // Everything this person has on file for these two categories (a handful of rows each), newest first:
      // `pickTiter` / `pickImmunization` decide which row speaks for the category.
      client
        .from('documents')
        .select('review_status, rejection_reason, titer_result')
        .eq('employee_id', currentUser.id)
        .eq('doc_type', 'HEPB_TITER')
        .order('uploaded_at', { ascending: false }),
      client
        .from('immunizations')
        .select('vaccine_type, dose, administered_date, quarter, next_due_date')
        .eq('employee_id', currentUser.id)
        .order('administered_date', { ascending: false }),
      // The certificates this person has uploaded: only an unreviewed or rejected one changes what the Immunization row says.
      client
        .from('documents')
        .select('review_status, rejection_reason')
        .eq('employee_id', currentUser.id)
        .eq('doc_type', 'IMMUNIZATION')
        .order('uploaded_at', { ascending: false }),
      // The person's own X-ray uploads: without them "waiting for review" looks the same as "never sent".
      client
        .from('documents')
        .select('compliance_record_id, review_status, rejection_reason, uploaded_at')
        .eq('employee_id', currentUser.id)
        .eq('doc_type', 'APE')
        .order('uploaded_at', { ascending: false })
        .returns<ApeUploadRow[]>(),
      openCases(client, currentUser.id),
      // The person's own exposures, only for the follow-up date.
      client.from('pep_logs').select('prophylaxis_status, follow_up_date').eq('employee_id', currentUser.id).returns<FollowUpRow[]>(),
    ]);
    // A failed read must not be shown as "you have not sent anything", "none on file" or "nothing coming up".
    const failedRead = apeUploadsError ?? titersError ?? immunizationUploadsError ?? dosesError ?? exposuresError;
    if (failedRead) throw failedRead;

    // Someone added since the last daily check has no exam on record yet, and saw "No schedule yet" until the next morning.
    // Theirs is made now, by the same rule the daily check uses (an administrator and an inactive person still get none).
    let deptRecords = storedRecords;
    if (!storedRecords.some((r) => r.employee_id === currentUser.id) && (await this.complianceRecordService?.getCurrentCycleRecordId(currentUser.id, today))) {
      deptRecords = await this.fetchRecords(examYears(today), currentUser.departmentId ?? NO_DEPARTMENT);
    }

    // The section's summary is the unit head's view; plain staff see only their own record (paper p.15).
    const section = currentUser.role === 'UNIT_HEAD' ? await this.sectionOverview(currentUser) : undefined;

    const mine = deptRecords.filter((r) => r.employee_id === currentUser.id);
    // A file sent early for the next exam shows at once ("waiting for review"), not hidden behind last year's clearance.
    const sentEarly = examForUpload(mine, today);
    const own = sentEarly && apeUploads?.some((u) => u.compliance_record_id === sentEarly.id) ? sentEarly : currentExam(mine, today);
    const nextDue = own
      ? {
          date: own.due_date,
          progressPercent: this.computeProgressPercent(own),
          triggerLabel: `TRIGGERED BY BIRTHDAY: ${formatDate(own.birthday_date)}`,
        }
      : null;

    const clearance = buildClearanceStatus({
      cycleYear: own?.cycle_year ?? cycleYear,
      record: own,
      uploads: apeUploads ?? [],
      openCase: open.size > 0,
    });
    const screeningProgress = buildScreeningProgress(
      own,
      pickTiter(titers ?? []),
      pickImmunization(doses ?? []),
      undefined,
      pickImmunizationUpload(immunizationUploads ?? []),
      clearance,
    );

    return {
      role: 'staff',
      employeeId: currentUser.employeeId,
      nextDue,
      department: {
        name: department?.name ?? 'Unassigned',
        code: department?.code ?? '',
      },
      // Left out entirely for plain staff (the key is not there), `null` when a unit head's could not be read.
      ...(section === undefined ? {} : { section }),
      pendingActions: pendingSummary(screeningProgress.items),
      screeningProgress,
      clearance,
      upcoming: {
        nextDose: nextDose(doses ?? [], todayInManila()),
        exposureFollowUp: exposureFollowUp(exposures ?? [], todayInManila()),
      },
    };
  }

  /** What a unit head sees about their own section. It is taken from the rows the registry is built from, so the counts here are
   * the registry's filter-chip counts and the overdue list is the registry's Overdue filter. This is a secondary part of the page:
   * if it cannot be read the rest of the dashboard still loads, and the screen is told (`null`) instead of being shown zeros. */
  private async sectionOverview(currentUser: EmployeeContext): Promise<SectionOverview | null> {
    if (!this.complianceRecordService) return null;
    try {
      return buildSectionOverview(await this.complianceRecordService.getTracker(currentUser));
    } catch (err) {
      this.logger.warn(`Could not read the unit head's section: ${err instanceof Error ? err.message : JSON.stringify(err)}`);
      return null;
    }
  }

  private async getAdminOverview(): Promise<AdminOverview> {
    const today = todayInManila();
    const cycleYear = manilaYear();
    const client = this.supabaseService.getClient();

    const [{ data: employeeRows }, recordRows, acknowledgment, open, signupRequestsWaiting] = await Promise.all([
      client
        .from('employees')
        .select('id, employee_id, full_name, departments!employees_department_id_fkey ( name, code )')
        .eq('employment_status', ACTIVE_STATUS)
        .neq('role', SCREENING_EXEMPT_ROLE)
        .returns<AdminEmployeeRow[]>(),
      readPages<RecordRow>((from, to) =>
        client.from('compliance_records').select(RECORD_COLUMNS).in('cycle_year', examYears(today)).order('id').range(from, to).returns<RecordRow[]>(),
      ),
      this.getAcknowledgmentStats(cycleYear),
      openCases(client),
      this.countSignupRequests(),
    ]);
    const employees = employeeRows ?? [];
    const activeIds = new Set(employees.map((e) => e.id));
    // Same scope as before: only active employees' records count toward any figure on this page.
    const active = recordRows.filter((r) => activeIds.has(r.employee_id));
    // Yearly figures count that calendar year's exams; the buckets and the follow-up list are where people stand today.
    const records = active.filter((r) => r.cycle_year === cycleYear);
    const previous = active.filter((r) => r.cycle_year === cycleYear - 1);
    // The APE settings and the upload days of this year's cleared exams are two independent reads: do them together.
    const [sla, leadTime] = await Promise.all([
      this.slaSettingsService.getApe(),
      this.getLeadTimeStats(records.filter((r) => r.status === 'COMPLIANT')),
    ]);
    const totalPersonnel = employees.length;
    const compliant = records.filter((r) => r.status === 'COMPLIANT').length;
    const rate = records.length > 0 ? Math.round((compliant / records.length) * 100) : 0;
    // People, not records: a case still open on any exam counts (common/open-cases.ts).
    const criticalCases = [...open.keys()].filter((id) => activeIds.has(id)).length;

    const monthlyBreakdown = this.buildMonthlyTrend(cycleYear, records);
    const trendDelta =
      monthlyBreakdown.length >= 2
        ? monthlyBreakdown[monthlyBreakdown.length - 1].value - monthlyBreakdown[monthlyBreakdown.length - 2].value
        : 0;

    const standing = currentExams(active, today);
    const breakdown = buildAdminBreakdown(standing, employees);
    const previousCycleRate =
      previous.length > 0 ? Math.round((previous.filter((r) => r.status === 'COMPLIANT').length / previous.length) * 100) : null;

    // Last manual reminder per listed person, so the table can show "Sent" after a reload too.
    const lastReminder = new Map<string, string>();
    if (breakdown.followUps.length > 0) {
      const { data: reminders } = await client
        .from('events')
        .select('compliance_record_id, detected_at')
        .eq('event_subtype', 'MANUAL_REMINDER')
        .in('compliance_record_id', breakdown.followUps.map((f) => f.recordId))
        .order('detected_at', { ascending: false });
      for (const r of reminders ?? []) {
        if (!lastReminder.has(r.compliance_record_id)) lastReminder.set(r.compliance_record_id, r.detected_at);
      }
    }

    return {
      role: 'admin',
      // The goal comes from the APE SLA row (target_rate), not from text on the screen.
      hospitalCompliance: { rate, trendDelta, targetPercent: sla.targetPercent },
      reminderCadence: {
        enabled: sla.weeklyReminderEnabled,
        intervalDays: sla.weeklyReminderIntervalDays,
        // The daily check is switched off (SCAN_PAUSED), so nothing automatic goes out whatever the setting says.
        ...(isScanPaused(this.configService?.get<string>('SCAN_PAUSED')) ? { paused: true } : {}),
      },
      totalPersonnel,
      criticalCases,
      annualClearanceProgress: { rate, monthlyBreakdown },
      // People with an exam on record, this year's or (for a new hire) a later one.
      trackedPercent: totalPersonnel > 0 ? Math.round((standing.length / totalPersonnel) * 100) : 0,
      previousCycleRate,
      clearanceCounts: breakdown.clearanceCounts,
      departmentClearance: breakdown.departmentClearance,
      followUps: breakdown.followUps.map((f) => ({ ...f, lastReminderAt: lastReminder.get(f.recordId) ?? null })),
      followUpTotal: breakdown.followUpTotal,
      acknowledgment,
      leadTime,
      signupRequestsWaiting,
    };
  }

  /** The lead-time figure for the admin page (paper p.12). A secondary figure, so a failure to read it is logged and reported
   * as null (the card then says it is unavailable) instead of taking the whole page down. `cleared` are this cycle's cleared
   * exams of active people; each rests on the exam file linked to it (`approved_document_id`), whose upload day is the
   * "clearance submission" the paper measures from. A cleared exam with no linked file is left out, not counted as zero. */
  private async getLeadTimeStats(cleared: Pick<RecordRow, 'due_date' | 'approved_document_id'>[]): Promise<LeadTimeStats | null> {
    const ids = [...new Set(cleared.map((r) => r.approved_document_id).filter((id): id is string => !!id))];
    if (ids.length === 0) return summariseLeadTimes([]);
    try {
      const client = this.supabaseService.getClient();
      const lookups: Promise<{ id: string; uploaded_at: string }[]>[] = [];
      for (let i = 0; i < ids.length; i += LEAD_TIME_LOOKUP_SIZE) {
        const chunk = ids.slice(i, i + LEAD_TIME_LOOKUP_SIZE);
        lookups.push(
          (async () => {
            const { data, error } = await client.from('documents').select('id, uploaded_at').in('id', chunk).returns<{ id: string; uploaded_at: string }[]>();
            if (error) throw error;
            return data ?? [];
          })(),
        );
      }
      const uploadedAt = new Map((await Promise.all(lookups)).flat().map((d) => [d.id, d.uploaded_at]));
      return summariseLeadTimes(cleared.map((r) => ({ due_date: r.due_date, uploaded_at: (r.approved_document_id && uploadedAt.get(r.approved_document_id)) || null })));
    } catch (err) {
      this.logger.warn(`Could not read the upload days for the lead-time figure: ${err instanceof Error ? err.message : JSON.stringify(err)}`);
      return null;
    }
  }

  /** The escalation time-to-acknowledge figure for the admin page. It is a secondary figure, so a failure to read it is
   * logged and reported as null (the tile then says it is unavailable) instead of taking the whole page down. */
  private async getAcknowledgmentStats(cycleYear: number): Promise<AcknowledgmentStats | null> {
    const client = this.supabaseService.getClient();
    const cycleStart = `${cycleYear}-01-01T00:00:00.000Z`;
    try {
      // A page at a time: the database answers at most 1,000 rows to one request and says nothing when it cuts (HANDOFF row 34).
      const [thisCycle, olderOpen] = await Promise.all([
        readPages<EscalationAckRow>((from, to) =>
          client.from('escalations').select('status, acknowledged_at, created_at').gte('created_at', cycleStart).order('id').range(from, to).returns<EscalationAckRow[]>(),
        ),
        readPages<{ id: string }>((from, to) =>
          client.from('escalations').select('id').eq('status', 'OPEN').lt('created_at', cycleStart).order('id').range(from, to).returns<{ id: string }[]>(),
        ),
      ]);
      return summariseAcknowledgments(thisCycle, olderOpen.length);
    } catch (err) {
      this.logger.warn(`Could not read escalation acknowledgment times: ${err instanceof Error ? err.message : JSON.stringify(err)}`);
      return null;
    }
  }

  /** People asking to be added, so the administrator hears of them without being emailed for each one. A secondary figure
   * too: unreadable counts as none. */
  private async countSignupRequests(): Promise<number> {
    try {
      const { data, error } = await this.supabaseService.getClient().from('signup_requests').select('id').eq('status', 'PENDING');
      if (error) throw error;
      return (data ?? []).length;
    } catch (err) {
      this.logger.warn(`Could not count the sign-up requests: ${err instanceof Error ? err.message : JSON.stringify(err)}`);
      return 0;
    }
  }

  /** Used only by the standalone GET /dashboard/trend endpoint, which has no already-fetched
   * records to reuse. getStaffOverview/getAdminOverview call buildMonthlyTrend directly instead,
   * since they've already fetched the same records for their own stats — fetching twice per
   * request was the main cause of /dashboard/overview's slow response time. */
  private async computeMonthlyTrend(cycleYear: number, departmentId?: string): Promise<MonthlyPoint[]> {
    const records = await this.fetchRecords([cycleYear], departmentId);
    return this.buildMonthlyTrend(cycleYear, records);
  }

  /** Cumulative "% of this cycle's records that are COMPLIANT as of month-end", Jan → current month. */
  private buildMonthlyTrend(cycleYear: number, records: RecordRow[]): MonthlyPoint[] {
    const total = records.length;
    const today = todayInManila();
    const lastMonthIndex = Number(today.slice(0, 4)) === cycleYear ? Number(today.slice(5, 7)) - 1 : 11;

    const points: MonthlyPoint[] = [];
    for (let month = 0; month <= lastMonthIndex; month++) {
      const monthEnd = lastDayOfMonth(cycleYear, month);
      const clearedByThen = records.filter((r) => r.cleared_at && todayInManila(new Date(r.cleared_at)) <= monthEnd).length;
      points.push({ label: MONTH_LABELS[month], value: total > 0 ? Math.round((clearedByThen / total) * 100) : 0 });
    }
    return points;
  }

  /** Resolves active employee ids first, then filters compliance_records on the plain
   * employee_id column — filtering an embedded relation's columns directly is fragile
   * (see ComplianceRecordService), so this side-steps that entirely. */
  private async fetchRecords(cycleYears: number[], departmentId?: string): Promise<RecordRow[]> {
    const client = this.supabaseService.getClient();

    let employeeQuery = client.from('employees').select('id').eq('employment_status', ACTIVE_STATUS).neq('role', SCREENING_EXEMPT_ROLE);
    if (departmentId) {
      employeeQuery = employeeQuery.eq('department_id', departmentId);
    }
    const { data: employees } = await employeeQuery;
    const employeeIds = (employees ?? []).map((e) => e.id);
    if (employeeIds.length === 0) return [];

    return readPages<RecordRow>((from, to) =>
      client
        .from('compliance_records')
        .select(RECORD_COLUMNS)
        .in('cycle_year', cycleYears)
        .in('employee_id', employeeIds)
        .order('id')
        .range(from, to)
        .returns<RecordRow[]>(),
    );
  }

  private computeProgressPercent(record: RecordRow): number {
    if (record.status === 'COMPLIANT') return 100;
    const windowOpen = new Date(record.window_open_date).getTime();
    const due = new Date(record.due_date).getTime();
    const now = Date.now();
    if (due <= windowOpen) return 0;
    const percent = ((now - windowOpen) / (due - windowOpen)) * 100;
    return Math.max(0, Math.min(100, Math.round(percent)));
  }

}
