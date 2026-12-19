import { Logger } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { SlaSettingsService } from '../compliance/sla-settings.service';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { AdminEmployeeRow, buildAdminBreakdown, buildScreeningProgress, clearanceBucket, DashboardService, EscalationAckRow, FOLLOW_UP_LIMIT, LeadTimeRow, pickImmunization, pickImmunizationUpload, pickTiter, summariseAcknowledgments, summariseLeadTimes } from './dashboard.service';
import { AdminOverview, StaffOverview } from './types';

const TODAY = '2026-06-15';

describe('buildScreeningProgress — the 3 real screening categories, never padded to match a mockup', () => {
  it('all 3 verified -> verifiedCount 3, total always fixed at 3, 100%', () => {
    const result = buildScreeningProgress(
      { status: 'COMPLIANT', due_date: '2026-08-31' },
      { review_status: 'APPROVED' },
      { vaccine_type: 'Flu', quarter: 'Q3', next_due_date: '2026-12-31' },
      TODAY,
    );
    expect(result.total).toBe(3);
    expect(result.verifiedCount).toBe(3);
    expect(result.percent).toBe(100);
    expect(result.items.every((i) => i.status === 'VERIFIED')).toBe(true);
  });

  it('nothing on file at all -> all 3 MISSING, 0%, total still 3 (not shrunk to match available data)', () => {
    const result = buildScreeningProgress(null, null, null, TODAY);
    expect(result.total).toBe(3);
    expect(result.verifiedCount).toBe(0);
    expect(result.percent).toBe(0);
    expect(result.items.map((i) => i.status)).toEqual(['MISSING', 'MISSING', 'MISSING']);
  });

  it('APE: not COMPLIANT -> DUE with a formatted due date, not VERIFIED', () => {
    const result = buildScreeningProgress(
      { status: 'OVERDUE', due_date: '2026-08-31' },
      null,
      null,
      TODAY,
    );
    const ape = result.items.find((i) => i.key === 'APE')!;
    expect(ape.status).toBe('DUE');
    expect(ape.detail).toBe('Due August 31');
  });

  it('Hep B Titer: a row that exists but is not yet APPROVED is DUE ("Pending review"), never VERIFIED', () => {
    const result = buildScreeningProgress(null, { review_status: 'PENDING' }, null, TODAY);
    const titer = result.items.find((i) => i.key === 'HEPB_TITER')!;
    expect(titer.status).toBe('DUE');
    expect(titer.detail).toBe('Pending review');
  });

  it('Hep B Titer: REJECTED stays DUE (never VERIFIED) and says "Rejected, resubmit" with the reviewer\'s reason, not "Pending review"', () => {
    const result = buildScreeningProgress(null, { review_status: 'REJECTED', rejection_reason: '  Image is blurred  ' }, null, TODAY);
    const titer = result.items.find((i) => i.key === 'HEPB_TITER')!;
    expect(titer.status).toBe('DUE');
    expect(titer.detail).toBe('Rejected, resubmit');
    expect(titer.reason).toBe('Image is blurred');
  });

  it('Hep B Titer: a rejection with no reason given has a null reason (the row still says to resubmit)', () => {
    const result = buildScreeningProgress(null, { review_status: 'REJECTED', rejection_reason: '   ' }, null, TODAY);
    const titer = result.items.find((i) => i.key === 'HEPB_TITER')!;
    expect(titer.detail).toBe('Rejected, resubmit');
    expect(titer.reason).toBeNull();
  });

  it('Hep B Titer: a pending or approved titer never carries a reason', () => {
    const pending = buildScreeningProgress(null, { review_status: 'PENDING', rejection_reason: 'stale' }, null, TODAY);
    const approved = buildScreeningProgress(null, { review_status: 'APPROVED', rejection_reason: 'stale' }, null, TODAY);
    expect(pending.items.find((i) => i.key === 'HEPB_TITER')!.reason).toBeUndefined();
    expect(approved.items.find((i) => i.key === 'HEPB_TITER')!.reason).toBeUndefined();
  });

  it('Hep B Titer: an approved titer read non-reactive says "Follow-up needed" but stays VERIFIED, so the progress count does not change', () => {
    const titer = (result: ReturnType<typeof buildScreeningProgress>) => result.items.find((i) => i.key === 'HEPB_TITER')!;
    const alone = buildScreeningProgress(null, { review_status: 'APPROVED', titer_result: 'NON_REACTIVE' }, null, TODAY);
    expect(titer(alone)).toMatchObject({ status: 'VERIFIED', detail: 'Follow-up needed', followUp: true });
    expect(alone.verifiedCount).toBe(1);
    const everything = buildScreeningProgress(
      { status: 'COMPLIANT', due_date: '2026-08-31' },
      { review_status: 'APPROVED', titer_result: 'NON_REACTIVE' },
      { vaccine_type: 'Flu', quarter: 'Q3', next_due_date: '2026-12-31' },
      TODAY,
    );
    expect(everything.verifiedCount).toBe(3);
    expect(everything.percent).toBe(100);
  });

  it('Hep B Titer: the follow-up wording never says non-reactive, reactive or immune (it is the same plain wording as the notice)', () => {
    const titer = buildScreeningProgress(null, { review_status: 'APPROVED', titer_result: 'NON_REACTIVE' }, null, TODAY).items.find((i) => i.key === 'HEPB_TITER')!;
    expect(JSON.stringify(titer)).not.toMatch(/reactive|immune/i);
  });

  it.each([['REACTIVE'], ['NOT_APPLICABLE'], [null], [undefined]])(
    'Hep B Titer: an approved titer read %s is a plain Verified, with no follow-up',
    (titerResult) => {
      const titer = buildScreeningProgress(null, { review_status: 'APPROVED', titer_result: titerResult }, null, TODAY).items.find((i) => i.key === 'HEPB_TITER')!;
      expect(titer.status).toBe('VERIFIED');
      expect(titer.detail).toBeNull();
      expect(titer.followUp).toBeUndefined();
    },
  );

  it('Hep B Titer: only an APPROVED titer can need a follow-up; a pending or rejected one keeps its own wording', () => {
    const pending = buildScreeningProgress(null, { review_status: 'PENDING', titer_result: 'NON_REACTIVE' }, null, TODAY).items.find((i) => i.key === 'HEPB_TITER')!;
    const rejected = buildScreeningProgress(null, { review_status: 'REJECTED', titer_result: 'NON_REACTIVE' }, null, TODAY).items.find((i) => i.key === 'HEPB_TITER')!;
    expect(pending).toMatchObject({ status: 'DUE', detail: 'Pending review' });
    expect(rejected).toMatchObject({ status: 'DUE', detail: 'Rejected, resubmit' });
    expect(pending.followUp).toBeUndefined();
    expect(rejected.followUp).toBeUndefined();
  });

  it('Immunization: a future next_due_date is VERIFIED', () => {
    const result = buildScreeningProgress(
      null,
      null,
      { vaccine_type: 'Flu', quarter: 'Q3', next_due_date: '2026-12-31' },
      TODAY,
    );
    const immunization = result.items.find((i) => i.key === 'IMMUNIZATION')!;
    expect(immunization.status).toBe('VERIFIED');
    expect(immunization.label).toBe('Q3 Flu Immunization');
  });

  it('Immunization: a past next_due_date is DUE, with a formatted date in the detail', () => {
    const result = buildScreeningProgress(
      null,
      null,
      { vaccine_type: 'Flu', quarter: 'Q3', next_due_date: '2026-01-01' },
      TODAY,
    );
    const immunization = result.items.find((i) => i.key === 'IMMUNIZATION')!;
    expect(immunization.status).toBe('DUE');
    expect(immunization.detail).toBe('Due January 1');
  });

  it('Immunization: a dose with no next_due_date at all (one-time, nothing further owed) is VERIFIED', () => {
    const result = buildScreeningProgress(
      null,
      null,
      { vaccine_type: 'Hep B', quarter: null, next_due_date: null },
      TODAY,
    );
    const immunization = result.items.find((i) => i.key === 'IMMUNIZATION')!;
    expect(immunization.status).toBe('VERIFIED');
  });
});

