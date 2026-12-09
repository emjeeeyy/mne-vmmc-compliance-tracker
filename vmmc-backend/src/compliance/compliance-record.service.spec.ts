import { Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { ChainResult, createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { ComplianceRecordService } from './compliance-record.service';

/** A day in 2026 on which nobody here has next year's window open. */
const DAY = '2026-06-10';

function build(chain: ChainResult[]) {
  const { client, calls } = createSupabaseClientMock(chain);
  const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
  return { service: new ComplianceRecordService(supabaseService), client, calls };
}

const spyOn = (client: { from: unknown }, callIndex: number, method: string) =>
  ((client.from as jest.Mock).mock.results[callIndex].value as Record<string, jest.Mock>)[method];

describe('ComplianceRecordService.ensureCurrentCycleRecords - administrators are not screened', () => {
  // Administrators are HR: they review and sign everyone's exam and need none themselves (common/screened.ts), so no yearly
  // compliance record is created for them.
  it('asks for active employees who are not administrators, and upserts one record each for them', async () => {
    const { service, client, calls } = build([
      { data: { id: 'sla-1', first_reminder_days_before_birthday: 14 }, error: null }, // the APE SLA row
      { data: [{ id: 'staff-1', birth_date: '1990-06-15' }], error: null }, // the employees to create records for
      { data: null, error: null }, // the upsert
    ]);

    await service.ensureCurrentCycleRecords(DAY);

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records']);
    expect(spyOn(client, 1, 'eq')).toHaveBeenCalledWith('employment_status', 'ACTIVE');
    expect(spyOn(client, 1, 'neq')).toHaveBeenCalledWith('role', 'ADMIN');
    const rows = spyOn(client, 2, 'upsert').mock.calls[0][0] as { employee_id: string }[];
    expect(rows.map((r) => r.employee_id)).toEqual(['staff-1']);
  });
});

describe('ComplianceRecordService.getTracker - administrators are not listed', () => {
  it('leaves administrators out of the tracker', async () => {
    const { service, client } = build([
      { data: { id: 'sla-1', first_reminder_days_before_birthday: 14 }, error: null },
      { data: [], error: null }, // no employees, so nothing is created
      { data: [], error: null }, // the tracker rows
      { data: [], error: null }, // cases left open from earlier years
    ]);

    await service.getTracker({ id: 'admin-1', role: 'ADMIN', departmentId: 'd1' } as never);

    // The tracker query is the third `.from()` call here (record provisioning used the first two).
    expect(spyOn(client, 2, 'neq')).toHaveBeenCalledWith('role', 'ADMIN');
  });
});

describe('ComplianceRecordService.getDossier - an administrator has no exam record to show', () => {
  // Exam records made for administrators before the rule are still stored; they are history, not a schedule.
  it('answers "not found" for an administrator, their own page included', async () => {
    const db = new InMemoryDatabase();
    db.seed('employees', { id: 'emp-admin', employee_id: 'VMMC-25-0022', full_name: 'Admin', role: 'ADMIN', department_id: null, employment_status: 'ACTIVE' });
    db.seed('compliance_records', { id: 'rec-1', employee_id: 'emp-admin', cycle_year: new Date().getFullYear(), status: 'PENDING', clinical_status: 'NORMAL', due_date: '2099-01-01' });
    const service = new ComplianceRecordService({ getClient: () => db.client } as unknown as SupabaseService);

    await expect(service.getDossier({ id: 'emp-admin', role: 'ADMIN', departmentId: null } as never, 'emp-admin')).rejects.toThrow('Employee not found.');
  });
});

const SLA = { data: { id: 'sla-1', first_reminder_days_before_birthday: 14 }, error: null };
const ONE_STAFF = { data: [{ id: 'staff-1', birth_date: '1990-06-15' }], error: null };
const OK = { data: null, error: null };

describe('ComplianceRecordService.ensureCurrentCycleRecords - the once-per-process cache', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('is skipped on a later call once the records were really created', async () => {
    const { service, calls } = build([SLA, ONE_STAFF, OK]);

    await service.ensureCurrentCycleRecords(DAY);
    await service.ensureCurrentCycleRecords(DAY);

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records']); // the second call touched nothing
  });

  // The nightly scan passes force, because the cache is what hid a new hire: a person added after the first check had no
  // record until the server restarted.
  it('is bypassed by force, so the nightly scan picks up people added since', async () => {
    const { service, calls } = build([SLA, ONE_STAFF, OK, SLA, ONE_STAFF, OK]);

    await service.ensureCurrentCycleRecords(DAY);
    await service.ensureCurrentCycleRecords(DAY, { force: true });

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records', 'sla_definitions', 'employees', 'compliance_records']);
  });

  // Real bug found in the 3 Dec 2026 review: the write's error was never read, and the year was marked done anyway, so one
  // dropped connection meant no records for anyone until the server was restarted.
  it('does not remember a failed write as done, so the next call tries again', async () => {
    const { service, calls } = build([SLA, ONE_STAFF, { data: null, error: { message: 'fetch failed' } }, SLA, ONE_STAFF, OK]);

    await service.ensureCurrentCycleRecords(DAY);
    await service.ensureCurrentCycleRecords(DAY);

    expect(calls).toHaveLength(6);
  });

  // A staff list import forces this after adding people. If that write fails on a day already checked, they would
  // otherwise stay out of the registry until tomorrow.
  it('forgets that today was done when a forced check fails', async () => {
    const { service, calls } = build([SLA, ONE_STAFF, OK, SLA, ONE_STAFF, { data: null, error: { message: 'fetch failed' } }, SLA, ONE_STAFF, OK]);

    await service.ensureCurrentCycleRecords(DAY);
    await service.ensureCurrentCycleRecords(DAY, { force: true });
    await service.ensureCurrentCycleRecords(DAY);

    expect(calls).toHaveLength(9);
  });

  it('checks again the next day, because a window can open overnight', async () => {
    const { service, calls } = build([SLA, ONE_STAFF, OK, SLA, ONE_STAFF, OK]);

    await service.ensureCurrentCycleRecords(DAY);
    await service.ensureCurrentCycleRecords('2026-06-11');

    expect(calls).toHaveLength(6);
  });

  it('creates next year\'s record too once its window has opened, and not a day earlier', async () => {
    const earlyJanuary = { data: [{ id: 'staff-1', birth_date: '1990-01-05' }], error: null };
    const before = build([SLA, earlyJanuary, OK]);
    await before.service.ensureCurrentCycleRecords('2026-12-21');
    const onTheDay = build([SLA, earlyJanuary, OK]);
    await onTheDay.service.ensureCurrentCycleRecords('2026-12-22');

    const written = (client: { from: unknown }) => (spyOn(client, 2, 'upsert').mock.calls[0][0] as { cycle_year: number }[]).map((r) => r.cycle_year);
    expect(written(before.client)).toEqual([2026]);
    expect(written(onTheDay.client)).toEqual([2026, 2027]);
  });
});

describe('ComplianceRecordService.refreshCycleDates - an approved birth-date change moves the exam dates', () => {
  // Found in the 5 Dec 2026 paper check: birthday, window and deadline were written once, when the record was created, so an
  // approved birth-date change updated only the employee row and the deadline stayed on the old birth month.
  const TODAY = new Date('2026-12-05T04:00:00Z');
  // The record as created from the OLD birth date, 15 March: window 1 March, deadline 31 March.
  const oldRecord = (over: Record<string, unknown> = {}) => ({
    data: [{ id: 'rec-1', cycle_year: 2026, status: 'PENDING', birthday_date: '2026-03-15', window_open_date: '2026-03-01', due_date: '2026-03-31', ...over }],
    error: null,
  });
  const person = (birthDate: string) => ({ data: { id: 'staff-1', birth_date: birthDate }, error: null });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('rewrites the three dates from the new birth date, on the exam the person is on', async () => {
    const { service, client, calls } = build([person('1990-12-20'), oldRecord(), SLA, OK]);

    await expect(service.refreshCycleDates('staff-1', TODAY)).resolves.toBe(true);

    expect(calls).toEqual(['employees', 'compliance_records', 'sla_definitions', 'compliance_records']);
    expect(spyOn(client, 1, 'eq')).toHaveBeenCalledWith('employee_id', 'staff-1');
    expect(spyOn(client, 1, 'in')).toHaveBeenCalledWith('cycle_year', [2025, 2026, 2027, 2028]);
    expect(spyOn(client, 3, 'update')).toHaveBeenCalledWith(
      expect.objectContaining({ birthday_date: '2026-12-20', window_open_date: '2026-12-06', due_date: '2026-12-31' }),
    );
    expect(spyOn(client, 3, 'eq')).toHaveBeenCalledWith('id', 'rec-1');
  });

  it('a person who was OVERDUE against the old month is no longer overdue when the new deadline is still ahead', async () => {
    const { service, client } = build([person('1990-12-20'), oldRecord({ status: 'OVERDUE' }), SLA, OK]);

    await service.refreshCycleDates('staff-1', TODAY);

    // Today is 5 December: the new window opens on the 6th, so nothing is expected yet.
    expect(spyOn(client, 3, 'update')).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING' }));
  });

  it('moves a person who is now inside the new window to NON_COMPLIANT, and one past the new deadline to OVERDUE', async () => {
    const inWindow = build([person('1990-12-10'), oldRecord(), SLA, OK]);
    await inWindow.service.refreshCycleDates('staff-1', TODAY);
    expect(spyOn(inWindow.client, 3, 'update')).toHaveBeenCalledWith(expect.objectContaining({ status: 'NON_COMPLIANT' }));

    const past = build([person('1990-11-10'), oldRecord(), SLA, OK]);
    await past.service.refreshCycleDates('staff-1', TODAY);
    expect(spyOn(past.client, 3, 'update')).toHaveBeenCalledWith(expect.objectContaining({ due_date: '2026-11-30', status: 'OVERDUE' }));
  });

  it('judges the new deadline by the date in Manila, not by the UTC date on the server', async () => {
    const { service, client } = build([person('1990-11-10'), oldRecord(), SLA, OK]);

    // 00:30 on 1 December in Manila is still 30 November in UTC: the 30 November deadline has passed.
    await service.refreshCycleDates('staff-1', new Date('2026-11-30T16:30:00Z'));

    expect(spyOn(client, 3, 'update')).toHaveBeenCalledWith(expect.objectContaining({ due_date: '2026-11-30', status: 'OVERDUE' }));
  });

  it('leaves a record that is already cleared alone: this year\'s clearance stands', async () => {
    const { service, calls } = build([person('1990-12-20'), oldRecord({ status: 'COMPLIANT' })]);

    await expect(service.refreshCycleDates('staff-1', TODAY)).resolves.toBe(false);

    expect(calls).toEqual(['employees', 'compliance_records']); // no SLA lookup, no update
  });

  it('does nothing for a person who has no record yet (theirs will be created from the new date)', async () => {
    const { service, calls } = build([person('1990-12-20'), { data: [], error: null }]);

    await expect(service.refreshCycleDates('staff-1', TODAY)).resolves.toBe(false);

    expect(calls).toEqual(['employees', 'compliance_records']);
  });

  it('writes nothing when the dates and the status are already right', async () => {
    const same = oldRecord({ status: 'PENDING', birthday_date: '2026-12-20', window_open_date: '2026-12-06', due_date: '2026-12-31' });
    const { service, calls } = build([person('1990-12-20'), same, SLA]);

    await expect(service.refreshCycleDates('staff-1', TODAY)).resolves.toBe(false);

    expect(calls).toEqual(['employees', 'compliance_records', 'sla_definitions']); // no update
  });

  it('throws when the database fails, so the approval can say so and be retried', async () => {
    const { service } = build([person('1990-12-20'), oldRecord(), SLA, { data: null, error: { message: 'db down' } }]);

    await expect(service.refreshCycleDates('staff-1', TODAY)).rejects.toThrow('db down');
  });
});

describe('ComplianceRecordService.getCurrentCycleRecordId - a new hire gets a record on demand', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const NO_EMPLOYEES = { data: [], error: null }; // makes the bulk step return early, so the one-person path is what is tested
  const NO_RECORDS = { data: [], error: null };
  const found = (id: string) => ({ data: [{ id, cycle_year: 2026, status: 'PENDING', window_open_date: '2026-06-01' }], error: null });

  it('returns the existing record and creates nothing', async () => {
    const { service, calls } = build([SLA, NO_EMPLOYEES, found('rec-1')]);

    await expect(service.getCurrentCycleRecordId('staff-1', DAY)).resolves.toBe('rec-1');

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records']);
  });

  // Found in the 3 Dec 2026 review: records were created once per process, so a person added later had none, their upload
  // linked to nothing and an approval changed nothing, silently.
  it('creates the missing record for just that person, then returns it', async () => {
    const { service, client, calls } = build([
      SLA,
      NO_EMPLOYEES,
      NO_RECORDS, // no record yet
      { data: { id: 'staff-1', birth_date: '1990-06-15' }, error: null }, // the person
      SLA,
      OK, // the upsert
      found('rec-9'), // read back
    ]);

    await expect(service.getCurrentCycleRecordId('staff-1', DAY)).resolves.toBe('rec-9');

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records', 'employees', 'sla_definitions', 'compliance_records', 'compliance_records']);
    expect(spyOn(client, 3, 'eq')).toHaveBeenCalledWith('employment_status', 'ACTIVE');
    expect(spyOn(client, 3, 'neq')).toHaveBeenCalledWith('role', 'ADMIN');
    const rows = spyOn(client, 5, 'upsert').mock.calls[0][0] as { employee_id: string; cycle_year: number; due_date: string }[];
    expect(rows).toMatchObject([{ employee_id: 'staff-1', cycle_year: 2026, due_date: '2026-06-30' }]);
  });

  it('creates nothing for an administrator or an inactive person (they are not screened), and returns null', async () => {
    const { service, calls } = build([SLA, NO_EMPLOYEES, NO_RECORDS, { data: null, error: null }]);

    await expect(service.getCurrentCycleRecordId('admin-1', DAY)).resolves.toBeNull();

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records', 'employees']); // no upsert
  });

  it('returns null, rather than throwing, when the on-demand write fails', async () => {
    const { service } = build([SLA, NO_EMPLOYEES, NO_RECORDS, { data: { id: 'staff-1', birth_date: '1990-06-15' }, error: null }, SLA, { data: null, error: { message: 'db down' } }]);

    await expect(service.getCurrentCycleRecordId('staff-1', DAY)).resolves.toBeNull();
  });
});

