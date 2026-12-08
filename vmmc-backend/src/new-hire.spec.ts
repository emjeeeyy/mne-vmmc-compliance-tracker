import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuditService } from './audit/audit.service';
import { EmployeeContext } from './auth/types/role';
import { ComplianceRecordService } from './compliance/compliance-record.service';
import { SlaSettingsService } from './compliance/sla-settings.service';
import { DashboardService } from './dashboard/dashboard.service';
import type { AdminOverview, StaffOverview } from './dashboard/types';
import { EventClassifierService } from './monitoring/event-classifier.service';
import { MonitoringService } from './monitoring/monitoring.service';
import type { NotificationDispatcherService } from './notifications/notification-dispatcher.service';
import { RegistryService } from './registry/registry.service';
import { ReportsService } from './reports/reports.service';
import type { SupabaseService } from './supabase/supabase.service';
import { InMemoryDatabase } from './test-utils/in-memory-supabase';
import type { ImmunizationsService } from './tracking/immunizations.service';
import type { PepLogsService } from './tracking/pep-logs.service';

/**
 * A new employee does not owe an exam from before they started (team decision, 9 December 2026).
 *
 * A record was made for the current calendar year whenever a person was added, so someone added in November with a March
 * birthday was Overdue at the first daily check: texted, emailed and escalated for a deadline before they worked here.
 *
 * The rule: an exam is owed only if the person was already hired when its window opened. With no hire date on file the
 * exam is owed as before, so a real missed exam is never hidden.
 *
 * The real services run here over one in-memory database, with the clock moved from day to day.
 */
const person = (id: string, name: string, role: EmployeeContext['role'] = 'STAFF', departmentId = 'dept-pul') =>
  ({ id, fullName: name, role, departmentId, employeeId: `VMMC-${id}` }) as EmployeeContext;

// All three are born 20 March: the window opens on 6 March and the deadline is 31 March.
const newcomer = person('emp-new', 'Nina Cruz'); // hired 2 November 2026
const veteran = person('emp-vet', 'Vic Santos'); // hired in 2015
const undated = person('emp-und', 'Una Reyes'); // no hire date on file
const admin = person('emp-admin', 'Dr. Lim', 'ADMIN', 'dept-hr');

/** Ten in the morning in Manila. */
const goTo = (day: string) => jest.setSystemTime(new Date(`${day}T02:00:00.000Z`));

