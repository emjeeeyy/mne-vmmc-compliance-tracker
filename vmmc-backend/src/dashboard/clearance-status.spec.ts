import type { EmployeeContext } from '../auth/types/role';
import { SlaSettingsService } from '../compliance/sla-settings.service';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { buildClearanceStatus } from './clearance-status';
import { DashboardService } from './dashboard.service';
import type { StaffOverview } from './types';

/** The staff dashboard's status card: one honest answer to "am I cleared, and what do I do now?" */
const record = (over: Record<string, unknown> = {}) => ({
  id: 'rec-1',
  status: 'NON_COMPLIANT',
  clinical_status: 'COMPLIANT',
  window_open_date: '2026-11-01',
  due_date: '2026-11-30',
  ...over,
});
const upload = (review_status: string, over: Record<string, unknown> = {}) => ({
  compliance_record_id: 'rec-1',
  review_status,
  rejection_reason: null,
  uploaded_at: '2026-11-10T02:00:00.000Z',
  ...over,
});
const status = (input: Partial<Parameters<typeof buildClearanceStatus>[0]> = {}) =>
  buildClearanceStatus({ cycleYear: 2026, record: record(), uploads: [], openCase: false, today: '2026-11-15', ...input });

describe('buildClearanceStatus', () => {
  it('between the first reminder and the deadline, with nothing sent, is due soon', () => {
    expect(status()).toEqual({
      state: 'DUE_SOON',
      cycleYear: 2026,
      dueDate: '2026-11-30',
      windowOpenDate: '2026-11-01',
      nextDueDate: null,
      daysLeft: 15,
      submission: 'NONE',
      sentOn: null,
      reason: null,
    });
  });

  it('starts "due soon" on the first reminder day itself, and is "not due yet" the day before', () => {
    expect(status({ today: '2026-11-01' }).state).toBe('DUE_SOON');
    expect(status({ today: '2026-10-31', record: record({ status: 'PENDING' }) }).state).toBe('NOT_DUE');
  });

  it('is still due soon on the deadline day, and overdue the day after', () => {
    expect(status({ today: '2026-11-30' })).toMatchObject({ state: 'DUE_SOON', daysLeft: 0 });
    expect(status({ today: '2026-12-01' })).toMatchObject({ state: 'OVERDUE', daysLeft: -1 });
  });

  it('a record the scan already marked overdue is overdue', () => {
    expect(status({ record: record({ status: 'OVERDUE' }) }).state).toBe('OVERDUE');
  });

  it('a cleared record is cleared, and says when the NEXT screening is due: the end of the birth month next year', () => {
    expect(status({ record: record({ status: 'COMPLIANT' }), today: '2026-12-08' })).toMatchObject({
      state: 'CLEARED',
      nextDueDate: '2027-11-30',
    });
  });

  it('the next due date follows the calendar for February births', () => {
    const feb = record({ status: 'COMPLIANT', due_date: '2027-02-28' });
    expect(status({ cycleYear: 2027, record: feb, today: '2027-03-01' }).nextDueDate).toBe('2028-02-29');
  });

  it('an upload waiting for review says so, with the Manila day it was sent', () => {
    const late = upload('PENDING', { uploaded_at: '2026-11-10T17:00:00.000Z' }); // 1 a.m. on the 11th in Manila
    expect(status({ uploads: [late] })).toMatchObject({ state: 'WAITING_REVIEW', submission: 'PENDING', sentOn: '2026-11-11' });
  });

  it('a rejected upload is sent back, with the reviewer’s reason', () => {
    expect(status({ uploads: [upload('REJECTED', { rejection_reason: '  Blurred.  ' })] })).toMatchObject({
      state: 'SENT_BACK',
      submission: 'REJECTED',
      reason: 'Blurred.',
    });
  });

  it('a newer upload that is waiting wins over an older rejection', () => {
    const rows = [upload('PENDING', { uploaded_at: '2026-11-12T02:00:00.000Z' }), upload('REJECTED', { rejection_reason: 'Blurred.' })];
    expect(status({ uploads: rows })).toMatchObject({ state: 'WAITING_REVIEW', reason: null, sentOn: '2026-11-12' });
  });

  it('the newest of two rejections gives the reason', () => {
    const rows = [
      upload('REJECTED', { rejection_reason: 'Older.', uploaded_at: '2026-11-02T00:00:00.000Z' }),
      upload('REJECTED', { rejection_reason: 'Newer.', uploaded_at: '2026-11-12T00:00:00.000Z' }),
    ];
    expect(status({ uploads: rows }).reason).toBe('Newer.');
  });

  it('never says "sent back" once something for this year was approved', () => {
    const rows = [upload('APPROVED'), upload('REJECTED', { rejection_reason: 'Blurred.' })];
    expect(status({ uploads: rows })).toMatchObject({ state: 'DUE_SOON', submission: 'NONE', reason: null });
  });

  it('past the deadline it stays overdue while the upload waits (the paper: overdue until approved)', () => {
    expect(status({ today: '2026-12-08', uploads: [upload('PENDING')] })).toMatchObject({
      state: 'OVERDUE',
      submission: 'PENDING',
      sentOn: '2026-11-10',
    });
  });

  it('past the deadline a rejected upload is overdue, with the reason', () => {
    expect(status({ today: '2026-12-08', uploads: [upload('REJECTED', { rejection_reason: 'Blurred.' })] })).toMatchObject({
      state: 'OVERDUE',
      submission: 'REJECTED',
      reason: 'Blurred.',
    });
  });

  it('ignores an upload that belongs to another year’s record', () => {
    expect(status({ uploads: [upload('PENDING', { compliance_record_id: 'rec-2025' })] }).state).toBe('DUE_SOON');
  });

  it('counts an upload with no record link only if it was sent this year (Manila)', () => {
    const unlinked = (uploaded_at: string) => upload('PENDING', { compliance_record_id: null, uploaded_at });
    expect(status({ uploads: [unlinked('2025-12-31T16:30:00.000Z')] }).state).toBe('WAITING_REVIEW'); // already 2026 in Manila
    expect(status({ uploads: [unlinked('2025-12-30T00:00:00.000Z')] }).state).toBe('DUE_SOON');
  });

  it('counts an unlinked file for the exam shown when that exam is from another year', () => {
    const unlinked = (uploaded_at: string) => upload('PENDING', { compliance_record_id: null, uploaded_at });
    // Last year's exam, still unfinished in January: the late file counts, and so does one sent back then.
    const late = { record: record({ status: 'OVERDUE', window_open_date: '2025-12-01', due_date: '2025-12-31' }), cycleYear: 2025, today: '2026-01-10' };
    expect(status({ ...late, uploads: [unlinked('2026-01-05T02:00:00.000Z')] }).submission).toBe('PENDING');
    expect(status({ ...late, uploads: [unlinked('2025-12-20T02:00:00.000Z')] }).submission).toBe('PENDING');
    // Next year's exam, open since December: a file sent in December counts.
    const early = { record: record({ window_open_date: '2026-12-22', due_date: '2027-01-31' }), cycleYear: 2027, today: '2026-12-23' };
    expect(status({ ...early, uploads: [unlinked('2026-12-23T02:00:00.000Z')] }).submission).toBe('PENDING');
  });

  it('a positive result not yet closed is under clinical review, whatever else is true', () => {
    const critical = record({ clinical_status: 'CRITICAL' });
    expect(status({ record: critical }).state).toBe('CLINICAL_REVIEW');
    expect(status({ record: record({ clinical_status: 'CRITICAL', status: 'COMPLIANT' }) })).toMatchObject({
      state: 'CLINICAL_REVIEW',
      nextDueDate: null,
    });
    expect(status({ record: critical, today: '2026-12-08' }).state).toBe('CLINICAL_REVIEW');
  });

  it('a case still open from an earlier year is under clinical review even after a clean exam this year', () => {
    expect(status({ record: record({ status: 'COMPLIANT' }), openCase: true }).state).toBe('CLINICAL_REVIEW');
    expect(status({ record: null, openCase: true }).state).toBe('CLINICAL_REVIEW');
  });

  it('with no record for this year there is no schedule yet', () => {
    expect(status({ record: null })).toEqual({
      state: 'NO_SCHEDULE',
      cycleYear: 2026,
      dueDate: null,
      windowOpenDate: null,
      nextDueDate: null,
      daysLeft: null,
      submission: 'NONE',
      sentOn: null,
      reason: null,
    });
  });
});