describe('ComplianceRecordService.redoExamRecords - a staff list corrected the dates of someone who never signed in', () => {
  const NOW = new Date('2026-12-09T02:00:00.000Z');

  function withRecords(records: { id: string; year: number; status?: string }[]) {
    const db = new InMemoryDatabase();
    db.seed('sla_definitions', { id: 'sla-1', name: 'APE', tracking_type: 'APE' });
    db.seed('employees', { id: 'staff-1', birth_date: '1990-03-15', date_hired: '2024-06-01' });
    for (const { id, year, status } of records) {
      db.seed('compliance_records', {
        id, employee_id: 'staff-1', sla_definition_id: 'sla-1', cycle_year: year, status: status ?? 'OVERDUE',
        birthday_date: `${year}-03-15`, window_open_date: `${year}-03-01`, due_date: `${year}-03-31`,
      });
    }
    const service = new ComplianceRecordService({ getClient: () => db.client } as unknown as SupabaseService);
    const left = () => db.all('compliance_records').map((r) => r.id).sort();
    return { db, service, left };
  }

  it('removes the records of this year and later that nothing refers to, and no person', async () => {
    const { db, service, left } = withRecords([{ id: 'r26', year: 2026 }, { id: 'r27', year: 2027, status: 'PENDING' }]);
    await expect(service.redoExamRecords(['staff-1'], NOW)).resolves.toBe(0);
    expect(left()).toEqual([]);
    expect(db.all('employees')).toHaveLength(1);
  });

  it('never removes an earlier year or a cleared exam', async () => {
    const { service, left } = withRecords([{ id: 'r25', year: 2025 }, { id: 'r26', year: 2026, status: 'COMPLIANT' }]);
    await service.redoExamRecords(['staff-1'], NOW);
    expect(left()).toEqual(['r25', 'r26']);
  });

  it('keeps a record a file was sent for', async () => {
    const { db, service, left } = withRecords([{ id: 'r26', year: 2026 }]);
    db.seed('documents', { employee_id: 'staff-1', compliance_record_id: 'r26' });
    await service.redoExamRecords(['staff-1'], NOW);
    expect(left()).toEqual(['r26']);
  });

  it('does nothing for an empty list or a person with no record', async () => {
    const { service, left } = withRecords([]);
    await expect(service.redoExamRecords([], NOW)).resolves.toBe(0);
    await expect(service.redoExamRecords(['staff-1'], NOW)).resolves.toBe(0);
    expect(left()).toEqual([]);
  });

  it('works through a list longer than one request', async () => {
    const { db, service, left } = withRecords([{ id: 'r26', year: 2026 }]);
    const many = Array.from({ length: 120 }, (_, i) => `p${i}`);
    for (const id of many) {
      db.seed('employees', { id, birth_date: '1990-03-15' });
      db.seed('compliance_records', { id: `r-${id}`, employee_id: id, sla_definition_id: 'sla-1', cycle_year: 2026 });
    }
    await service.redoExamRecords(['staff-1', ...many], NOW);
    expect(left()).toEqual([]);
  });

  it('fails loudly when the database cannot be read, so the import can say so', async () => {
    const { service } = build([{ data: null, error: { message: 'down' } }]);
    await expect(service.redoExamRecords(['staff-1'], NOW)).rejects.toThrow('down');
  });
});

