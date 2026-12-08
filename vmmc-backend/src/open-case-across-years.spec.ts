import { Logger } from '@nestjs/common';
import type { AuditService } from './audit/audit.service';
import { EmployeeContext } from './auth/types/role';
import { ComplianceRecordService } from './compliance/compliance-record.service';
import { SlaSettingsService } from './compliance/sla-settings.service';
import { DashboardService } from './dashboard/dashboard.service';
import type { AdminOverview } from './dashboard/types';
import { EscalationsService } from './escalations/escalations.service';
import { ClinicalCaseService } from './monitoring/clinical-case.service';
import { EventClassifierService } from './monitoring/event-classifier.service';
import type { NotificationDispatcherService } from './notifications/notification-dispatcher.service';
import { RegistryService } from './registry/registry.service';
import type { SupabaseService } from './supabase/supabase.service';
import { InMemoryDatabase } from './test-utils/in-memory-supabase';

/**
 * A Critical case stays open until an administrator records the physician's clearance, whatever the year (team decision,
 * 8 December 2026). It used to be looked for only on this year's record, so a positive result still open on 31 December
 * left the Critical Cases figure and the registry on 1 January, and Close case could no longer reach it.
 *
 * The real services run here over one in-memory database, early in January: Ana's 2026 exam was positive and nobody has
 * closed the case.
 */
const NOW = new Date('2027-01-05T02:00:00.000Z'); // 10 a.m. on 5 January 2027 in Manila

const person = (id: string, name: string, role: EmployeeContext['role'], departmentId = 'dept-pul') =>
  ({ id, fullName: name, role, departmentId, employeeId: `VMMC-${id}` }) as EmployeeContext;
const ana = person('emp-ana', 'Ana Reyes', 'STAFF');
const ben = person('emp-ben', 'Ben Cruz', 'STAFF');
const head = person('emp-head', 'Dr. Santos', 'UNIT_HEAD');
const admin = person('emp-admin', 'Dr. Lim', 'ADMIN', 'dept-hr');

const clearance = { physicianName: 'Dr. Elena Cruz', clearanceDate: '2027-01-04' };

interface Options {
  /** Ana has already passed her 2027 exam. */
  passedThisYear?: boolean;
  /** Ana's 2027 exam was positive as well, so there are two open cases. */
  positiveAgain?: boolean;
  /** This year's records have not been created yet. */
  noRecordsThisYear?: boolean;
  anaStatus?: string;
  /** Ben, who has no case at all, has passed his 2027 exam. */
  benPassed?: boolean;
}