describe('pickTiter — which Hep B upload speaks for the row (rows are newest first)', () => {
  it('no uploads -> null (the row says "Not yet submitted")', () => {
    expect(pickTiter([])).toBeNull();
  });

  it('a later upload does not undo an earlier approval: approved wins over a newer pending or rejected one', () => {
    expect(pickTiter([{ review_status: 'PENDING' }, { review_status: 'APPROVED' }])?.review_status).toBe('APPROVED');
    expect(pickTiter([{ review_status: 'REJECTED' }, { review_status: 'APPROVED' }])?.review_status).toBe('APPROVED');
  });

  it('with nothing approved, pending wins over a rejection (a resubmission is already waiting)', () => {
    expect(pickTiter([{ review_status: 'REJECTED' }, { review_status: 'PENDING' }])?.review_status).toBe('PENDING');
  });

  it('keeps the result recorded on the titer it picks, so the row can say a follow-up is needed', () => {
    expect(pickTiter([{ review_status: 'APPROVED', titer_result: 'NON_REACTIVE' }])?.titer_result).toBe('NON_REACTIVE');
  });

  it('the newest approved titer decides: a later reactive one replaces an earlier non-reactive one, and a later non-reactive one replaces an earlier reactive one', () => {
    const nonReactiveThenReactive = pickTiter([
      { review_status: 'APPROVED', titer_result: 'REACTIVE' },
      { review_status: 'APPROVED', titer_result: 'NON_REACTIVE' },
    ]);
    const reactiveThenNonReactive = pickTiter([
      { review_status: 'APPROVED', titer_result: 'NON_REACTIVE' },
      { review_status: 'APPROVED', titer_result: 'REACTIVE' },
    ]);
    expect(nonReactiveThenReactive?.titer_result).toBe('REACTIVE');
    expect(reactiveThenNonReactive?.titer_result).toBe('NON_REACTIVE');
  });

  it('a newer upload still waiting for review does not hide a follow-up that is still open', () => {
    const picked = pickTiter([{ review_status: 'PENDING' }, { review_status: 'APPROVED', titer_result: 'NON_REACTIVE' }]);
    expect(picked?.titer_result).toBe('NON_REACTIVE');
  });

  it('with only rejections, the newest rejection and its reason are used', () => {
    const picked = pickTiter([
      { review_status: 'REJECTED', rejection_reason: 'newest' },
      { review_status: 'REJECTED', rejection_reason: 'older' },
    ]);
    expect(picked?.rejection_reason).toBe('newest');
  });
});

