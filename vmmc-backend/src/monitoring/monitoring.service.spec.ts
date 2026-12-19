import { manilaYear, todayInManila } from '../common/manila-date';
import { ConflictException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ChainResult, createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { ImmunizationsService } from '../tracking/immunizations.service';
import { PepLogsService } from '../tracking/pep-logs.service';
import { EventClassifierService } from './event-classifier.service';
import { MonitoringService } from './monitoring.service';

// This year's record, whatever year the tests are run in: the scan works on the exam each person is on today.
const YEAR = manilaYear();
const RECORD = { id: 'record-1', employee_id: 'staff-1', cycle_year: YEAR, birthday_date: `${YEAR}-06-15`, window_open_date: `${YEAR}-06-01`, due_date: `${YEAR}-06-30`, status: 'PENDING', clinical_status: 'PENDING' };

/** A row of the "left out of the exam scan" query: an administrator, or anyone who is not active. */
const admin = (id: string) => ({ id, role: 'ADMIN', employment_status: 'ACTIVE' });
const inactive = (id: string, role = 'STAFF') => ({ id, role, employment_status: 'INACTIVE' });

function build(chain: ChainResult[], overdue: { pep?: unknown[]; doses?: unknown[] } = {}, env: Record<string, string> = {}) {
  const { client, calls } = createSupabaseClientMock(chain);
  const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
  const ensureCurrentCycleRecords = jest.fn().mockResolvedValue(undefined);
  const complianceRecordService = { ensureCurrentCycleRecords } as unknown as ComplianceRecordService;
  const classify = jest.fn().mockResolvedValue([]);
  const classifyPepFollowUp = jest.fn().mockResolvedValue(true);
  const classifyImmunizationOverdue = jest.fn().mockResolvedValue(true);
  const eventClassifier = { classify, classifyPepFollowUp, classifyImmunizationOverdue } as unknown as EventClassifierService;
  const findOverdueFollowUps = jest.fn().mockResolvedValue(overdue.pep ?? []);
  const findOverdueDoses = jest.fn().mockResolvedValue(overdue.doses ?? []);
  const pepLogs = { findOverdueFollowUps } as unknown as PepLogsService;
  const immunizations = { findOverdueDoses } as unknown as ImmunizationsService;
  const log = jest.fn().mockResolvedValue(undefined);
  const audit = { log } as unknown as AuditService;
  const config = { get: jest.fn((key: string) => env[key]) } as unknown as ConfigService;
  const service = new MonitoringService(supabaseService, complianceRecordService, eventClassifier, pepLogs, immunizations, audit, config);
  return { service, client, calls, classify, classifyPepFollowUp, classifyImmunizationOverdue, ensureCurrentCycleRecords, findOverdueFollowUps, log };
}

/** The settings of the hosted server. */
const HOSTED = { NODE_ENV: 'production' };

/** The `.not` spy of the compliance_records query (the second `.from()` call). */
const recordQueryNot = (client: { from: unknown }) => ((client.from as jest.Mock).mock.results[1].value as { not: jest.Mock }).not;
/** The `.or` spy of the "left out" employees query (the first `.from()` call). */
const excludedQueryOr = (client: { from: unknown }) => ((client.from as jest.Mock).mock.results[0].value as { or: jest.Mock }).or;

describe('MonitoringService.runScan - administrators are not screened', () => {
  // Administrators are HR: they review everyone's exam and need none themselves (common/screened.ts). Their existing records
  // stay as history, but the scan must never classify them, or they would get reminders and open escalations.
  it('leaves administrators\' records out of the scan, so they get no reminders', async () => {
    const { service, client, calls, classify } = build([
      { data: [admin('admin-1'), admin('admin-2')], error: null }, // administrators and inactive people
      { data: [RECORD], error: null }, // the records to scan
    ]);

    const summary = await service.runScan();

    expect(calls).toEqual(['employees', 'compliance_records']);
    expect(recordQueryNot(client)).toHaveBeenCalledWith('employee_id', 'in', '(admin-1,admin-2)');
    expect(classify).toHaveBeenCalledTimes(1);
    expect(classify).toHaveBeenCalledWith(RECORD, expect.any(Date));
    expect(summary.recordsProcessed).toBe(1);
  });

  it('adds no exclusion when there are no administrators and nobody is inactive', async () => {
    const { service, client, classify } = build([
      { data: [], error: null },
      { data: [RECORD], error: null },
    ]);

    await service.runScan();

    expect(recordQueryNot(client)).not.toHaveBeenCalled();
    expect(classify).toHaveBeenCalledTimes(1);
  });

  it('fails loudly, scanning nobody, if the administrator list cannot be read (better than reminding administrators)', async () => {
    const { service, classify } = build([{ data: null, error: { message: 'db down' } }]);

    await expect(service.runScan()).rejects.toMatchObject({ message: 'db down' });

    expect(classify).not.toHaveBeenCalled();
  });

  it("raises nothing for an administrator's old exposure follow-up or vaccine dose, and still checks everyone else's", async () => {
    const adminLog = { id: 'pep-1', employee_id: 'admin-1' };
    const staffLog = { id: 'pep-2', employee_id: 'staff-1' };
    const adminDose = { id: 'dose-1', employee_id: 'admin-1' };
    const staffDose = { id: 'dose-2', employee_id: 'staff-1' };
    const { service, classifyPepFollowUp, classifyImmunizationOverdue } = build(
      [{ data: [admin('admin-1')], error: null }, { data: [], error: null }],
      { pep: [adminLog, staffLog], doses: [adminDose, staffDose] },
    );

    await service.runScan();

    expect(classifyPepFollowUp.mock.calls).toEqual([[staffLog]]);
    expect(classifyImmunizationOverdue.mock.calls).toEqual([[staffDose]]);
  });
});

describe('MonitoringService.runScan - people who are not active get nothing', () => {
  // Found in the 3 Dec 2026 review: the scan never looked at employment_status, so someone set to "Inactive" disappeared from
  // every report and kept receiving texts, emails and escalations.
  it('asks for administrators and anyone not exactly ACTIVE in one query', async () => {
    const { service, client } = build([{ data: [], error: null }, { data: [], error: null }]);

    await service.runScan();

    expect(excludedQueryOr(client)).toHaveBeenCalledWith('role.eq.ADMIN,employment_status.neq.ACTIVE');
  });

  it('does not scan an inactive person\'s record, so no reminder, breach or escalation is raised for them', async () => {
    const { service, client, classify } = build([
      { data: [admin('admin-1'), inactive('gone-1')], error: null },
      { data: [RECORD], error: null },
    ]);

    await service.runScan();

    expect(recordQueryNot(client)).toHaveBeenCalledWith('employee_id', 'in', '(admin-1,gone-1)');
    expect(classify).toHaveBeenCalledTimes(1);
  });

  it('drops an inactive person\'s overdue exposure follow-up and vaccine dose, but keeps everyone else\'s', async () => {
    const goneLog = { id: 'pep-1', employee_id: 'gone-1' };
    const keptLog = { id: 'pep-2', employee_id: 'staff-1' };
    const goneDose = { id: 'dose-1', employee_id: 'gone-1' };
    const keptDose = { id: 'dose-2', employee_id: 'staff-1' };
    const { service, classifyPepFollowUp, classifyImmunizationOverdue } = build(
      [{ data: [inactive('gone-1')], error: null }, { data: [], error: null }],
      { pep: [goneLog, keptLog], doses: [goneDose, keptDose] },
    );

    const summary = await service.runScan();

    expect(classifyPepFollowUp).toHaveBeenCalledTimes(1);
    expect(classifyPepFollowUp).toHaveBeenCalledWith(keptLog);
    expect(classifyImmunizationOverdue).toHaveBeenCalledTimes(1);
    expect(classifyImmunizationOverdue).toHaveBeenCalledWith(keptDose);
    expect(summary.eventsEmitted).toEqual({ PEP_FOLLOWUP_MISSED: 1, IMMUNIZATION_OVERDUE: 1 });
  });

  it('an inactive administrator is dropped from the exposure and dose checks too (inactive wins over the administrator exemption)', async () => {
    const log = { id: 'pep-1', employee_id: 'admin-9' };
    const { service, classifyPepFollowUp } = build([{ data: [inactive('admin-9', 'ADMIN')], error: null }, { data: [], error: null }], { pep: [log] });

    await service.runScan();

    expect(classifyPepFollowUp).not.toHaveBeenCalled();
  });
});

describe('MonitoringService.runScan - new hires', () => {
  // The records for the year used to be created once per server process, so a person added later had none until a restart,
  // and the nightly scan's own check was served from that same once-only cache.
  it('makes the nightly scan re-check for new people instead of trusting the once-per-process cache', async () => {
    const { service, ensureCurrentCycleRecords } = build([{ data: [], error: null }, { data: [], error: null }]);

    await service.runScan();

    expect(ensureCurrentCycleRecords).toHaveBeenCalledWith(todayInManila(), { force: true });
  });
});

/** The two reads every scan starts with: who is left out, and the records to check. */
const scanReads = (records: unknown[] = [RECORD]): ChainResult[] => [{ data: [], error: null }, { data: records, error: null }];
const records = (...ids: string[]) => ids.map((id) => ({ ...RECORD, id, employee_id: `staff-${id}` })); // one person each
const stored = (log: jest.Mock) => log.mock.calls[0][0].after;

describe('MonitoringService.runScan - one failure never stops the rest', () => {
  // The loop had no error handling: one record that threw ended it, and everyone after that person was skipped that night.
  let logged: jest.SpyInstance;
  beforeEach(() => (logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)));
  afterEach(() => jest.restoreAllMocks());

  it('checks everyone after a record that fails, and counts the failure', async () => {
    const { service, classify } = build(scanReads(records('r1', 'r2', 'r3')));
    classify.mockImplementation(async (record: { id: string }) => {
      if (record.id === 'r2') throw new Error('database blip');
      return ['BIRTHDAY_DUE'];
    });

    const summary = await service.runScan();

    expect(classify).toHaveBeenCalledTimes(3);
    expect(summary).toEqual({ recordsProcessed: 2, failed: 1, skipped: [], eventsEmitted: { BIRTHDAY_DUE: 2 } });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('r2'));
  });

  it('does the same for exposure follow-ups and vaccine doses', async () => {
    const { service, classifyPepFollowUp, classifyImmunizationOverdue } = build(scanReads([]), {
      pep: [{ id: 'p1', employee_id: 's' }, { id: 'p2', employee_id: 's' }],
      doses: [{ id: 'd1', employee_id: 's' }, { id: 'd2', employee_id: 's' }],
    });
    classifyPepFollowUp.mockRejectedValueOnce(new Error('blip'));
    classifyImmunizationOverdue.mockRejectedValueOnce(new Error('blip'));

    const summary = await service.runScan();

    expect(classifyPepFollowUp).toHaveBeenCalledTimes(2);
    expect(classifyImmunizationOverdue).toHaveBeenCalledTimes(2);
    expect(summary.failed).toBe(2);
    expect(summary.eventsEmitted).toEqual({ PEP_FOLLOWUP_MISSED: 1, IMMUNIZATION_OVERDUE: 1 });
  });

  it('still checks the vaccine doses when the exposure list cannot be read, and says which part was missed', async () => {
    const { service, findOverdueFollowUps, classifyImmunizationOverdue } = build(scanReads(), { doses: [{ id: 'd1', employee_id: 's' }] });
    findOverdueFollowUps.mockRejectedValueOnce(new Error('pep_logs unreadable'));

    const summary = await service.runScan();

    expect(classifyImmunizationOverdue).toHaveBeenCalledTimes(1);
    expect(summary.skipped).toEqual(['exposure follow-ups']);
  });
});