function build(options: Options = {}) {
  const db = new InMemoryDatabase();
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
  const handleEvent = jest.fn().mockResolvedValue(undefined);
  const log = jest.fn().mockResolvedValue(undefined);
  const sla = new SlaSettingsService(supabase);
  const classifier = new EventClassifierService(supabase, { handleEvent } as unknown as NotificationDispatcherService, sla);
  const records = new ComplianceRecordService(supabase);
  const registry = new RegistryService(supabase, records);
  const dashboard = new DashboardService(supabase, sla);
  const cases = new ClinicalCaseService(supabase, classifier, new EscalationsService(supabase), { log } as unknown as AuditService);

  db.seed('departments', { id: 'dept-pul', name: 'Pulmonary Medicine', code: 'PUL', unit_head_id: head.id });
  db.seed('departments', { id: 'dept-hr', name: 'Human Resources', code: 'HR' });
  db.seed('sla_definitions', { id: 'sla-ape', name: 'APE', tracking_type: 'APE' });
  for (const who of [ana, ben, head, admin]) {
    db.seed('employees', {
      id: who.id,
      employee_id: who.employeeId,
      full_name: who.fullName,
      email: `${who.id}@example.test`,
      role: who.role,
      department_id: who.departmentId,
      birth_date: '1990-06-20',
      ...(who === ana && options.anaStatus ? { employment_status: options.anaStatus } : {}),
    });
  }

  const record = (id: string, employeeId: string, year: number, over: Record<string, unknown> = {}) =>
    db.seed('compliance_records', {
      id,
      employee_id: employeeId,
      sla_definition_id: 'sla-ape',
      cycle_year: year,
      birthday_date: `${year}-06-20`,
      window_open_date: `${year}-06-06`,
      due_date: `${year}-06-30`,
      ...over,
    });
  const exam = (id: string, employeeId: string, recordId: string, cxr: string, examDate: string) =>
    db.seed('documents', {
      id,
      employee_id: employeeId,
      compliance_record_id: recordId,
      storage_path: 'p',
      file_type: 'application/pdf',
      file_size_bytes: 1,
      doc_type: 'APE',
      cxr_result: cxr,
      genexpert_result: 'NOT_APPLICABLE',
      exam_date: examDate,
      review_status: 'APPROVED',
      reviewed_by: admin.id,
      reviewed_at: `${examDate}T08:00:00.000Z`,
    });
  const alert = (id: string, recordId: string, documentId: string) => {
    db.seed('events', {
      id: `evt-${id}`,
      employee_id: ana.id,
      compliance_record_id: recordId,
      event_type: 'EXCEPTION',
      event_subtype: 'CLINICAL_ALERT',
      severity: 2,
      message: 'Approved result is positive.',
      payload: { sourceId: documentId, sourceIds: [documentId] },
    });
    db.seed('escalations', { id: `esc-${id}`, event_id: `evt-${id}`, employee_id: ana.id, escalated_to_id: head.id });
  };

  record('ana-2026', ana.id, 2026, { status: 'NON_COMPLIANT', clinical_status: 'CRITICAL', approved_document_id: 'doc-2026' });
  exam('doc-2026', ana.id, 'ana-2026', 'INFILTRATE', '2026-06-05');
  alert('2026', 'ana-2026', 'doc-2026');
  record('ben-2026', ben.id, 2026, { status: 'COMPLIANT', clinical_status: 'COMPLIANT' });

  if (!options.noRecordsThisYear) {
    if (options.passedThisYear) {
      record('ana-2027', ana.id, 2027, { status: 'COMPLIANT', clinical_status: 'COMPLIANT', approved_document_id: 'doc-2027' });
      exam('doc-2027', ana.id, 'ana-2027', 'CLEARED', '2027-01-02');
    } else if (options.positiveAgain) {
      record('ana-2027', ana.id, 2027, { status: 'NON_COMPLIANT', clinical_status: 'CRITICAL', approved_document_id: 'doc-2027' });
      exam('doc-2027', ana.id, 'ana-2027', 'INFILTRATE', '2027-01-03');
      alert('2027', 'ana-2027', 'doc-2027');
    } else {
      record('ana-2027', ana.id, 2027);
    }
    if (options.benPassed) {
      record('ben-2027', ben.id, 2027, { status: 'COMPLIANT', clinical_status: 'COMPLIANT', approved_document_id: 'doc-ben' });
      exam('doc-ben', ben.id, 'ben-2027', 'CLEARED', '2027-01-02');
    } else {
      record('ben-2027', ben.id, 2027);
    }
    record('head-2027', head.id, 2027);
  }

  const stored = (id: string) => db.all('compliance_records').find((r) => r.id === id)!;
  const closures = () => db.all('events').filter((e) => e.event_subtype === 'CRITICAL_CASE_CLOSED');
  const escalation = (id: string) => db.all('escalations').find((e) => e.id === `esc-${id}`)!;
  const criticalFigure = async () => ((await dashboard.getOverview(admin)) as AdminOverview).criticalCases;
  const row = async (who: EmployeeContext) => (await registry.getApe()).find((r) => r.id === who.id)!;

  return { db, registry, records, cases, log, stored, closures, escalation, criticalFigure, row };
}