describe('pickImmunization — judged per vaccine, the way the nightly job and the registry already do', () => {
  const dose = (vaccine_type: string, administered_date: string, next_due_date: string | null, extra: { dose?: number; quarter?: string | null } = {}) => ({
    vaccine_type,
    administered_date,
    next_due_date,
    dose: extra.dose ?? 1,
    quarter: extra.quarter ?? null,
  });

  it('no doses -> null (the row says "None on file")', () => {
    expect(pickImmunization([], TODAY)).toBeNull();
  });

  it('a newer flu shot does not hide an overdue Hep B booster: the overdue vaccine decides the row', () => {
    const picked = pickImmunization(
      [dose('Flu', '2026-06-10', '2027-06-10', { quarter: 'Q2' }), dose('Hepatitis B', '2026-01-05', '2026-05-01')],
      TODAY,
    );
    expect(picked?.vaccine_type).toBe('Hepatitis B');
    const progress = buildScreeningProgress(null, null, picked, TODAY);
    const row = progress.items.find((i) => i.key === 'IMMUNIZATION')!;
    expect(row.status).toBe('DUE');
    expect(row.label).toBe('Hepatitis B Immunization');
    expect(row.detail).toBe('Due May 1');
  });

  it('a newer dose of the same vaccine supersedes an older overdue one (not flagged)', () => {
    const picked = pickImmunization(
      [dose('Hepatitis B', '2026-05-20', '2026-11-20', { dose: 2 }), dose('Hepatitis B', '2026-01-05', '2026-02-05', { dose: 1 })],
      TODAY,
    );
    expect(picked?.dose).toBe(2);
    expect(buildScreeningProgress(null, null, picked, TODAY).items.find((i) => i.key === 'IMMUNIZATION')!.status).toBe('VERIFIED');
  });

  it('vaccine names are matched ignoring case and spaces, like the registry', () => {
    const picked = pickImmunization([dose(' hepatitis b ', '2026-05-20', '2026-11-20'), dose('Hepatitis B', '2026-01-05', '2026-02-05')], TODAY);
    expect(picked?.next_due_date).toBe('2026-11-20');
  });

  it('with several overdue vaccines the most overdue one decides the row', () => {
    const picked = pickImmunization([dose('Flu', '2025-06-01', '2026-03-01'), dose('Tetanus', '2024-01-01', '2026-01-01')], TODAY);
    expect(picked?.vaccine_type).toBe('Tetanus');
  });

  it('nothing overdue -> the newest dose overall labels the row and it is VERIFIED; a dose with no due date is never overdue', () => {
    const picked = pickImmunization(
      [dose('Flu', '2026-06-10', '2027-06-10', { quarter: 'Q2' }), dose('Hepatitis B', '2026-01-05', null)],
      TODAY,
    );
    expect(picked?.vaccine_type).toBe('Flu');
    const row = buildScreeningProgress(null, null, picked, TODAY).items.find((i) => i.key === 'IMMUNIZATION')!;
    expect(row.status).toBe('VERIFIED');
    expect(row.label).toBe('Q2 Flu Immunization');
  });

  it('does not reorder the caller\'s array', () => {
    const rows = [dose('Flu', '2025-01-01', null), dose('Tetanus', '2026-01-01', null)];
    const before = rows.map((r) => r.vaccine_type);
    pickImmunization(rows, TODAY);
    expect(rows.map((r) => r.vaccine_type)).toEqual(before);
  });
});

describe('clearanceBucket — admin landing page chart buckets', () => {
  const today = '2026-08-20';
  it('cleared records are up to date regardless of date', () => {
    expect(clearanceBucket({ status: 'COMPLIANT', due_date: '2026-01-31' }, today)).toBe('UP_TO_DATE');
  });
  it('an OVERDUE status, or an uncleared record past its deadline, is overdue', () => {
    expect(clearanceBucket({ status: 'OVERDUE', due_date: '2026-08-31' }, today)).toBe('OVERDUE');
    expect(clearanceBucket({ status: 'NON_COMPLIANT', due_date: '2026-08-19' }, today)).toBe('OVERDUE');
  });
  it('uncleared with the deadline within 15 days (inclusive) is due soon; further out is up to date', () => {
    expect(clearanceBucket({ status: 'NON_COMPLIANT', due_date: '2026-08-20' }, today)).toBe('DUE_SOON');
    expect(clearanceBucket({ status: 'PENDING', due_date: '2026-09-04' }, today)).toBe('DUE_SOON');
    expect(clearanceBucket({ status: 'PENDING', due_date: '2026-09-05' }, today)).toBe('UP_TO_DATE');
  });
});

describe('buildAdminBreakdown — department chart, totals, follow-up list', () => {
  const today = '2026-08-20';
  const employees: AdminEmployeeRow[] = [
    { id: 'e1', employee_id: 'VMMC-1', full_name: 'Ana Cruz', departments: { name: 'Nursing', code: 'NUR' } },
    { id: 'e2', employee_id: 'VMMC-2', full_name: 'Ben Reyes', departments: [{ name: 'Nursing', code: 'NUR' }] },
    { id: 'e3', employee_id: 'VMMC-3', full_name: 'Carlo Diaz', departments: { name: 'Radiology', code: 'RAD' } },
    { id: 'e4', employee_id: 'VMMC-4', full_name: 'Dina Lim', departments: null },
  ];
  const records = [
    { id: 'r1', employee_id: 'e1', status: 'COMPLIANT', due_date: '2026-03-31' },
    { id: 'r2', employee_id: 'e2', status: 'OVERDUE', due_date: '2026-06-30' },
    { id: 'r3', employee_id: 'e3', status: 'OVERDUE', due_date: '2026-05-31' },
    { id: 'r4', employee_id: 'e4', status: 'NON_COMPLIANT', due_date: '2026-08-31' },
    { id: 'r5', employee_id: 'gone', status: 'OVERDUE', due_date: '2026-01-31' }, // inactive employee: ignored
  ];

  it('counts every record into exactly one bucket, skipping records of inactive employees', () => {
    const { clearanceCounts } = buildAdminBreakdown(records, employees, today);
    expect(clearanceCounts).toEqual({ upToDate: 1, dueSoon: 1, overdue: 2 });
  });

  it('groups by department (largest first) and accepts the department join as object or array', () => {
    const { departmentClearance } = buildAdminBreakdown(records, employees, today);
    expect(departmentClearance[0]).toEqual({ name: 'Nursing', code: 'NUR', upToDate: 1, dueSoon: 0, overdue: 1 });
    expect(departmentClearance.map((d) => d.name)).toEqual(['Nursing', 'Radiology', 'Unassigned']);
  });

  it('lists overdue personnel, most overdue first, with their department and module', () => {
    const { followUps, followUpTotal } = buildAdminBreakdown(records, employees, today);
    expect(followUpTotal).toBe(2);
    expect(followUps.map((f) => f.fullName)).toEqual(['Carlo Diaz', 'Ben Reyes']);
    expect(followUps[0]).toMatchObject({ recordId: 'r3', employeeId: 'VMMC-3', department: 'Radiology', module: 'APE Exam', dueDate: '2026-05-31' });
  });

  it('caps the follow-up list but reports the true total', () => {
    const many = Array.from({ length: FOLLOW_UP_LIMIT + 5 }, (_, i) => ({ id: `x${i}`, employee_id: 'e2', status: 'OVERDUE', due_date: '2026-06-30' }));
    const { followUps, followUpTotal } = buildAdminBreakdown(many, employees, today);
    expect(followUps).toHaveLength(FOLLOW_UP_LIMIT);
    expect(followUpTotal).toBe(FOLLOW_UP_LIMIT + 5);
  });
});

