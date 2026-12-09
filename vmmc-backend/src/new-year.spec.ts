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
 * The birth month decides which exam a person is on, not 1 January (team decision, 9 December 2026).
 *
 * The system used to take "this calendar year's" record everywhere, so at New Year everyone was reset: an unfinished
 * December exam turned back into "Pending" and was never marked overdue, a late file sent in January counted for the new
 * year, and a birthday in early January had no record when its window opened in December.
 *
 * The real services run here over one in-memory database, with the clock moved from day to day.
 */
const person = (id: string, name: string, role: EmployeeContext['role'], departmentId = 'dept-pul') =>
  ({ id, fullName: name, role, departmentId, employeeId: `VMMC-${id}` }) as EmployeeContext;

const dina = person('emp-dina', 'Dina Ramos', 'STAFF'); // born 15 December: window 1 Dec, deadline 31 Dec
const jan = person('emp-jan', 'Jan Flores', 'STAFF'); // born 5 January: window 22 Dec of the year before
const nora = person('emp-nora', 'Nora Diaz', 'STAFF'); // born 10 November: window 27 Oct, deadline 30 Nov
const head = person('emp-head', 'Dr. Santos', 'UNIT_HEAD');
const admin = person('emp-admin', 'Dr. Lim', 'ADMIN', 'dept-hr');

const BIRTH: Record<string, string> = {
  [dina.id]: '1990-12-15',
  [jan.id]: '1991-01-05',
  [nora.id]: '1992-11-10',
  [head.id]: '1980-03-20',
  [admin.id]: '1975-05-05',
};

/** Ten in the morning in Manila. */
const morning = (day: string) => new Date(`${day}T02:00:00.000Z`);
const goTo = (day: string) => jest.setSystemTime(morning(day));

function build() {
  const db = new InMemoryDatabase();
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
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
    { get: jest.fn() } as unknown as ConfigService,
  );
  const registry = new RegistryService(supabase, records);
  const dashboard = new DashboardService(supabase, sla);
  // A unit head's page also reads their section from the registry's own service.
  const headDashboard = new DashboardService(supabase, sla, undefined, records);
  const reports = new ReportsService(supabase);

  db.seed('departments', { id: 'dept-pul', name: 'Pulmonary Medicine', code: 'PUL', unit_head_id: head.id });
  db.seed('departments', { id: 'dept-hr', name: 'Human Resources', code: 'HR' });
  db.seed('sla_definitions', { id: 'sla-ape', name: 'APE', tracking_type: 'APE' });
  for (const who of [dina, jan, nora, head, admin]) {
    db.seed('employees', {
      id: who.id,
      employee_id: who.employeeId,
      full_name: who.fullName,
      email: `${who.id}@example.test`,
      role: who.role,
      department_id: who.departmentId,
      birth_date: BIRTH[who.id],
    });
  }

  const record = (id: string, who: EmployeeContext, year: number, dates: [string, string, string], over: Record<string, unknown> = {}) =>
    db.seed('compliance_records', {
      id,
      employee_id: who.id,
      sla_definition_id: 'sla-ape',
      cycle_year: year,
      birthday_date: dates[0],
      window_open_date: dates[1],
      due_date: dates[2],
      ...over,
    });
  const file = (id: string, who: EmployeeContext, recordId: string, over: Record<string, unknown> = {}) =>
    db.seed('documents', {
      id,
      employee_id: who.id,
      compliance_record_id: recordId,
      storage_path: 'p',
      file_type: 'application/pdf',
      file_size_bytes: 1,
      doc_type: 'APE',
      exam_date: '2026-11-02',
      uploaded_at: new Date().toISOString(),
      ...over,
    });

  // Where things stand at the end of 2026: Dina never sent anything, Jan and Nora are cleared.
  record('dina-2026', dina, 2026, ['2026-12-15', '2026-12-01', '2026-12-31'], { status: 'NON_COMPLIANT' });
  record('jan-2026', jan, 2026, ['2026-01-05', '2025-12-22', '2026-01-31'], { status: 'COMPLIANT', clinical_status: 'COMPLIANT' });
  record('nora-2026', nora, 2026, ['2026-11-10', '2026-10-27', '2026-11-30'], {
    status: 'COMPLIANT',
    clinical_status: 'COMPLIANT',
    approved_document_id: 'doc-nora',
    cleared_at: '2026-11-03T02:00:00.000Z',
  });
  file('doc-nora', nora, 'nora-2026', {
    cxr_result: 'CLEARED',
    review_status: 'APPROVED',
    reviewed_by: admin.id,
    reviewed_at: '2026-11-03T02:00:00.000Z',
  });

  const recordsOf = (who: EmployeeContext) => db.all('compliance_records').filter((r) => r.employee_id === who.id);
  const yearOf = (who: EmployeeContext, year: number) => recordsOf(who).find((r) => r.cycle_year === year);
  const noticesOf = (who: EmployeeContext) =>
    db
      .all('events')
      .filter((e) => e.employee_id === who.id)
      .map((e) => `${String(e.compliance_record_id)}:${String(e.event_subtype)}`);
  const scan = () => monitoring.runScan('manual');
  const mine = async (who: EmployeeContext) => (await dashboard.getOverview(who)) as StaffOverview;
  const headPage = async () => (await headDashboard.getOverview(head)) as StaffOverview;
  const adminPage = async () => (await dashboard.getOverview(admin)) as AdminOverview;
  const trackerRow = async (who: EmployeeContext) => (await records.getTracker(admin)).find((r) => r.employeeId === who.employeeId);
  const registryRow = async (who: EmployeeContext) => (await registry.getApe()).find((r) => r.id === who.id);
  const uploadGoesTo = async (who: EmployeeContext) => {
    const id = await records.getCurrentCycleRecordId(who.id);
    return db.all('compliance_records').find((r) => r.id === id)?.cycle_year;
  };

  return { db, records, registry, reports, record, file, yearOf, recordsOf, noticesOf, scan, mine, headPage, adminPage, trackerRow, registryRow, uploadGoesTo };
}

