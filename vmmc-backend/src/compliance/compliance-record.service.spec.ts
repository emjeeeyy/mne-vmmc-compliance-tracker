import { Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { ChainResult, createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { ComplianceRecordService } from './compliance-record.service';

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

    await service.ensureCurrentCycleRecords(2026);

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

    await service.ensureCurrentCycleRecords(2026);
    await service.ensureCurrentCycleRecords(2026);

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records']); // the second call touched nothing
  });

  // The nightly scan passes force, because the cache is what hid a new hire: a person added after the first check had no
  // record until the server restarted.
  it('is bypassed by force, so the nightly scan picks up people added since', async () => {
    const { service, calls } = build([SLA, ONE_STAFF, OK, SLA, ONE_STAFF, OK]);

    await service.ensureCurrentCycleRecords(2026);
    await service.ensureCurrentCycleRecords(2026, { force: true });

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records', 'sla_definitions', 'employees', 'compliance_records']);
  });

  // Real bug found in the 3 Dec 2026 review: the write's error was never read, and the year was marked done anyway, so one
  // dropped connection meant no records for anyone until the server was restarted.
  it('does not remember a failed write as done, so the next call tries again', async () => {
    const { service, calls } = build([SLA, ONE_STAFF, { data: null, error: { message: 'fetch failed' } }, SLA, ONE_STAFF, OK]);

    await service.ensureCurrentCycleRecords(2026);
    await service.ensureCurrentCycleRecords(2026);

    expect(calls).toHaveLength(6);
  });
});

describe('ComplianceRecordService.refreshCycleDates - an approved birth-date change moves the exam dates', () => {
  // Found in the 5 Dec 2026 paper check: birthday, window and deadline were written once, when the record was created, so an
  // approved birth-date change updated only the employee row and the deadline stayed on the old birth month.
  const TODAY = new Date('2026-12-05T04:00:00Z');
  // The record as created from the OLD birth date, 15 March: window 1 March, deadline 31 March.
  const oldRecord = (over: Record<string, unknown> = {}) => ({
    data: { id: 'rec-1', status: 'PENDING', birthday_date: '2026-03-15', window_open_date: '2026-03-01', due_date: '2026-03-31', ...over },
    error: null,
  });
  const person = (birthDate: string) => ({ data: { id: 'staff-1', birth_date: birthDate }, error: null });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('rewrites the three dates from the new birth date, for this year only', async () => {
    const { service, client, calls } = build([person('1990-12-20'), oldRecord(), SLA, OK]);

    await expect(service.refreshCycleDates('staff-1', 2026, TODAY)).resolves.toBe(true);

    expect(calls).toEqual(['employees', 'compliance_records', 'sla_definitions', 'compliance_records']);
    expect(spyOn(client, 1, 'eq')).toHaveBeenCalledWith('cycle_year', 2026);
    expect(spyOn(client, 3, 'update')).toHaveBeenCalledWith(
      expect.objectContaining({ birthday_date: '2026-12-20', window_open_date: '2026-12-06', due_date: '2026-12-31' }),
    );
    expect(spyOn(client, 3, 'eq')).toHaveBeenCalledWith('id', 'rec-1');
  });

  it('a person who was OVERDUE against the old month is no longer overdue when the new deadline is still ahead', async () => {
    const { service, client } = build([person('1990-12-20'), oldRecord({ status: 'OVERDUE' }), SLA, OK]);

    await service.refreshCycleDates('staff-1', 2026, TODAY);

    // Today is 5 December: the new window opens on the 6th, so nothing is expected yet.
    expect(spyOn(client, 3, 'update')).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING' }));
  });

  it('moves a person who is now inside the new window to NON_COMPLIANT, and one past the new deadline to OVERDUE', async () => {
    const inWindow = build([person('1990-12-10'), oldRecord(), SLA, OK]);
    await inWindow.service.refreshCycleDates('staff-1', 2026, TODAY);
    expect(spyOn(inWindow.client, 3, 'update')).toHaveBeenCalledWith(expect.objectContaining({ status: 'NON_COMPLIANT' }));

    const past = build([person('1990-11-10'), oldRecord(), SLA, OK]);
    await past.service.refreshCycleDates('staff-1', 2026, TODAY);
    expect(spyOn(past.client, 3, 'update')).toHaveBeenCalledWith(expect.objectContaining({ due_date: '2026-11-30', status: 'OVERDUE' }));
  });

  it('judges the new deadline by the date in Manila, not by the UTC date on the server', async () => {
    const { service, client } = build([person('1990-11-10'), oldRecord(), SLA, OK]);

    // 00:30 on 1 December in Manila is still 30 November in UTC: the 30 November deadline has passed.
    await service.refreshCycleDates('staff-1', 2026, new Date('2026-11-30T16:30:00Z'));

    expect(spyOn(client, 3, 'update')).toHaveBeenCalledWith(expect.objectContaining({ due_date: '2026-11-30', status: 'OVERDUE' }));
  });

  it('leaves a record that is already cleared alone: this year\'s clearance stands', async () => {
    const { service, calls } = build([person('1990-12-20'), oldRecord({ status: 'COMPLIANT' })]);

    await expect(service.refreshCycleDates('staff-1', 2026, TODAY)).resolves.toBe(false);

    expect(calls).toEqual(['employees', 'compliance_records']); // no SLA lookup, no update
  });

  it('does nothing for a person who has no record this year (theirs will be created from the new date)', async () => {
    const { service, calls } = build([person('1990-12-20'), { data: null, error: null }]);

    await expect(service.refreshCycleDates('staff-1', 2026, TODAY)).resolves.toBe(false);

    expect(calls).toEqual(['employees', 'compliance_records']);
  });

  it('writes nothing when the dates and the status are already right', async () => {
    const same = oldRecord({ status: 'PENDING', birthday_date: '2026-12-20', window_open_date: '2026-12-06', due_date: '2026-12-31' });
    const { service, calls } = build([person('1990-12-20'), same, SLA]);

    await expect(service.refreshCycleDates('staff-1', 2026, TODAY)).resolves.toBe(false);

    expect(calls).toEqual(['employees', 'compliance_records', 'sla_definitions']); // no update
  });

  it('throws when the database fails, so the approval can say so and be retried', async () => {
    const { service } = build([person('1990-12-20'), oldRecord(), SLA, { data: null, error: { message: 'db down' } }]);

    await expect(service.refreshCycleDates('staff-1', 2026, TODAY)).rejects.toThrow('db down');
  });
});