describe('summariseAcknowledgments — the average time to acknowledge an escalation (paper p.12)', () => {
  const opened = '2026-06-01T08:00:00.000Z';
  /** An escalation opened at 08:00 and acknowledged `minutes` later. */
  const acked = (minutes: number, status = 'ACKNOWLEDGED'): EscalationAckRow => ({
    status,
    created_at: opened,
    acknowledged_at: new Date(Date.parse(opened) + minutes * 60_000).toISOString(),
  });
  const open = (): EscalationAckRow => ({ status: 'OPEN', created_at: opened, acknowledged_at: null });

  it('with nothing escalated there is no average (null, not 0) and nothing counted', () => {
    expect(summariseAcknowledgments([])).toEqual({ averageMinutes: null, acknowledged: 0, waiting: 0 });
  });

  it('averages only the escalations that were acknowledged', () => {
    const stats = summariseAcknowledgments([acked(10), acked(20), acked(60), open()]);
    expect(stats).toEqual({ averageMinutes: 30, acknowledged: 3, waiting: 1 });
  });

  it('an escalation acknowledged and resolved afterwards still counts as acknowledged, with its own time', () => {
    const stats = summariseAcknowledgments([acked(40, 'RESOLVED'), acked(20)]);
    expect(stats).toMatchObject({ averageMinutes: 30, acknowledged: 2, waiting: 0 });
  });

  it('rounds the average to whole minutes, halves upward, from the exact seconds', () => {
    expect(summariseAcknowledgments([acked(1), acked(2)]).averageMinutes).toBe(2); // 1.5
    expect(summariseAcknowledgments([acked(10), acked(11)]).averageMinutes).toBe(11); // 10.5
    expect(summariseAcknowledgments([acked(10), acked(10), acked(11)]).averageMinutes).toBe(10); // 10.33
    expect(summariseAcknowledgments([acked(0.5), acked(1)]).averageMinutes).toBe(1); // 0.75
  });

  it('counts only OPEN escalations as waiting; one resolved without ever being acknowledged is neither', () => {
    const resolvedUnacknowledged: EscalationAckRow = { status: 'RESOLVED', created_at: opened, acknowledged_at: null };
    const stats = summariseAcknowledgments([open(), open(), acked(5), resolvedUnacknowledged]);
    expect(stats).toEqual({ averageMinutes: 5, acknowledged: 1, waiting: 2 });
  });

  it('adds the still-open escalations from earlier years to the waiting count, and leaves the average alone', () => {
    const stats = summariseAcknowledgments([acked(30), open()], 3);
    expect(stats).toEqual({ averageMinutes: 30, acknowledged: 1, waiting: 4 });
    expect(summariseAcknowledgments([], 2)).toEqual({ averageMinutes: null, acknowledged: 0, waiting: 2 });
  });

  it('a clock that ran backwards counts as 0 minutes instead of pulling the average below zero', () => {
    const backwards: EscalationAckRow = { status: 'ACKNOWLEDGED', created_at: opened, acknowledged_at: '2026-06-01T07:00:00.000Z' };
    expect(summariseAcknowledgments([backwards, acked(30)])).toMatchObject({ averageMinutes: 15, acknowledged: 2 });
    expect(summariseAcknowledgments([backwards]).averageMinutes).toBe(0);
  });

  it('skips a row whose timestamp cannot be read, so one bad row never makes the average NaN', () => {
    const garbled: EscalationAckRow = { status: 'ACKNOWLEDGED', created_at: opened, acknowledged_at: 'not a date' };
    const noOpen: EscalationAckRow = { status: 'ACKNOWLEDGED', created_at: '', acknowledged_at: opened };
    expect(summariseAcknowledgments([garbled, noOpen, acked(12)])).toEqual({ averageMinutes: 12, acknowledged: 1, waiting: 0 });
  });
});

