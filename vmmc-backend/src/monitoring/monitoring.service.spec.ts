import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ChainResult, createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { ImmunizationsService } from '../tracking/immunizations.service';
import { PepLogsService } from '../tracking/pep-logs.service';
import { EventClassifierService } from './event-classifier.service';
import { MonitoringService } from './monitoring.service';

const RECORD = { id: 'record-1', employee_id: 'staff-1', cycle_year: 2026, birthday_date: '2026-06-15', window_open_date: '2026-06-01', due_date: '2026-06-30', status: 'PENDING', clinical_status: 'PENDING' };

/** A row of the "left out of the exam scan" query: an administrator, or anyone who is not active. */
const admin = (id: string) => ({ id, role: 'ADMIN', employment_status: 'ACTIVE' });
const inactive = (id: string, role = 'STAFF') => ({ id, role, employment_status: 'INACTIVE' });

function build(chain: ChainResult[], overdue: { pep?: unknown[]; doses?: unknown[] } = {}) {
  const { client, calls } = createSupabaseClientMock(chain);
  const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
  const ensureCurrentCycleRecords = jest.fn().mockResolvedValue(undefined);
  const complianceRecordService = { ensureCurrentCycleRecords } as unknown as ComplianceRecordService;
  const classify = jest.fn().mockResolvedValue([]);
  const classifyPepFollowUp = jest.fn().mockResolvedValue(true);
  const classifyImmunizationOverdue = jest.fn().mockResolvedValue(true);
  const eventClassifier = { classify, classifyPepFollowUp, classifyImmunizationOverdue } as unknown as EventClassifierService;
  const pepLogs = { findOverdueFollowUps: jest.fn().mockResolvedValue(overdue.pep ?? []) } as unknown as PepLogsService;
  const immunizations = { findOverdueDoses: jest.fn().mockResolvedValue(overdue.doses ?? []) } as unknown as ImmunizationsService;
  const service = new MonitoringService(supabaseService, complianceRecordService, eventClassifier, pepLogs, immunizations);
  return { service, client, calls, classify, classifyPepFollowUp, classifyImmunizationOverdue, ensureCurrentCycleRecords };
}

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

  it("still watches an administrator's overdue exposure follow-up and overdue vaccine dose: only the exam is waived", async () => {
    // An exposure can happen to anyone in the building, so a missed follow-up must still raise its alert.
    const pepLog = { id: 'pep-1', employee_id: 'admin-1' };
    const dose = { id: 'dose-1', employee_id: 'admin-1' };
    const { service, classifyPepFollowUp, classifyImmunizationOverdue } = build(
      [{ data: [admin('admin-1')], error: null }, { data: [], error: null }],
      { pep: [pepLog], doses: [dose] },
    );

    await service.runScan();

    expect(classifyPepFollowUp).toHaveBeenCalledWith(pepLog);
    expect(classifyImmunizationOverdue).toHaveBeenCalledWith(dose);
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

    expect(ensureCurrentCycleRecords).toHaveBeenCalledWith(undefined, { force: true });
  });
});