function build(env: Record<string, string> = {}) {
  const db = new InMemoryDatabase();
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
  const config = { get: jest.fn((key: string) => env[key]) } as unknown as ConfigService;
  const sla = new SlaSettingsService(supabase);
  const classifier = new EventClassifierService(
    supabase,
    { handleEvent: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationDispatcherService,
    sla,
  );
  const records = new ComplianceRecordService(supabase);
  const monitoring = new MonitoringService(
    supabase,
    records,
    classifier,
    { findOverdueFollowUps: jest.fn().mockResolvedValue([]) } as unknown as PepLogsService,
    { findOverdueDoses: jest.fn().mockResolvedValue([]) } as unknown as ImmunizationsService,
    { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
    config,
  );
  const registry = new RegistryService(supabase, records);
  const dashboard = new DashboardService(supabase, sla, config, records);
  const reports = new ReportsService(supabase);

  db.seed('departments', { id: 'dept-pul', name: 'Pulmonary Medicine', code: 'PUL' });
  db.seed('departments', { id: 'dept-hr', name: 'Human Resources', code: 'HR' });
  db.seed('sla_definitions', { id: 'sla-ape', name: 'APE', tracking_type: 'APE' });
  const hire = (who: EmployeeContext, born: string, hired: string | null) =>
    db.seed('employees', {
      id: who.id,
      employee_id: who.employeeId,
      full_name: who.fullName,
      email: `${who.id}@example.test`,
      role: who.role,
      department_id: who.departmentId,
      birth_date: born,
      date_hired: hired,
    });

  const yearsOf = (who: EmployeeContext) =>
    db
      .all('compliance_records')
      .filter((r) => r.employee_id === who.id)
      .map((r) => Number(r.cycle_year))
      .sort();
  const noticesOf = (who: EmployeeContext) =>
    db
      .all('events')
      .filter((e) => e.employee_id === who.id)
      .map((e) => String(e.event_subtype));
  const scan = () => monitoring.runScan('manual');
  const mine = async (who: EmployeeContext) => (await dashboard.getOverview(who)) as StaffOverview;
  const adminPage = async () => (await dashboard.getOverview(admin)) as AdminOverview;
  const trackerRow = async (who: EmployeeContext) => (await records.getTracker(admin)).find((r) => r.employeeId === who.employeeId);
  const registryRow = async (who: EmployeeContext) => (await registry.getApe()).find((r) => r.id === who.id);
  const uploadGoesTo = async (who: EmployeeContext) => {
    const id = await records.getCurrentCycleRecordId(who.id);
    return db.all('compliance_records').find((r) => r.id === id)?.cycle_year;
  };

  return { hire, reports, yearsOf, noticesOf, scan, mine, adminPage, trackerRow, registryRow, uploadGoesTo };
}

/** The three March people. */
function ward() {
  const world = build();
  world.hire(newcomer, '1990-03-20', '2026-11-02');
  world.hire(veteran, '1988-03-20', '2015-06-01');
  world.hire(undated, '1992-03-20', null);
  world.hire(admin, '1975-05-05', '2010-01-04');
  return world;
}

beforeEach(() => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'],
  });
  goTo('2026-12-09');
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('a new employee\'s first exam', () => {
  it('is next year\'s for someone hired after this year\'s window; the others still owe this one', async () => {
    const { scan, yearsOf } = ward();

    await scan();

    expect(yearsOf(newcomer)).toEqual([2027]);
    expect(yearsOf(veteran)).toEqual([2026]);
    expect(yearsOf(undated)).toEqual([2026]);
  });

  it('draws no notice and no escalation, while a real missed exam still does', async () => {
    const { scan, noticesOf } = ward();

    await scan();

    expect(noticesOf(newcomer)).toEqual([]);
    expect(noticesOf(veteran)).toContain('SLA_BREACH');
    expect(noticesOf(undated)).toContain('SLA_BREACH');
  });

  it('shows as not due yet on their dashboard, and they stay on the tracker and the registry', async () => {
    const { scan, mine, trackerRow, registryRow } = ward();
    await scan();

    expect((await mine(newcomer)).clearance).toMatchObject({
      state: 'NOT_DUE',
      cycleYear: 2027,
      dueDate: '2027-03-31',
      windowOpenDate: '2027-03-06',
    });
    expect(await trackerRow(newcomer)).toMatchObject({ status: 'PENDING', dueDate: '2027-03-31' });
    expect(await registryRow(newcomer)).toMatchObject({ status: 'PENDING', nextDueDate: '2027-03-31' });
  });

  it('is left out of the overdue lists and this year\'s rate, and still counts as tracked', async () => {
    const { scan, adminPage, reports } = ward();
    await scan();

    const page = await adminPage();
    expect(page.clearanceCounts).toEqual({ upToDate: 1, dueSoon: 0, overdue: 2 });
    expect(page.followUps.map((f) => f.employeeId).sort()).toEqual([undated.employeeId, veteran.employeeId]);
    expect(page.trackedPercent).toBe(100);
    expect((await reports.getDelinquencyLog(admin)).map((r) => r.employeeId)).not.toContain(newcomer.employeeId);
  });

  it.each([
    ['2026-03-05', 2026, 'the day before the window opened'],
    ['2026-03-06', 2026, 'the day the window opened'],
    ['2026-03-07', 2027, 'the day after it opened'],
    ['2026-03-28', 2027, 'three days before the deadline'],
  ])('hired on %s owes %i first: %s', async (hired, first) => {
    const { hire, scan, yearsOf } = build();
    hire(newcomer, '1990-03-20', hired);

    await scan();

    expect(yearsOf(newcomer)).toEqual([first]);
  });

  it('is still shown when it is two years on (hired after an early-January window had opened)', async () => {
    goTo('2026-12-29');
    const { hire, scan, yearsOf, mine, trackerRow, registryRow, noticesOf } = build();
    hire(newcomer, '1991-01-05', '2026-12-28'); // the 2027 window opened on 22 December 2026
    hire(admin, '1975-05-05', '2010-01-04');

    await scan();

    expect(yearsOf(newcomer)).toEqual([2028]);
    expect((await mine(newcomer)).clearance).toMatchObject({ state: 'NOT_DUE', cycleYear: 2028, dueDate: '2028-01-31' });
    expect(await trackerRow(newcomer)).toMatchObject({ status: 'PENDING', dueDate: '2028-01-31' });
    expect(await registryRow(newcomer)).toMatchObject({ nextDueDate: '2028-01-31' });
    expect(noticesOf(newcomer)).toEqual([]);
  });

  it('is reminded and followed up like anyone else once its window opens', async () => {
    const { scan, mine, noticesOf, yearsOf } = ward();
    await scan();

    goTo('2027-03-06');
    await scan();
    expect(noticesOf(newcomer).length).toBeGreaterThan(0);
    expect((await mine(newcomer)).clearance).toMatchObject({ state: 'DUE_SOON', cycleYear: 2027 });

    goTo('2027-04-01');
    await scan();
    expect(noticesOf(newcomer)).toContain('SLA_BREACH');
    expect((await mine(newcomer)).clearance).toMatchObject({ state: 'OVERDUE', cycleYear: 2027 });
    // The excused year is never added later.
    expect(yearsOf(newcomer)).toEqual([2027]);
  });

  // Added after today's records were made: theirs is created on the spot, by the same rule.
  it('is also next year for someone added during the day who uploads at once', async () => {
    const { hire, scan, uploadGoesTo, yearsOf } = build();
    hire(veteran, '1988-03-20', '2015-06-01');
    await scan();

    hire(newcomer, '1990-03-20', '2026-12-09');

    expect(await uploadGoesTo(newcomer)).toBe(2027);
    expect(yearsOf(newcomer)).toEqual([2027]);
  });

  it('takes their first file, even when no daily check has made the record yet', async () => {
    const { uploadGoesTo, yearsOf } = ward();

    expect(await uploadGoesTo(newcomer)).toBe(2027);
    expect(yearsOf(newcomer)).toEqual([2027]);
  });
});

// Found on the first real sign-up (9 December 2026): the new person's dashboard said "No schedule yet. Please speak with
// an administrator" until the next daily check, because only that check or an upload made their exam record.
describe('their own dashboard, before any daily check has made the record', () => {
  it('shows the first exam at once, and sends nothing', async () => {
    const { mine, yearsOf, noticesOf } = ward();

    expect((await mine(newcomer)).clearance).toMatchObject({ state: 'NOT_DUE', cycleYear: 2027, windowOpenDate: '2027-03-06' });
    expect(yearsOf(newcomer)).toEqual([2027]);
    expect(noticesOf(newcomer)).toEqual([]);
  });

  it('does so for someone added after today\'s check had already run', async () => {
    const { hire, scan, mine } = build();
    hire(veteran, '1988-03-20', '2015-06-01');
    await scan();

    hire(newcomer, '1990-03-20', '2026-12-09');

    expect((await mine(newcomer)).clearance).toMatchObject({ state: 'NOT_DUE', cycleYear: 2027 });
  });

  it('shows an older employee the exam they really owe', async () => {
    const { mine } = ward();

    expect((await mine(veteran)).clearance).toMatchObject({ state: 'OVERDUE', cycleYear: 2026 });
  });
});

describe('the admin dashboard while the daily check is switched off', () => {
  it('says the automatic reminders are paused', async () => {
    const { hire, adminPage } = build({ SCAN_PAUSED: 'true' });
    hire(admin, '1975-05-05', '2010-01-04');

    expect((await adminPage()).reminderCadence).toMatchObject({ paused: true });
  });

  it('says nothing of the kind otherwise', async () => {
    const { hire, adminPage } = build();
    hire(admin, '1975-05-05', '2010-01-04');

    expect((await adminPage()).reminderCadence).not.toHaveProperty('paused');
  });
});