describe('DashboardService.getOverview (admin) — the acknowledgment figure', () => {
  const admin = { role: 'ADMIN' } as EmployeeContext;
  const at = (iso: string, minutes = 0) => new Date(Date.parse(iso) + minutes * 60_000).toISOString();

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-20T08:00:00.000Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  /** Real service, in-memory database. `failing` makes the escalations queries fail: both (`error` answers with an error,
   * `throw` rejects), or just the first (this cycle's rows) or just the second (still-open earlier ones). */
  function build(failing?: 'error' | 'throw' | 'first-only' | 'second-only') {
    const db = new InMemoryDatabase();
    db.seed('sla_definitions', { name: 'Annual Physical Exam', tracking_type: 'APE', active: true });
    db.seed('departments', { id: 'dept-1', name: 'Nursing', code: 'NUR' });
    db.seed('employees', { id: 'emp-1', employee_id: 'VMMC-1', full_name: 'Ana Cruz', department_id: 'dept-1' });
    let seq = 0;
    const escalation = (row: { created_at: string; status?: string; acknowledgedAfterMinutes?: number }) =>
      db.seed('escalations', {
        event_id: `event-${++seq}`,
        employee_id: 'emp-1',
        status: row.status ?? 'OPEN',
        created_at: row.created_at,
        acknowledged_at: row.acknowledgedAfterMinutes === undefined ? null : at(row.created_at, row.acknowledgedAfterMinutes),
      });
    const broken: Record<string, unknown> = {};
    for (const method of ['select', 'gte', 'lt', 'eq', 'order', 'range', 'returns']) broken[method] = () => broken;
    broken.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      failing === 'throw' ? reject(new Error('network down')) : resolve({ data: null, error: { message: 'relation does not exist' } });
    let escalationQueries = 0; // the service asks for this cycle's rows first, then for the earlier open ones
    const fails = () => {
      escalationQueries++;
      return failing === 'first-only' ? escalationQueries === 1 : failing === 'second-only' ? escalationQueries === 2 : !!failing;
    };
    const client = {
      ...db.client,
      from: (table: string) => (table === 'escalations' && fails() ? broken : db.client.from(table)),
    };
    const supabase = { getClient: () => client } as unknown as SupabaseService;
    const service = new DashboardService(supabase, new SlaSettingsService(supabase));
    return { service, escalation, db, client };
  }

  it('counts the sign-up requests still waiting', async () => {
    const { service, db } = build();
    const ask = (email: string, status: string) => db.seed('signup_requests', { email, full_name: 'X', department_id: 'dept-1', employment_type: 'COS', status });
    ask('a@x', 'PENDING');
    ask('b@x', 'PENDING');
    ask('c@x', 'REJECTED');
    ask('d@x', 'APPROVED');

    expect(((await service.getOverview(admin)) as AdminOverview).signupRequestsWaiting).toBe(2);
  });

  it('shows no waiting requests, and still loads, when they cannot be read', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, client } = build();
    const from = client.from;
    client.from = (table: string) => {
      if (table === 'signup_requests') throw new Error('relation does not exist');
      return from(table);
    };

    const overview = (await service.getOverview(admin)) as AdminOverview;

    expect(overview.signupRequestsWaiting).toBe(0);
    expect(overview.totalPersonnel).toBe(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Could not count the sign-up requests'));
    warn.mockRestore();
  });

  it("averages this year's acknowledged escalations and counts every open one, including last year's", async () => {
    const { service, escalation } = build();
    escalation({ created_at: '2026-03-02T09:00:00.000Z', status: 'ACKNOWLEDGED', acknowledgedAfterMinutes: 30 });
    escalation({ created_at: '2026-05-10T09:00:00.000Z', status: 'RESOLVED', acknowledgedAfterMinutes: 90 });
    escalation({ created_at: '2026-07-01T09:00:00.000Z' }); // still open this year
    escalation({ created_at: '2025-11-20T09:00:00.000Z', status: 'ACKNOWLEDGED', acknowledgedAfterMinutes: 5000 }); // last year: not in the average
    escalation({ created_at: '2025-10-01T09:00:00.000Z' }); // last year and still open: waiting
    escalation({ created_at: '2025-08-01T09:00:00.000Z' }); // another one, so the earlier open ones are not the same number as the earlier acknowledged ones
    escalation({ created_at: '2025-09-01T09:00:00.000Z', status: 'RESOLVED' }); // last year, resolved unacknowledged: nothing

    const overview = (await service.getOverview(admin)) as AdminOverview;
    expect(overview.acknowledgment).toEqual({ averageMinutes: 60, acknowledged: 2, waiting: 3 });
  });

  it('puts the year boundary at the start of 1 January (UTC): the first instant is this year, the last one before it is last year', async () => {
    const { service, escalation } = build();
    escalation({ created_at: '2026-01-01T00:00:00.000Z', status: 'ACKNOWLEDGED', acknowledgedAfterMinutes: 10 });
    escalation({ created_at: '2025-12-31T23:59:59.999Z', status: 'ACKNOWLEDGED', acknowledgedAfterMinutes: 1000 });
    escalation({ created_at: '2025-12-31T23:59:59.999Z' }); // open, last year: still waiting
    escalation({ created_at: '2026-01-01T00:00:00.000Z' }); // open, at the very start of this year: waiting, and counted once
    const overview = (await service.getOverview(admin)) as AdminOverview;
    expect(overview.acknowledgment).toEqual({ averageMinutes: 10, acknowledged: 1, waiting: 2 });
  });

  // HANDOFF row 34: the database answers at most 1,000 rows to one request and says nothing when it cuts.
  it("counts every acknowledged escalation of the year when there are more than the 1,000 rows the database answers at once", async () => {
    const { service, escalation } = build();
    for (let i = 0; i < 1_100; i++) escalation({ created_at: '2026-03-02T09:00:00.000Z', status: 'ACKNOWLEDGED', acknowledgedAfterMinutes: 30 });

    const overview = (await service.getOverview(admin)) as AdminOverview;

    expect(overview.acknowledgment).toEqual({ averageMinutes: 30, acknowledged: 1_100, waiting: 0 });
  });

  it('with no escalations at all the average is null and nothing is waiting', async () => {
    const { service } = build();
    const overview = (await service.getOverview(admin)) as AdminOverview;
    expect(overview.acknowledgment).toEqual({ averageMinutes: null, acknowledged: 0, waiting: 0 });
  });

  it.each(['error', 'throw', 'first-only', 'second-only'] as const)('when the escalations cannot be read (%s) the figure is null and the rest of the page still loads', async (failing) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service } = build(failing);
    const overview = (await service.getOverview(admin)) as AdminOverview;
    expect(overview.acknowledgment).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Could not read escalation acknowledgment times'));
    warn.mockRestore();
    expect(overview.role).toBe('admin');
    expect(overview.totalPersonnel).toBe(1);
  });

  describe('the lead-time figure (paper p.12): how early this year\'s clearances were uploaded', () => {
    /** One cleared exam of an active person: the record, the person and the file the clearance rests on. */
    function cleared(db: InMemoryDatabase, n: number, due: string, uploadedAt: string | null, over: { employment_status?: string; cycle_year?: number; status?: string; linked?: boolean; cleared_at?: string } = {}) {
      db.seed('employees', { id: `lt-emp-${n}`, employee_id: `VMMC-LT-${n}`, full_name: `Person ${n}`, department_id: 'dept-1', employment_status: over.employment_status ?? 'ACTIVE', role: 'STAFF' });
      if (uploadedAt) db.seed('documents', { id: `lt-doc-${n}`, employee_id: `lt-emp-${n}`, doc_type: 'APE', uploaded_at: uploadedAt });
      db.seed('compliance_records', {
        id: `lt-rec-${n}`, employee_id: `lt-emp-${n}`, cycle_year: over.cycle_year ?? 2026, status: over.status ?? 'COMPLIANT', clinical_status: 'COMPLIANT',
        due_date: due, birthday_date: due.slice(0, 8) + '10', window_open_date: due.slice(0, 8) + '01', approved_document_id: over.linked === false ? null : `lt-doc-${n}`, cleared_at: over.cleared_at ?? null,
      });
    }
    const lead = async (service: DashboardService) => ((await service.getOverview(admin)) as AdminOverview).leadTime;

    it('with no clearances at all there is no average (null, not 0)', async () => {
      const { service } = build();
      expect(await lead(service)).toEqual({ averageDays: null, measured: 0, onTime: 0, late: 0 });
    });

    it('averages the days between the upload and the deadline: early is positive, the deadline day is 0, after it is negative', async () => {
      const { service, db } = build();
      cleared(db, 1, '2026-08-31', '2026-08-11T02:00:00.000Z'); // 20 days early
      cleared(db, 2, '2026-08-15', '2026-08-17T02:00:00.000Z'); // 2 days late
      cleared(db, 3, '2026-08-31', '2026-08-31T10:00:00.000Z'); // on the deadline day (18:00 in Manila)
      expect(await lead(service)).toEqual({ averageDays: 6, measured: 3, onTime: 2, late: 1 });
    });

    it('counts the upload by its day in Manila, not in UTC: 17:30 UTC on the deadline is already the next day there, so one day late', async () => {
      const { service, db } = build();
      cleared(db, 1, '2026-08-31', '2026-08-31T17:30:00.000Z');
      expect(await lead(service)).toEqual({ averageDays: -1, measured: 1, onTime: 0, late: 1 });
    });

    it('measures from the upload, not from when it was approved or cleared', async () => {
      const { service, db } = build();
      cleared(db, 1, '2026-08-31', '2026-08-10T01:00:00.000Z', { cleared_at: '2026-09-20T01:00:00.000Z' });
      expect((await lead(service))?.averageDays).toBe(21);
    });

    it('leaves out what is not a cleared exam of this year by an active person, or has no file to measure from', async () => {
      const { service, db } = build();
      cleared(db, 1, '2026-08-31', '2026-08-21T02:00:00.000Z'); // counted: 10 days early
      cleared(db, 2, '2026-08-31', '2026-08-01T02:00:00.000Z', { status: 'NON_COMPLIANT' }); // not cleared
      cleared(db, 3, '2025-08-31', '2025-08-01T02:00:00.000Z', { cycle_year: 2025 }); // last year
      cleared(db, 4, '2026-08-31', '2026-08-01T02:00:00.000Z', { employment_status: 'INACTIVE' }); // left
      cleared(db, 5, '2026-08-31', '2026-08-01T02:00:00.000Z', { linked: false }); // cleared with no exam file linked
      cleared(db, 6, '2026-08-31', null); // its file is not there to read
      expect(await lead(service)).toEqual({ averageDays: 10, measured: 1, onTime: 1, late: 0 });
    });

    it('measures everyone cleared, however many there are (the file lookups go in batches)', async () => {
      const { service, db } = build();
      for (let n = 1; n <= 250; n++) cleared(db, n, '2026-08-31', '2026-08-21T02:00:00.000Z'); // 10 days early each
      expect(await lead(service)).toEqual({ averageDays: 10, measured: 250, onTime: 250, late: 0 });
    });

    it.each(['error', 'throw'] as const)('when the exam files cannot be read (%s) the figure is null and the rest of the page still loads', async (how) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { service, db, client } = build();
      cleared(db, 1, '2026-08-31', '2026-08-11T02:00:00.000Z');
      const from = client.from;
      const broken: Record<string, unknown> = {};
      for (const method of ['select', 'in', 'returns']) broken[method] = () => broken;
      broken.then = (resolve: (value: unknown) => unknown) => resolve({ data: null, error: { message: 'relation does not exist' } });
      client.from = (table: string) => {
        if (table !== 'documents') return from(table);
        if (how === 'throw') throw new Error('network down');
        return broken as ReturnType<typeof from>;
      };

      const overview = (await service.getOverview(admin)) as AdminOverview;

      expect(overview.leadTime).toBeNull();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Could not read the upload days for the lead-time figure'));
      warn.mockRestore();
      expect(overview.role).toBe('admin');
      expect(overview.acknowledgment).not.toBeNull();
    });
  });
});