describe('DashboardService.getOverview (staff): the status card and the X-ray row use the person’s own uploads', () => {
  const staff = { id: 'emp-1', employeeId: 'VMMC-1', departmentId: 'dept-1', role: 'STAFF' } as EmployeeContext;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-05T02:00:00.000Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const cycle = (over: Record<string, unknown> = {}) => ({
    id: 'rec-2027',
    employee_id: 'emp-1',
    cycle_year: 2027,
    status: 'NON_COMPLIANT',
    clinical_status: 'COMPLIANT',
    birthday_date: '2027-01-10',
    window_open_date: '2026-12-27',
    due_date: '2027-01-31',
    ...over,
  });
  const xray = (over: Record<string, unknown>) => ({
    employee_id: 'emp-1',
    compliance_record_id: 'rec-2027',
    doc_type: 'APE',
    uploaded_at: '2027-01-03T02:00:00.000Z',
    ...over,
  });

  async function overview(seed: (db: InMemoryDatabase) => void) {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'dept-1', name: 'Nursing', code: 'NUR' });
    for (const [id, name] of [['emp-1', 'Ana Cruz'], ['emp-2', 'Ben Reyes']]) {
      db.seed('employees', { id, employee_id: `VMMC-${id}`, full_name: name, department_id: 'dept-1', employment_status: 'ACTIVE', role: 'STAFF' });
    }
    seed(db);
    const supabase = { getClient: () => db.client } as unknown as SupabaseService;
    return (await new DashboardService(supabase, new SlaSettingsService(supabase)).getOverview(staff)) as StaffOverview;
  }
  const apeRow = (o: StaffOverview) => o.screeningProgress.items.find((i) => i.key === 'APE')!;

  it('an X-ray waiting for review is not reported as missing', async () => {
    const o = await overview((db) => {
      db.seed('compliance_records', cycle());
      db.seed('documents', xray({ review_status: 'PENDING' }));
    });
    expect(o.clearance).toMatchObject({ state: 'WAITING_REVIEW', cycleYear: 2027, sentOn: '2027-01-03' });
    expect(apeRow(o)).toMatchObject({ status: 'DUE', detail: 'Pending review' });
    expect(o.pendingActions).toContain('APE Chest X-Ray');
  });

  it('a rejected X-ray shows the reason on the card and on its row', async () => {
    const o = await overview((db) => {
      db.seed('compliance_records', cycle());
      db.seed('documents', xray({ review_status: 'REJECTED', rejection_reason: 'Blurred.' }));
    });
    expect(o.clearance).toMatchObject({ state: 'SENT_BACK', reason: 'Blurred.' });
    expect(apeRow(o)).toMatchObject({ status: 'DUE', detail: 'Rejected, resubmit', reason: 'Blurred.' });
  });

  it('a positive result is under clinical review, and the person is not told to screen again', async () => {
    const o = await overview((db) => db.seed('compliance_records', cycle({ clinical_status: 'CRITICAL' })));
    expect(o.clearance.state).toBe('CLINICAL_REVIEW');
    expect(apeRow(o)).toMatchObject({ status: 'DUE', detail: 'Under clinical review' });
  });

  it('a case left open from last year is not reported as up to date', async () => {
    const o = await overview((db) => {
      db.seed('compliance_records', cycle({ status: 'COMPLIANT' }));
      db.seed('compliance_records', cycle({ id: 'rec-2026', cycle_year: 2026, clinical_status: 'CRITICAL', due_date: '2026-01-31' }));
    });
    expect(o.clearance.state).toBe('CLINICAL_REVIEW');
    expect(apeRow(o)).toMatchObject({ status: 'DUE', detail: 'Under clinical review' });
    expect(o.screeningProgress.verifiedCount).toBe(0);
    expect(o.pendingActions).not.toContain('No pending actions');
  });

  it("a colleague's open case and uploads change nothing", async () => {
    const o = await overview((db) => {
      db.seed('compliance_records', cycle());
      db.seed('compliance_records', cycle({ id: 'ben-2026', employee_id: 'emp-2', cycle_year: 2026, clinical_status: 'CRITICAL' }));
      db.seed('documents', xray({ employee_id: 'emp-2', compliance_record_id: null, review_status: 'PENDING' }));
    });
    expect(o.clearance.state).toBe('DUE_SOON');
  });

  it("a Hep B upload is not mistaken for the X-ray", async () => {
    const o = await overview((db) => {
      db.seed('compliance_records', cycle());
      db.seed('documents', xray({ doc_type: 'HEPB_TITER', compliance_record_id: null, review_status: 'PENDING' }));
    });
    expect(o.clearance.state).toBe('DUE_SOON');
  });

  it('an overdue X-ray row says "Overdue", not a due date that has passed', async () => {
    const o = await overview((db) => db.seed('compliance_records', cycle({ status: 'OVERDUE', due_date: '2027-01-02' })));
    expect(apeRow(o)).toMatchObject({ status: 'DUE', detail: 'Overdue' });
  });

  it('only says there is nothing pending when all three requirements are done', async () => {
    const cleared = (db: InMemoryDatabase) => db.seed('compliance_records', cycle({ status: 'COMPLIANT' }));
    expect((await overview(cleared)).pendingActions).toBe('Pending: Hep B Titers, Immunization');

    const everything = await overview((db) => {
      cleared(db);
      db.seed('documents', xray({ doc_type: 'HEPB_TITER', compliance_record_id: null, review_status: 'APPROVED', titer_result: 'REACTIVE' }));
      db.seed('immunizations', { employee_id: 'emp-1', vaccine_type: 'Influenza', dose: 1, administered_date: '2026-12-01', next_due_date: '2027-12-01', quarter: 'Q4' });
    });
    expect(everything.pendingActions).toBe('No pending actions — clearance is up to date.');
  });

  it('a Hep B follow-up is still something pending', async () => {
    const o = await overview((db) => {
      db.seed('compliance_records', cycle({ status: 'COMPLIANT' }));
      db.seed('documents', xray({ doc_type: 'HEPB_TITER', compliance_record_id: null, review_status: 'APPROVED', titer_result: 'NON_REACTIVE' }));
      db.seed('immunizations', { employee_id: 'emp-1', vaccine_type: 'Influenza', dose: 1, administered_date: '2026-12-01', next_due_date: '2027-12-01', quarter: 'Q4' });
    });
    expect(o.pendingActions).toBe('Pending: Hep B Titers');
  });

  it('fails the page rather than guessing when the X-ray uploads cannot be read', async () => {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'dept-1', name: 'Nursing', code: 'NUR' });
    db.seed('employees', { id: 'emp-1', employee_id: 'VMMC-1', full_name: 'Ana Cruz', department_id: 'dept-1', employment_status: 'ACTIVE', role: 'STAFF' });
    db.seed('compliance_records', cycle());
    const client = db.client;
    const failing = {
      ...client,
      from: (table: string) => {
        const builder = client.from(table);
        if (table !== 'documents') return builder;
        const broken: Record<string, unknown> = {};
        const chain: unknown = new Proxy(broken, {
          get: (_t, key) =>
            key === 'then'
              ? (resolve: (value: unknown) => void) => resolve({ data: null, error: { code: '57014', message: 'timeout' } })
              : () => chain,
        });
        return chain;
      },
    };
    const supabase = { getClient: () => failing } as unknown as SupabaseService;
    await expect(new DashboardService(supabase, new SlaSettingsService(supabase)).getOverview(staff)).rejects.toBeTruthy();
  });
});