describe('MonitoringService.runScan - each run is written down', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('records how it was started and what happened, in the audit log, with no person\'s details', async () => {
    const { service, classify, log } = build(scanReads());
    classify.mockResolvedValue(['FIRST_REMINDER']);

    await service.runScan();

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({
      actorId: null,
      action: 'COMPLIANCE_SCAN',
      entityType: 'monitoring',
      after: { trigger: 'manual', completed: true, recordsProcessed: 1, failed: 0, skipped: [], newEvents: 1 },
    });
  });

  it('marks the daily run as "nightly", the name it is stored under', async () => {
    const { service, log } = build(scanReads(), {}, HOSTED);
    await service.scheduledScan();
    expect(stored(log)).toMatchObject({ trigger: 'nightly', completed: true });
  });

  it('records a scan that could not even start as not finished, and still reports the error', async () => {
    const { service, log } = build([{ data: null, error: { message: 'db down' } }]);
    await expect(service.runScan()).rejects.toMatchObject({ message: 'db down' });
    expect(stored(log)).toMatchObject({ completed: false, recordsProcessed: 0 });
  });

  it('the daily run never crashes the server when the scan cannot start', async () => {
    const { service } = build([{ data: null, error: { message: 'db down' } }], {}, HOSTED);
    await expect(service.scheduledScan()).resolves.toBeUndefined();
  });

  it('runs one scan at a time: asking again while it runs gets the same run', async () => {
    const { service, classify, log } = build([...scanReads(), ...scanReads()]);

    const [first, second] = await Promise.all([service.runScan('nightly'), service.runScan('manual')]);

    expect(second).toBe(first);
    expect(classify).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    await service.runScan(); // once it has finished, the next request scans again
    expect(classify).toHaveBeenCalledTimes(2);
  });
});