describe('summariseLeadTimes — whole days from the upload day (Manila) to the deadline', () => {
  const row = (due_date: string, uploaded_at: string | null): LeadTimeRow => ({ due_date, uploaded_at });

  it('no rows: no average', () => {
    expect(summariseLeadTimes([])).toEqual({ averageDays: null, measured: 0, onTime: 0, late: 0 });
  });

  it('the deadline day itself is on time, with a lead time of 0', () => {
    expect(summariseLeadTimes([row('2026-08-31', '2026-08-31T03:00:00.000Z')])).toEqual({ averageDays: 0, measured: 1, onTime: 1, late: 0 });
  });

  it('rounds the average to whole days, halves upward', () => {
    expect(summariseLeadTimes([row('2026-08-31', '2026-08-30T02:00:00.000Z'), row('2026-08-31', '2026-08-28T02:00:00.000Z')]).averageDays).toBe(2); // (1 + 3) / 2
    expect(summariseLeadTimes([row('2026-08-31', '2026-08-30T02:00:00.000Z'), row('2026-08-31', '2026-08-29T02:00:00.000Z')]).averageDays).toBe(2); // 1.5
    expect(summariseLeadTimes([row('2026-08-31', '2026-09-01T02:00:00.000Z'), row('2026-08-31', '2026-08-31T02:00:00.000Z')]).averageDays).toBe(0); // -0.5 rounds up to 0, never "-0"
  });

  it('an average just under a day late reads as 0, not as negative zero', () => {
    const stats = summariseLeadTimes([row('2026-08-31', '2026-08-31T02:00:00.000Z'), row('2026-08-31', '2026-08-31T03:00:00.000Z'), row('2026-08-31', '2026-09-01T03:00:00.000Z')]);
    expect(Object.is(stats.averageDays, 0)).toBe(true);
    expect(stats.late).toBe(1);
  });

  it('skips a row whose upload time or deadline cannot be read, so one bad row cannot turn the average into NaN', () => {
    const stats = summariseLeadTimes([row('2026-08-31', '2026-08-21T02:00:00.000Z'), row('2026-08-31', null), row('2026-08-31', 'not a date'), row('soon', '2026-08-21T02:00:00.000Z')]);
    expect(stats).toEqual({ averageDays: 10, measured: 1, onTime: 1, late: 0 });
  });
});

