import { Logger } from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { EmployeeContext } from '../auth/types/role';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { SlaSettingsService } from '../compliance/sla-settings.service';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { DashboardController } from './dashboard.controller';
import { buildScreeningProgress, DashboardService } from './dashboard.service';
import type { ClearanceStatus, StaffOverview } from './types';

/** Plain staff see only their own record (paper p.15). The department's figures are the unit head's view. */
describe('GET /dashboard/overview: who is sent the department figures', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-05T02:00:00.000Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const user = (id: string, role: 'STAFF' | 'UNIT_HEAD') =>
    ({ id, employeeId: `VMMC-${id}`, departmentId: 'dept-1', role }) as EmployeeContext;

  /** The section as the database holds it. `records` is the registry's own service, so a unit head's summary is built from the registry's rows. */
  function world() {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'dept-1', name: 'Nursing', code: 'NUR' });
    // Ana (not cleared), Ben (cleared), Cara the unit head (pending).
    for (const [id, role, status] of [
      ['emp-1', 'STAFF', 'NON_COMPLIANT'],
      ['emp-2', 'STAFF', 'COMPLIANT'],
      ['emp-3', 'UNIT_HEAD', 'PENDING'],
    ]) {
      db.seed('employees', { id, employee_id: `VMMC-${id}`, full_name: id, department_id: 'dept-1', employment_status: 'ACTIVE', role });
      db.seed('compliance_records', {
        id: `rec-${id}`,
        employee_id: id,
        cycle_year: 2027,
        status,
        clinical_status: 'COMPLIANT',
        birthday_date: '2027-01-10',
        window_open_date: '2026-12-27',
        due_date: '2027-01-31',
      });
    }
    // Someone in another section who is overdue: a unit head's summary must not count them.
    db.seed('departments', { id: 'dept-2', name: 'Radiology', code: 'RAD' });
    db.seed('employees', { id: 'emp-9', employee_id: 'VMMC-emp-9', full_name: 'emp-9', department_id: 'dept-2', employment_status: 'ACTIVE', role: 'STAFF' });
    db.seed('compliance_records', {
      id: 'rec-emp-9',
      employee_id: 'emp-9',
      cycle_year: 2026,
      status: 'OVERDUE',
      clinical_status: 'COMPLIANT',
      birthday_date: '2026-12-20',
      window_open_date: '2026-12-06',
      due_date: '2026-12-31',
    });
    const supabase = { getClient: () => db.client } as unknown as SupabaseService;
    const records = new ComplianceRecordService(supabase);
    const dashboard = new DashboardService(supabase, new SlaSettingsService(supabase), undefined, records);
    return { db, records, dashboard };
  }

  async function overview(as: EmployeeContext) {
    return (await world().dashboard.getOverview(as)) as StaffOverview;
  }

  it('plain staff are sent their own record and the name of their section, nothing about colleagues', async () => {
    const o = await overview(user('emp-1', 'STAFF'));
    // A list of what MAY be there, so a figure added later has to be allowed on purpose.
    expect(Object.keys(o).sort()).toEqual(['clearance', 'department', 'employeeId', 'nextDue', 'pendingActions', 'role', 'screeningProgress', 'upcoming']);
    expect(o.department).toEqual({ name: 'Nursing', code: 'NUR' });
    expect(o.clearance.state).toBe('DUE_SOON');
  });

  it('plain staff never cause their section to be read', async () => {
    const { records, dashboard } = world();
    const read = jest.spyOn(records, 'getTracker');
    await dashboard.getOverview(user('emp-1', 'STAFF'));
    expect(read).not.toHaveBeenCalled();
  });

  it('a unit head is sent a summary of their own section, in the registry\'s three words, and none of the old department figures', async () => {
    const o = await overview(user('emp-3', 'UNIT_HEAD'));
    expect(o.department).toEqual({ name: 'Nursing', code: 'NUR' });
    // Ana (not cleared, a month away) and Cara (pending) are due soon; Ben is cleared; nobody in this section is overdue
    // (the overdue person in Radiology is not theirs to see).
    expect(o.section).toEqual({ total: 3, counts: { upToDate: 1, dueSoon: 2, overdue: 0 }, needsAction: [] });
    for (const gone of ['registryCompliance', 'urgentActiveActions', 'reportsVerifiedToday', 'monthlyTrend']) expect(o).not.toHaveProperty(gone);
  });

  it('the counts are the registry\'s own: the tracker\'s rows, counted by the word each carries', async () => {
    const { records, dashboard } = world();
    const head = user('emp-3', 'UNIT_HEAD');
    const rows = await records.getTracker(head);
    const o = (await dashboard.getOverview(head)) as StaffOverview;
    const byWord = (word: string) => rows.filter((r) => r.bucket === word).length;
    expect(o.section!.counts).toEqual({ upToDate: byWord('UP_TO_DATE'), dueSoon: byWord('DUE_SOON'), overdue: byWord('OVERDUE') });
    expect(o.section!.total).toBe(rows.length);
  });

  it('a section that cannot be read comes back as null, and the rest of the dashboard still loads', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { records, dashboard } = world();
    jest.spyOn(records, 'getTracker').mockRejectedValue(new Error('the database stopped answering'));
    const o = (await dashboard.getOverview(user('emp-3', 'UNIT_HEAD'))) as StaffOverview;
    expect(o.section).toBeNull();
    expect(o.clearance.state).toBe('DUE_SOON');
    expect(o.screeningProgress.total).toBeGreaterThan(0);
  });

  // The overview is the dashboard's only route (the separate department-trend route was removed, row 37): it answers every role,
  // and what each role is sent is decided inside the service, which the tests above check.
  it('the overview is open to every role, and is the only dashboard route', () => {
    expect(Reflect.getMetadata(ROLES_KEY, DashboardController.prototype.getOverview)).toBeUndefined();
    expect(Object.getOwnPropertyNames(DashboardController.prototype).filter((name) => name !== 'constructor')).toEqual(['getOverview']);
  });
});