beforeEach(() => {
  jest.useFakeTimers({
    now: NOW,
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

describe('a case left open last year is still shown', () => {
  it("is counted in the administrator's Critical Cases figure", async () => {
    await expect(build().criticalFigure()).resolves.toBe(1);
  });

  it("is counted even before this year's records exist", async () => {
    await expect(build({ noRecordsThisYear: true }).criticalFigure()).resolves.toBe(1);
  });

  it('counts a person once, however many years are open', async () => {
    await expect(build({ positiveAgain: true }).criticalFigure()).resolves.toBe(1);
  });

  it('leaves out someone who is no longer active, as every other figure does', async () => {
    await expect(build({ anaStatus: 'INACTIVE' }).criticalFigure()).resolves.toBe(0);
  });

  it('is shown in the registry as Critical, with the year it comes from', async () => {
    const world = build();

    await expect(world.row(ana)).resolves.toMatchObject({ clinicalStatus: 'CRITICAL', bucket: 'OVERDUE', certificateAvailable: false, earlierCaseYear: 2026 });
    // Ben was cleared in 2026 and is shown so until the 2027 window opens in June (compliance/current-exam.ts).
    await expect(world.row(ben)).resolves.toMatchObject({ clinicalStatus: 'COMPLIANT', earlierCaseYear: null });
  });

  it("names no earlier year when this year's record is Critical itself", async () => {
    await expect(build({ positiveAgain: true }).row(ana)).resolves.toMatchObject({ clinicalStatus: 'CRITICAL', earlierCaseYear: null });
  });

  it("is shown on the unit head's tracker and on the person's own record", async () => {
    const world = build();

    const tracker = await world.records.getTracker(head);
    expect(tracker.find((r) => r.employeeId === ana.employeeId)?.clinicalStatus).toBe('CRITICAL');
    expect(tracker.find((r) => r.employeeId === ben.employeeId)?.clinicalStatus).toBe('COMPLIANT');
    await expect(world.records.getDossier(ana, ana.id)).resolves.toMatchObject({ clinicalStatus: 'CRITICAL' });
  });

  it("holds back this year's certificate, even after a clean exam", async () => {
    const world = build({ passedThisYear: true });

    await expect(world.row(ana)).resolves.toMatchObject({ clinicalStatus: 'CRITICAL', certificateAvailable: false });
    await expect(world.registry.getClearanceCertificate(ana.id)).rejects.toThrow(/while a clinical alert is open/);
  });
});

describe("one person's open case is nobody else's", () => {
  it('does not hold back the certificate of someone with no case', async () => {
    await expect(build({ benPassed: true }).registry.getClearanceCertificate(ben.id)).resolves.toMatchObject({ cxrResult: 'CLEARED' });
  });
});

describe('closing a case left open last year', () => {
  it("closes last year's record and resolves its alert, leaving this year's exam as it was", async () => {
    const world = build();

    await expect(world.cases.close(admin, ana.id, clearance, NOW)).resolves.toMatchObject({ escalationsResolved: 1 });

    expect(world.stored('ana-2026')).toMatchObject({ clinical_status: 'COMPLIANT', status: 'COMPLIANT' });
    expect(world.stored('ana-2027')).toMatchObject({ clinical_status: 'PENDING', status: 'PENDING', cleared_at: null });
    expect(world.escalation('2026').status).toBe('RESOLVED');
    expect(world.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CRITICAL_CASE_CLOSED', entityId: 'ana-2026' }));
    await expect(world.criticalFigure()).resolves.toBe(0);
    // Ana is on the 2026 exam until the June window: cleared by the physician, so no certificate from the positive result.
    await expect(world.row(ana)).resolves.toMatchObject({ clinicalStatus: 'COMPLIANT', certificateAvailable: false, earlierCaseYear: null });
  });

  it("does not tell the person that this year's exam is cleared", async () => {
    const world = build();

    await world.cases.close(admin, ana.id, clearance, NOW);

    expect(world.closures()).toHaveLength(1);
    expect(world.closures()[0]).toMatchObject({ compliance_record_id: 'ana-2026', message: 'Your clinical follow-up from 2026 is complete.' });
  });

  it("gives this year's certificate once it is closed", async () => {
    const world = build({ passedThisYear: true });

    await world.cases.close(admin, ana.id, clearance, NOW);

    await expect(world.registry.getClearanceCertificate(ana.id)).resolves.toMatchObject({ cxrResult: 'CLEARED' });
    await expect(world.row(ana)).resolves.toMatchObject({ certificateAvailable: true });
  });

  it("works before this year's record exists", async () => {
    const world = build({ noRecordsThisYear: true });

    await world.cases.close(admin, ana.id, clearance, NOW);

    expect(world.stored('ana-2026').clinical_status).toBe('COMPLIANT');
  });

  it('closes every open year together, each with its own notice and audit entry', async () => {
    const world = build({ positiveAgain: true });

    await expect(world.cases.close(admin, ana.id, clearance, NOW)).resolves.toMatchObject({ escalationsResolved: 2 });

    expect(world.stored('ana-2026').clinical_status).toBe('COMPLIANT');
    expect(world.stored('ana-2027')).toMatchObject({ clinical_status: 'COMPLIANT', status: 'COMPLIANT' });
    expect(Object.fromEntries(world.closures().map((e) => [e.compliance_record_id, e.message]))).toEqual({
      'ana-2027': 'Your clinical follow-up is complete. Your annual TB clearance is now recorded as cleared.',
      'ana-2026': 'Your clinical follow-up from 2026 is complete.',
    });
    expect(world.log).toHaveBeenCalledTimes(2);
    // Each year's lead time is measured from that year's own first approval.
    expect(world.stored('ana-2026').lead_time_days).toBe(25);
    expect(world.stored('ana-2027').lead_time_days).toBe(178);
  });

  it('judges the clearance date against the newest positive exam of any open year', async () => {
    const world = build({ positiveAgain: true });

    await expect(world.cases.close(admin, ana.id, { ...clearance, clearanceDate: '2027-01-02' }, NOW)).rejects.toThrow('taken 2027-01-03');

    expect(world.stored('ana-2026').clinical_status).toBe('CRITICAL');
    expect(world.stored('ana-2027').clinical_status).toBe('CRITICAL');
  });

  it('says there is nothing to close once it has been closed', async () => {
    const world = build();
    await world.cases.close(admin, ana.id, clearance, NOW);

    await expect(world.cases.close(admin, ana.id, clearance, NOW)).rejects.toMatchObject({ status: 409 });
  });
});