describe('ComplianceRecordService.getTracker - each person carries the bucket the administrator registry uses', () => {
  // The unit head's section registry shows one word per person (Cleared, Due Soon, Overdue). It is worked out here, once, by the
  // same rule as the administrator's registry (common/clearance-bucket.ts), so the two screens cannot disagree.
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-06-10T04:00:00Z'), doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });
  afterEach(() => jest.useRealTimers());

  const person = (id: string, record: Record<string, unknown>) => ({
    id,
    employee_id: `VMMC-25-000${id}`,
    full_name: `Person ${id}`,
    job_title: 'Nurse',
    email: `p${id}@vmmc.test`,
    phone: null,
    department_id: 'd1',
    departments: { id: 'd1', name: 'Oncology', code: 'ONC' },
    compliance_records: [
      { cycle_year: 2026, status: 'PENDING', clinical_status: 'PENDING', due_date: '2026-06-30', window_open_date: '2026-05-20', birthday_date: '2026-06-15', approved_document_id: null, ...record },
    ],
  });
  const HEAD = { id: 'head-1', role: 'UNIT_HEAD', departmentId: 'd1' } as never;

  it('says Up to Date for a cleared person, Due Soon for an exam still open or still ahead, and Overdue for a missed deadline or a Critical case', async () => {
    const rows = [
      person('1', { status: 'COMPLIANT', clinical_status: 'COMPLIANT' }),
      person('2', { status: 'NON_COMPLIANT' }),
      person('3', { status: 'PENDING', due_date: '2026-09-30', window_open_date: '2026-09-16' }),
      person('4', { status: 'OVERDUE', due_date: '2026-05-31' }),
      person('5', { status: 'NON_COMPLIANT', due_date: '2026-06-01' }),
      person('6', { status: 'COMPLIANT', clinical_status: 'CRITICAL' }),
    ];
    const { service } = build([SLA, { data: [], error: null }, { data: rows, error: null }, { data: [], error: null }]);

    const tracker = await service.getTracker(HEAD);

    expect(tracker.map((entry) => entry.bucket)).toEqual(['UP_TO_DATE', 'DUE_SOON', 'DUE_SOON', 'OVERDUE', 'OVERDUE', 'OVERDUE']);
  });

  it('a case still open from an earlier year makes a cleared person Overdue, as it makes them Critical', async () => {
    const rows = [person('7', { status: 'COMPLIANT', clinical_status: 'COMPLIANT' })];
    const { service } = build([SLA, { data: [], error: null }, { data: rows, error: null }, { data: [{ employee_id: '7', cycle_year: 2025 }], error: null }]);

    const [entry] = await service.getTracker(HEAD);

    expect(entry).toMatchObject({ clinicalStatus: 'CRITICAL', bucket: 'OVERDUE' });
  });
});