describe('ComplianceRecordService.getCurrentCycleRecordId - a new hire gets a record on demand', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const NO_EMPLOYEES = { data: [], error: null }; // makes the bulk step return early, so the one-person path is what is tested

  it('returns the existing record and creates nothing', async () => {
    const { service, calls } = build([SLA, NO_EMPLOYEES, { data: { id: 'rec-1' }, error: null }]);

    await expect(service.getCurrentCycleRecordId('staff-1', 2026)).resolves.toBe('rec-1');

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records']);
  });

  // Found in the 3 Dec 2026 review: records were created once per process, so a person added later had none, their upload
  // linked to nothing and an approval changed nothing, silently.
  it('creates the missing record for just that person, then returns it', async () => {
    const { service, client, calls } = build([
      SLA,
      NO_EMPLOYEES,
      { data: null, error: null }, // no record yet
      { data: { id: 'staff-1', birth_date: '1990-06-15' }, error: null }, // the person
      SLA,
      OK, // the upsert
      { data: { id: 'rec-9' }, error: null }, // read back
    ]);

    await expect(service.getCurrentCycleRecordId('staff-1', 2026)).resolves.toBe('rec-9');

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records', 'employees', 'sla_definitions', 'compliance_records', 'compliance_records']);
    expect(spyOn(client, 3, 'eq')).toHaveBeenCalledWith('employment_status', 'ACTIVE');
    expect(spyOn(client, 3, 'neq')).toHaveBeenCalledWith('role', 'ADMIN');
    const row = spyOn(client, 5, 'upsert').mock.calls[0][0] as { employee_id: string; cycle_year: number; due_date: string };
    expect(row).toMatchObject({ employee_id: 'staff-1', cycle_year: 2026, due_date: '2026-06-30' });
  });

  it('creates nothing for an administrator or an inactive person (they are not screened), and returns null', async () => {
    const { service, calls } = build([SLA, NO_EMPLOYEES, { data: null, error: null }, { data: null, error: null }]);

    await expect(service.getCurrentCycleRecordId('admin-1', 2026)).resolves.toBeNull();

    expect(calls).toEqual(['sla_definitions', 'employees', 'compliance_records', 'employees']); // no upsert
  });

  it('returns null, rather than throwing, when the on-demand write fails', async () => {
    const { service } = build([SLA, NO_EMPLOYEES, { data: null, error: null }, { data: { id: 'staff-1', birth_date: '1990-06-15' }, error: null }, SLA, { data: null, error: { message: 'db down' } }]);

    await expect(service.getCurrentCycleRecordId('staff-1', 2026)).resolves.toBeNull();
  });
});