describe('DashboardService.getOverview (staff) — the Hep B row reads what the reviewer recorded', () => {
  const staff = { id: 'emp-1', employeeId: 'VMMC-1', departmentId: 'dept-1', role: 'STAFF' } as EmployeeContext;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-20T08:00:00.000Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  /** Real service over the in-memory database, with one person who has one Hep B titer on file. */
  function build(titer: { review_status: string; titer_result: string } | null) {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'dept-1', name: 'Nursing', code: 'NUR' });
    db.seed('employees', { id: 'emp-1', employee_id: 'VMMC-1', full_name: 'Ana Cruz', department_id: 'dept-1', employment_status: 'ACTIVE', role: 'STAFF' });
    if (titer) db.seed('documents', { employee_id: 'emp-1', doc_type: 'HEPB_TITER', uploaded_at: '2026-08-01T00:00:00.000Z', ...titer });
    const supabase = { getClient: () => db.client } as unknown as SupabaseService;
    return new DashboardService(supabase, new SlaSettingsService(supabase));
  }

  const hepB = async (service: DashboardService) =>
    ((await service.getOverview(staff)) as StaffOverview).screeningProgress.items.find((i) => i.key === 'HEPB_TITER')!;

  it('an approved titer the reviewer recorded as non-reactive comes back as a follow-up (the column is really read from the database)', async () => {
    expect(await hepB(build({ review_status: 'APPROVED', titer_result: 'NON_REACTIVE' }))).toMatchObject({
      status: 'VERIFIED',
      detail: 'Follow-up needed',
      followUp: true,
    });
  });

  it('an approved reactive titer is a plain Verified', async () => {
    const row = await hepB(build({ review_status: 'APPROVED', titer_result: 'REACTIVE' }));
    expect(row).toMatchObject({ status: 'VERIFIED', detail: null });
    expect(row.followUp).toBeUndefined();
  });

  it('with no titer on file the row still says it was not submitted', async () => {
    expect(await hepB(build(null))).toMatchObject({ status: 'MISSING', detail: 'Not yet submitted' });
  });
});

describe('pickImmunizationUpload: which uploaded certificate speaks for the Immunization row (rows are newest first)', () => {
  const pending = { review_status: 'PENDING' };
  const rejected = (reason: string | null) => ({ review_status: 'REJECTED', rejection_reason: reason });
  const approved = { review_status: 'APPROVED' };

  it('no uploads -> null', () => {
    expect(pickImmunizationUpload([])).toBeNull();
  });

  it('a certificate waiting for review wins over a rejection, whichever is newer', () => {
    expect(pickImmunizationUpload([rejected('Blurry.'), pending])).toBe(pending as never);
    expect(pickImmunizationUpload([pending, rejected('Blurry.')])).toBe(pending as never);
  });

  it('an old approved certificate never hides a newer one that is waiting (an immunization recurs, unlike the one-time Hep B titer)', () => {
    expect(pickImmunizationUpload([pending, approved])).toBe(pending as never);
  });

  it('approved certificates are not looked at at all: approving recorded the dose, and the dose decides', () => {
    expect(pickImmunizationUpload([approved, approved])).toBeNull();
  });

  it('with only rejections, the newest one and its reason are used', () => {
    const newest = rejected('Cut off.');
    expect(pickImmunizationUpload([newest, rejected('Blurry.')])).toBe(newest as never);
  });
});