describe('MonitoringService.lastScan', () => {
  it('is empty before any scan has been recorded', async () => {
    const { service } = build([{ data: null, error: null }]);
    expect(await service.lastScan()).toBeNull();
  });

  it('gives the latest run with the time it was recorded', async () => {
    const after = { trigger: 'nightly', completed: true, recordsProcessed: 23, failed: 1, skipped: [], newEvents: 4 };
    const { service, calls } = build([{ data: { timestamp: '2026-12-07T16:00:09Z', after }, error: null }]);
    expect(await service.lastScan()).toEqual({ finishedAt: '2026-12-07T16:00:09Z', trigger: 'nightly', completed: true, recordsProcessed: 23, failed: 1, skipped: [] });
    expect(calls).toEqual(['audit_logs']);
  });

  it('says so when the log cannot be read, rather than showing "never"', async () => {
    const { service } = build([{ data: null, error: { message: 'unreadable' } }]);
    await expect(service.lastScan()).rejects.toMatchObject({ message: 'unreadable' });
  });
});

describe('MonitoringService - catching up after a restart', () => {
  const finishedAt = (timestamp: string): ChainResult => ({ data: { timestamp, after: { trigger: 'nightly', completed: true, recordsProcessed: 1, failed: 0, skipped: [] } }, error: null });
  const NOW = new Date('2026-12-08T10:00:00+08:00');
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('is off unless switched on, so starting a developer copy on the same database sends nothing', () => {
    for (const env of [{}, { SCAN_CATCH_UP: 'false' }]) {
      const { service, calls } = build([], {}, env as Record<string, string>);
      service.onApplicationBootstrap();
      expect(calls).toEqual([]);
    }
  });

  // Row 69: a form on the host can add a space or a line break when a value is pasted, and the switch then stayed off with no word.
  // It is read as loosely as SCAN_PAUSED: surrounding white space and capital letters do not matter, anything but "true" is off.
  it.each([[' true'], ['true\n'], [' True \r\n'], ['TRUE']])('is switched on by %j too', (value) => {
    jest.useFakeTimers({ now: NOW });
    const { service, calls } = build([finishedAt(NOW.toISOString())], {}, { SCAN_CATCH_UP: value });
    service.onApplicationBootstrap();
    expect(calls).toEqual(['audit_logs']);
    jest.useRealTimers();
  });

  it.each([[''], [' '], ['false'], ['0'], ['1'], ['yes'], ['truee'], ['tr ue']])('is not switched on by %j', (value) => {
    const { service, calls } = build([], {}, { SCAN_CATCH_UP: value });
    service.onApplicationBootstrap();
    expect(calls).toEqual([]);
  });

  it('when switched on, looks for a finished scan at start-up', () => {
    jest.useFakeTimers({ now: NOW });
    const { service, calls } = build([finishedAt(NOW.toISOString())], {}, { SCAN_CATCH_UP: 'true' });
    service.onApplicationBootstrap();
    expect(calls).toEqual(['audit_logs']);
    jest.useRealTimers();
  });

  // A catch-up sends texts, so it keeps to the daytime. Outside it, the next 8 a.m. check does the work.
  it.each([['07:59'], ['00:30'], ['20:00'], ['23:30']])('does not run one at %s in Manila, not even a look', async (time) => {
    const { service, calls } = build([]);
    await service.catchUpIfMissed(new Date(`2026-12-08T${time}:00+08:00`));
    expect(calls).toEqual([]);
  });

  it.each([['08:00'], ['19:59']])('does run one at %s in Manila', async (time) => {
    const { service, log } = build([{ data: null, error: null }, ...scanReads()]);
    await service.catchUpIfMissed(new Date(`2026-12-08T${time}:00+08:00`));
    expect(stored(log)).toMatchObject({ trigger: 'catch-up', completed: true });
  });

  it.each([
    ['nothing has ever been recorded', { data: null, error: null }],
    ['the last finished scan was yesterday in Manila (11:59 p.m.)', finishedAt('2026-12-07T15:59:00Z')],
  ])('runs one when %s', async (_name, last) => {
    const { service, log } = build([last, ...scanReads()]);
    await service.catchUpIfMissed(NOW);
    expect(stored(log)).toMatchObject({ trigger: 'catch-up', completed: true });
  });

  it('does nothing when a scan already finished today in Manila, even at 00:00 (still the 7th in UTC)', async () => {
    const { service, log, classify } = build([finishedAt('2026-12-07T16:00:09Z')]);
    await service.catchUpIfMissed(NOW);
    expect(classify).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('looks only at scans that finished, so a failed one is tried again', async () => {
    const { service, client } = build([finishedAt('2026-12-08T00:00:00Z')]);
    await service.catchUpIfMissed(NOW);
    expect(((client.from as jest.Mock).mock.results[0].value as { eq: jest.Mock }).eq).toHaveBeenCalledWith('after->>completed', 'true');
  });

  it('does not scan blind when the log cannot be read', async () => {
    const { service, classify } = build([{ data: null, error: { message: 'unreadable' } }]);
    await expect(service.catchUpIfMissed(NOW)).resolves.toBeUndefined();
    expect(classify).not.toHaveBeenCalled();
  });
});

describe('MonitoringService - the daily check runs by itself on the hosted server only, at 8 a.m.', () => {
  // It used to run at midnight, so reminders were texted at 12 a.m., and any running copy did it: a laptop left on overnight
  // messaged real staff, because every copy uses the same database.
  beforeEach(() => jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('is scheduled for 8 a.m. Manila time', () => {
    expect(Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', MonitoringService.prototype.scheduledScan)).toEqual({ cronTime: '0 08 * * *', timeZone: 'Asia/Manila' });
  });

  it.each([[HOSTED], [{ SCAN_CATCH_UP: 'true' }], [{ SCAN_CATCH_UP: 'true\n' }], [{ SCAN_CATCH_UP: ' True ' }]])('runs with %j', async (env) => {
    const { service, log } = build(scanReads(), {}, env as Record<string, string>);
    await service.scheduledScan();
    expect(stored(log)).toMatchObject({ trigger: 'nightly', completed: true });
  });

  it.each([[{}], [{ NODE_ENV: 'development' }], [{ NODE_ENV: 'development', SCAN_CATCH_UP: 'false' }], [{ SCAN_CATCH_UP: 'yes' }]])('does nothing on a developer copy (%j)', async (env) => {
    const { service, calls, log } = build([], {}, env as Record<string, string>);
    await service.scheduledScan();
    expect(calls).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it('says at start-up that this copy does not check by itself, so a wrongly set up server is noticed', () => {
    const note = jest.spyOn(Logger.prototype, 'log');
    build([], {}, { NODE_ENV: 'development' }).service.onApplicationBootstrap();
    expect(note).toHaveBeenCalledWith(expect.stringContaining('does not run by itself'));
    note.mockClear();
    build([], {}, HOSTED).service.onApplicationBootstrap();
    expect(note).not.toHaveBeenCalled();
  });
});

describe('MonitoringService.runScan - the new year starts at Manila midnight', () => {
  afterEach(() => jest.useRealTimers());

  it('reads last year, this year and the two after, counted from Manila midnight (16:00 on 31 December in UTC)', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-31T16:00:00Z') });
    const { service, client } = build(scanReads([]));
    await service.runScan('nightly');
    expect(((client.from as jest.Mock).mock.results[1].value as { in: jest.Mock }).in).toHaveBeenCalledWith('cycle_year', [2026, 2027, 2028, 2029]);
  });
});

describe('MonitoringService - switched off with SCAN_PAUSED', () => {
  // For the launch: no automatic reminders or alerts until this year's exams are in (the paper's section 3.7).
  const NOW = new Date('2026-12-08T10:00:00+08:00');
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each([[{ ...HOSTED, SCAN_PAUSED: 'true' }], [{ SCAN_CATCH_UP: 'true', SCAN_PAUSED: ' True ' }]])(
    'does not run by itself, at 8 a.m. or after a restart (%j)',
    async (env) => {
      const { service, calls, log } = build([], {}, env as Record<string, string>);
      const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      service.onApplicationBootstrap();
      await service.scheduledScan();

      expect(calls).toEqual([]);
      expect(log).not.toHaveBeenCalled();
      // Switched off is not a failure: nothing in the log should look like one every morning.
      expect(failures).not.toHaveBeenCalled();
    },
  );

  it('refuses the Run Compliance Scan button too, and records nothing', async () => {
    const { service, calls, log, classify } = build([], {}, { SCAN_PAUSED: 'true' });

    await expect(service.runScan('manual')).rejects.toBeInstanceOf(ConflictException);
    await expect(service.runScan('manual')).rejects.toThrow('switched off');

    expect(calls).toEqual([]);
    expect(classify).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('says so at start-up, so it is not forgotten', () => {
    const note = jest.spyOn(Logger.prototype, 'log');

    build([], {}, { ...HOSTED, SCAN_PAUSED: 'true' }).service.onApplicationBootstrap();

    expect(note).toHaveBeenCalledWith(expect.stringContaining('SCAN_PAUSED'));
  });

  it.each([[''], ['false']])('runs as usual when it is "%s"', async (value) => {
    const { service, log } = build(scanReads(), {}, { ...HOSTED, SCAN_PAUSED: value });

    expect(service.isPaused()).toBe(false);
    await service.scheduledScan();

    expect(stored(log)).toMatchObject({ trigger: 'nightly', completed: true });
  });
});