beforeEach(() => {
  jest.useFakeTimers({
    now: morning('2027-01-02'),
    doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'hrtime', 'performance'],
  });
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('an exam left unfinished on 31 December is still the person\'s exam in January', () => {
  it('is marked overdue and escalated by the daily check, on the 2026 record', async () => {
    const world = build();

    await world.scan();

    expect(world.yearOf(dina, 2026)).toMatchObject({ status: 'OVERDUE' });
    expect(world.yearOf(dina, 2027)).toMatchObject({ status: 'PENDING' });
    expect(world.noticesOf(dina)).toEqual(['dina-2026:SLA_BREACH']);
  });

  it('reaches the three-month notice in March', async () => {
    const world = build();

    await world.scan();
    goTo('2027-03-20');
    await world.scan();

    expect(world.noticesOf(dina)).toContain('dina-2026:THREE_MONTH_HR_NOTICE');
  });

  it('is on every screen that says where people stand today', async () => {
    const world = build();
    await world.scan();

    const staff = await world.mine(dina);
    expect(staff.clearance).toMatchObject({ state: 'OVERDUE', cycleYear: 2026, dueDate: '2026-12-31' });
    await expect(world.trackerRow(dina)).resolves.toMatchObject({ status: 'OVERDUE', dueDate: '2026-12-31' });
    await expect(world.records.getDossier(dina, dina.id)).resolves.toMatchObject({ cycleYear: 2026, status: 'OVERDUE' });
    await expect(world.registryRow(dina)).resolves.toMatchObject({ bucket: 'OVERDUE', nextDueDate: '2026-12-31' });
    const late = await world.reports.getDelinquencyLog(admin);
    // Jan is listed too: inside the window of their 2027 exam, with nothing approved.
    expect(late.map((r) => [r.employeeId, r.dueDate]).sort()).toEqual([
      [dina.employeeId, '2026-12-31'],
      [jan.employeeId, '2027-01-31'],
    ]);
    const page = await world.adminPage();
    expect(page.followUps.map((f) => [f.employeeId, f.recordId])).toEqual([[dina.employeeId, 'dina-2026']]);
    expect(page.clearanceCounts.overdue).toBe(1);
  });

  it('shows the unit head the overdue person in their section, on the exam that person is still on', async () => {
    const world = build();
    world.record('head-2026', head, 2026, ['2026-03-20', '2026-03-06', '2026-03-31'], { status: 'COMPLIANT' });
    await world.scan();

    const { section } = await world.headPage();

    // Dina is on her unfinished 2026 exam (overdue); Jan is on 2027's, due on the 31st (due soon); Nora and the head are cleared.
    expect(section).toMatchObject({ total: 4, counts: { upToDate: 2, dueSoon: 1, overdue: 1 } });
    expect(section!.needsAction).toHaveLength(1);
    expect(section!.needsAction[0]).toMatchObject({ employeeId: dina.employeeId, status: 'OVERDUE', dueDate: '2026-12-31' });
  });

  it('takes a late file for 2026, so 2027 cannot be skipped', async () => {
    const world = build();
    goTo('2027-01-10');

    await expect(world.uploadGoesTo(dina)).resolves.toBe(2026);
  });

  it('gives way to the 2027 exam on the day its window opens', async () => {
    const world = build();
    await world.scan();

    goTo('2027-12-01');

    await expect(world.uploadGoesTo(dina)).resolves.toBe(2027);
    await expect(world.trackerRow(dina)).resolves.toMatchObject({ dueDate: '2027-12-31' });
  });
});

describe('a birthday in early January gets its window in December', () => {
  it('has no 2027 record before the window, and stays on 2026', async () => {
    const world = build();
    goTo('2026-12-21');
    await world.scan();

    expect(world.yearOf(jan, 2027)).toBeUndefined();
    await expect(world.uploadGoesTo(jan)).resolves.toBe(2026);
  });

  it('gets the 2027 record and the first reminder on 22 December', async () => {
    const world = build();
    goTo('2026-12-22');

    await world.scan();

    const next = world.yearOf(jan, 2027)!;
    expect(next).toMatchObject({ window_open_date: '2026-12-22', due_date: '2027-01-31', status: 'NON_COMPLIANT' });
    expect(world.noticesOf(jan)).toEqual([`${String(next.id)}:FIRST_REMINDER`]);
  });

  it('counts a file sent in December for the 2027 exam, and does not chase the person on their birthday', async () => {
    const world = build();
    goTo('2026-12-23');
    await world.scan();
    await expect(world.uploadGoesTo(jan)).resolves.toBe(2027);
    world.file('doc-jan', jan, String(world.yearOf(jan, 2027)!.id), { review_status: 'PENDING' });

    goTo('2027-01-05');
    await world.scan();

    expect(world.noticesOf(jan).filter((n) => n.includes('BIRTHDAY') || n.includes('WEEKLY'))).toEqual([]);
    await expect(world.mine(jan)).resolves.toMatchObject({ clearance: { state: 'WAITING_REVIEW', cycleYear: 2027 } });
  });

  it('works for a person added that day, after the records were already checked', async () => {
    const world = build();
    goTo('2026-12-23');
    await world.records.ensureCurrentCycleRecords();
    world.db.seed('employees', {
      id: 'emp-new',
      employee_id: 'VMMC-new',
      full_name: 'New Hire',
      email: 'new@example.test',
      role: 'STAFF',
      department_id: 'dept-pul',
      birth_date: '1999-01-05',
    });

    await expect(world.uploadGoesTo(person('emp-new', 'New Hire', 'STAFF'))).resolves.toBe(2027);
  });
});

describe('a person cleared in 2026 stays cleared until their 2027 window opens', () => {
  it('is shown as cleared on 5 January, with next year\'s date and the certificate', async () => {
    goTo('2027-01-05');
    const world = build();
    await world.scan();

    const staff = await world.mine(nora);
    expect(staff.clearance).toMatchObject({ state: 'CLEARED', cycleYear: 2026, nextDueDate: '2027-11-30' });
    await expect(world.trackerRow(nora)).resolves.toMatchObject({ status: 'COMPLIANT' });
    await expect(world.registryRow(nora)).resolves.toMatchObject({ certificateAvailable: true, nextDueDate: '2027-11-30' });
    await expect(world.registry.getClearanceCertificate(nora.id)).resolves.toMatchObject({ validUntil: '2027-11-30' });
    expect(world.noticesOf(nora)).toEqual([]);
  });

  it('has a file sent early counted for 2027, and the dashboard says it is waiting', async () => {
    goTo('2027-01-05');
    const world = build();
    await world.scan();

    await expect(world.uploadGoesTo(nora)).resolves.toBe(2027);
    world.file('doc-early', nora, String(world.yearOf(nora, 2027)!.id), { review_status: 'PENDING' });

    await expect(world.mine(nora)).resolves.toMatchObject({ clearance: { state: 'WAITING_REVIEW', cycleYear: 2027 } });
  });

  it('still raises the clinical alert when an early file turns out positive and the first check missed it', async () => {
    goTo('2027-01-05');
    const world = build();
    await world.scan();
    const next = String(world.yearOf(nora, 2027)!.id);
    world.file('doc-pos', nora, next, { cxr_result: 'INFILTRATE', review_status: 'APPROVED', reviewed_by: admin.id, reviewed_at: new Date().toISOString() });

    await world.scan();

    expect(world.noticesOf(nora)).toEqual([`${next}:CLINICAL_ALERT`]);
    await expect(world.trackerRow(nora)).resolves.toMatchObject({ clinicalStatus: 'CRITICAL' });
    // The case is on this year's exam, so no "case from an earlier year" is claimed.
    await expect(world.registryRow(nora)).resolves.toMatchObject({ clinicalStatus: 'CRITICAL', certificateAvailable: false, earlierCaseYear: null });
    await expect(world.registry.getClearanceCertificate(nora.id)).rejects.toThrow('clinical alert');
    expect((await world.adminPage()).criticalCases).toBe(1);
  });

  it('moves to the 2027 exam on 27 October', async () => {
    goTo('2027-01-05');
    const world = build();
    await world.scan();

    goTo('2027-10-27');
    await world.scan();

    expect(world.noticesOf(nora)).toEqual([`${String(world.yearOf(nora, 2027)!.id)}:FIRST_REMINDER`]);
    await expect(world.trackerRow(nora)).resolves.toMatchObject({ status: 'NON_COMPLIANT', dueDate: '2027-11-30' });
  });
});

describe('yearly figures stay by calendar year', () => {
  it('counts only 2027 exams in the 2027 rate, and keeps the 2026 rate as last year\'s', async () => {
    const world = build();
    await world.scan();

    const page = await world.adminPage();

    expect(page.annualClearanceProgress.rate).toBe(0);
    expect(page.previousCycleRate).toBe(67); // Jan and Nora of Dina, Jan and Nora
    const summary = await world.reports.getClearanceSummary(admin, 'PUL');
    expect(summary[0]).toMatchObject({ totalEmployees: 4, compliant: 0, overdue: 0 });
  });
});

describe('an approved birth-date change in January moves the exam the person is on', () => {
  it('moves the unfinished 2026 exam and the 2027 one to the new month', async () => {
    const world = build();
    await world.scan();
    const dinaRow = world.db.client.from('employees').update({ birth_date: '1990-06-15' }).eq('id', dina.id);
    await dinaRow;

    await expect(world.records.refreshCycleDates(dina.id)).resolves.toBe(true);

    expect(world.yearOf(dina, 2026)).toMatchObject({ due_date: '2026-06-30', status: 'OVERDUE' });
    expect(world.yearOf(dina, 2027)).toMatchObject({ due_date: '2027-06-30', status: 'PENDING' });
  });

  it('leaves a cleared exam as it was and moves only the next one', async () => {
    const world = build();
    await world.scan();
    await world.db.client.from('employees').update({ birth_date: '1992-04-10' }).eq('id', nora.id);

    await world.records.refreshCycleDates(nora.id);

    expect(world.yearOf(nora, 2026)).toMatchObject({ due_date: '2026-11-30', status: 'COMPLIANT' });
    expect(world.yearOf(nora, 2027)).toMatchObject({ due_date: '2027-04-30', status: 'PENDING' });
  });
});