/** "Submit Missing Document" is offered only when sending something is what the person can do now. */
describe('each screening row says whether a document can be sent for it', () => {
  const clearance = (over: Partial<ClearanceStatus>): ClearanceStatus => ({
    state: 'DUE_SOON',
    cycleYear: 2027,
    dueDate: '2027-01-31',
    windowOpenDate: '2026-12-27',
    nextDueDate: null,
    daysLeft: 26,
    submission: 'NONE',
    sentOn: null,
    reason: null,
    ...over,
  });
  const canSubmit = (args: Parameters<typeof buildScreeningProgress>, key: string) =>
    buildScreeningProgress(...args).items.find((i) => i.key === key)!.canSubmit;

  const xray = (over: Partial<ClearanceStatus>) => canSubmit([null, null, null, '2027-01-05', null, clearance(over)], 'APE');

  it.each([
    ['due soon', {}, true],
    ['not due yet (it can be sent early)', { state: 'NOT_DUE' }, true],
    ['no schedule yet', { state: 'NO_SCHEDULE', dueDate: null }, true],
    ['overdue with nothing sent', { state: 'OVERDUE' }, true],
    ['sent back', { state: 'SENT_BACK', submission: 'REJECTED' }, true],
    ['overdue after being sent back', { state: 'OVERDUE', submission: 'REJECTED' }, true],
    ['waiting for review', { state: 'WAITING_REVIEW', submission: 'PENDING' }, false],
    ['overdue but waiting for review', { state: 'OVERDUE', submission: 'PENDING' }, false],
    ['under clinical review', { state: 'CLINICAL_REVIEW' }, false],
    ['cleared', { state: 'CLEARED' }, false],
  ] as [string, Partial<ClearanceStatus>, boolean][])('X-ray, %s', (_label, over, expected) => {
    expect(xray(over)).toBe(expected);
  });

  const titer = (row: { review_status: string; titer_result?: string } | null) =>
    canSubmit([null, row as never, null, '2027-01-05'], 'HEPB_TITER');

  it('Hep B titer: only when none is on file or it was rejected', () => {
    expect(titer(null)).toBe(true);
    expect(titer({ review_status: 'REJECTED' })).toBe(true);
    expect(titer({ review_status: 'PENDING' })).toBe(false);
    expect(titer({ review_status: 'APPROVED' })).toBe(false);
    // A follow-up is something to talk about, not a missing document.
    expect(titer({ review_status: 'APPROVED', titer_result: 'NON_REACTIVE' })).toBe(false);
  });

  const dose = (next: string) => ({ vaccine_type: 'Influenza', dose: '1', administered_date: '2026-06-01', quarter: 'Q2', next_due_date: next });
  const shot = (latest: ReturnType<typeof dose> | null, upload: { review_status: string } | null) =>
    canSubmit([null, null, latest as never, '2027-01-05', upload as never], 'IMMUNIZATION');

  it('immunization: when nothing is on file, the dose is overdue or the certificate was rejected', () => {
    expect(shot(null, null)).toBe(true);
    expect(shot(null, { review_status: 'REJECTED' })).toBe(true);
    expect(shot(dose('2026-12-01'), null)).toBe(true);
    expect(shot(dose('2027-06-01'), null)).toBe(false);
    expect(shot(null, { review_status: 'PENDING' })).toBe(false);
    expect(shot(dose('2026-12-01'), { review_status: 'PENDING' })).toBe(false);
  });
});