describe('buildScreeningProgress: the Immunization row and an uploaded certificate', () => {
  const row = (dose: Parameters<typeof buildScreeningProgress>[2], upload: Parameters<typeof buildScreeningProgress>[4]) =>
    buildScreeningProgress(null, null, dose, TODAY, upload).items.find((i) => i.key === 'IMMUNIZATION')!;
  const upToDate = { vaccine_type: 'Influenza', quarter: 'Q2', next_due_date: '2026-12-31' };
  const overdue = { vaccine_type: 'Influenza', quarter: 'Q2', next_due_date: '2026-01-01' };

  it('nothing on file and a certificate waiting: "Pending review", not "None on file"', () => {
    expect(row(null, { review_status: 'PENDING' })).toEqual({ key: 'IMMUNIZATION', label: 'Immunization', status: 'DUE', detail: 'Pending review', canSubmit: false });
  });

  it('nothing on file and a rejected certificate: "Rejected, resubmit" with the reviewer\'s reason', () => {
    expect(row(null, { review_status: 'REJECTED', rejection_reason: '  The card is cut off.  ' })).toEqual({
      key: 'IMMUNIZATION',
      label: 'Immunization',
      status: 'DUE',
      detail: 'Rejected, resubmit',
      reason: 'The card is cut off.',
      canSubmit: true,
    });
    expect(row(null, { review_status: 'REJECTED', rejection_reason: '   ' }).reason).toBeNull();
  });

  it('nothing on file and no certificate: unchanged, "None on file"', () => {
    expect(row(null, null)).toEqual({ key: 'IMMUNIZATION', label: 'Immunization', status: 'MISSING', detail: 'None on file', canSubmit: true });
  });

  it('an up-to-date dose stays Verified, with its own vaccine name, whatever else was uploaded', () => {
    expect(row(upToDate, { review_status: 'PENDING' })).toEqual({ key: 'IMMUNIZATION', label: 'Q2 Influenza Immunization', status: 'VERIFIED', detail: null, canSubmit: false });
    expect(row(upToDate, { review_status: 'REJECTED', rejection_reason: 'x' })).toMatchObject({ status: 'VERIFIED', detail: null });
  });

  it('an overdue dose with a new certificate waiting says "Pending review" instead of a due date the person has already answered', () => {
    expect(row(overdue, { review_status: 'PENDING' })).toEqual({ key: 'IMMUNIZATION', label: 'Immunization', status: 'DUE', detail: 'Pending review', canSubmit: false });
  });

  it('an overdue dose keeps saying when it was due, even after a rejection (the person still owes it)', () => {
    expect(row(overdue, { review_status: 'REJECTED', rejection_reason: 'x' })).toEqual({
      key: 'IMMUNIZATION',
      label: 'Q2 Influenza Immunization',
      status: 'DUE',
      detail: 'Due January 1',
      canSubmit: true,
    });
  });

  it('a certificate waiting for review is not counted as verified in the progress ring', () => {
    const progress = buildScreeningProgress(null, null, null, TODAY, { review_status: 'PENDING' });
    expect(progress.verifiedCount).toBe(0);
    expect(progress.total).toBe(3);
  });

  it('an older caller that passes no certificate at all still gets exactly the old rows', () => {
    expect(buildScreeningProgress(null, null, null, TODAY).items[2]).toMatchObject({ status: 'MISSING', detail: 'None on file' });
  });
});

describe('DashboardService.getOverview (staff): the Immunization row reads the doses and the uploaded certificates', () => {
  const staff = { id: 'emp-1', employeeId: 'VMMC-1', departmentId: 'dept-1', role: 'STAFF' } as EmployeeContext;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-20T08:00:00.000Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function build(seed: (db: InMemoryDatabase) => void) {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'dept-1', name: 'Nursing', code: 'NUR' });
    db.seed('employees', { id: 'emp-1', employee_id: 'VMMC-1', full_name: 'Ana Cruz', department_id: 'dept-1', employment_status: 'ACTIVE', role: 'STAFF' });
    db.seed('employees', { id: 'emp-2', employee_id: 'VMMC-2', full_name: 'Ben Reyes', department_id: 'dept-1', employment_status: 'ACTIVE', role: 'STAFF' });
    seed(db);
    const supabase = { getClient: () => db.client } as unknown as SupabaseService;
    return new DashboardService(supabase, new SlaSettingsService(supabase));
  }
  const upload = (over: Record<string, unknown>) => ({ employee_id: 'emp-1', doc_type: 'IMMUNIZATION', uploaded_at: '2026-08-01T00:00:00.000Z', ...over });
  const immunization = async (service: DashboardService) =>
    ((await service.getOverview(staff)) as StaffOverview).screeningProgress.items.find((i) => i.key === 'IMMUNIZATION')!;

  it('a certificate waiting for review shows as pending (the certificates are really read from the database)', async () => {
    const service = build((db) => db.seed('documents', upload({ review_status: 'PENDING' })));
    expect(await immunization(service)).toMatchObject({ status: 'DUE', detail: 'Pending review' });
  });

  it('a rejected certificate shows the reason', async () => {
    const service = build((db) => db.seed('documents', upload({ review_status: 'REJECTED', rejection_reason: 'The card is cut off.' })));
    expect(await immunization(service)).toMatchObject({ status: 'DUE', detail: 'Rejected, resubmit', reason: 'The card is cut off.' });
  });

  it('an approved certificate shows through the dose recorded from it', async () => {
    const service = build((db) => {
      db.seed('documents', upload({ id: 'doc-1', review_status: 'APPROVED' }));
      db.seed('immunizations', { employee_id: 'emp-1', document_id: 'doc-1', vaccine_type: 'Influenza', dose: 1, administered_date: '2026-07-01', next_due_date: '2027-07-01', quarter: 'Q3' });
    });
    expect(await immunization(service)).toMatchObject({ status: 'VERIFIED', label: 'Q3 Influenza Immunization', detail: null });
  });

  it("another person's certificate, and this person's other kinds of upload, are not looked at", async () => {
    const service = build((db) => {
      db.seed('documents', upload({ employee_id: 'emp-2', review_status: 'PENDING' }));
      db.seed('documents', upload({ doc_type: 'HEPB_TITER', review_status: 'PENDING' }));
      db.seed('documents', upload({ doc_type: 'APE', review_status: 'PENDING' }));
    });
    expect(await immunization(service)).toMatchObject({ status: 'MISSING', detail: 'None on file' });
  });
});
