import { Logger } from '@nestjs/common';
import type { AuditService } from '../audit/audit.service';
import type { EmployeeContext } from '../auth/types/role';
import type { SlaSettingsService } from '../compliance/sla-settings.service';
import { EscalationsService } from '../escalations/escalations.service';
import type { NotificationDispatcherService } from '../notifications/notification-dispatcher.service';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { ClinicalCaseService } from './clinical-case.service';
import { CloseCriticalCaseDto } from './dto/close-critical-case.dto';
import { EventClassifierService } from './event-classifier.service';
import type { ComplianceRecordRow } from './types';

/**
 * Closing a Critical case: the administrator records the physician's clearance, and the person counts as cleared.
 * Runs the real service, classifier and escalation service over the in-memory database, so what is checked is the rows
 * they leave behind. Only the notification fan-out and the audit writer are stand-ins, so what they were asked to do can
 * be read back.
 */

// 20 June 2026, noon in Manila. The record's deadline is 30 June, so the case is closed before it.
const NOW = new Date('2026-06-20T04:00:00.000Z');

const as = (id: string, role: EmployeeContext['role']) =>
  ({ id, role }) as EmployeeContext;
const admin = as('emp-admin', 'ADMIN');

const dto = (
  over: Partial<CloseCriticalCaseDto> = {},
): CloseCriticalCaseDto => ({
  physicianName: 'Dr. Elena Cruz',
  clearanceDate: '2026-06-19',
  note: 'Ref 2026-0412',
  ...over,
});

interface WorldOptions {
  status?: ComplianceRecordRow['status'];
  firstApprovedAt?: string;
  examDate?: string | null;
}

function build(options: WorldOptions = {}) {
  const db = new InMemoryDatabase();
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
  const handleEvent = jest.fn().mockResolvedValue(undefined);
  const classifier = new EventClassifierService(
    supabase,
    { handleEvent } as unknown as NotificationDispatcherService,
    {} as SlaSettingsService,
  );
  const escalations = new EscalationsService(supabase);
  const log = jest.fn().mockResolvedValue(undefined);
  const service = new ClinicalCaseService(supabase, classifier, escalations, {
    log,
  } as unknown as AuditService);

  db.seed('departments', {
    id: 'dept-onc',
    name: 'Oncology',
    code: 'ONC',
    unit_head_id: 'emp-head',
  });
  db.seed('sla_definitions', {
    id: 'sla-ape',
    name: 'APE',
    tracking_type: 'APE',
  });
  for (const [id, name, role] of [
    ['emp-ana', 'Ana Reyes', 'STAFF'],
    ['emp-head', 'Dr. Santos', 'UNIT_HEAD'],
    ['emp-admin', 'Dr. Lim', 'ADMIN'],
  ]) {
    db.seed('employees', {
      id,
      employee_id: `VMMC-${id}`,
      full_name: name,
      email: `${id}@example.test`,
      role,
      department_id: 'dept-onc',
      birth_date: '1990-06-20',
    });
  }

  const status = options.status ?? 'NON_COMPLIANT';
  db.seed('compliance_records', {
    id: 'rec-ana',
    employee_id: 'emp-ana',
    sla_definition_id: 'sla-ape',
    cycle_year: 2026,
    birthday_date: '2026-06-20',
    window_open_date: '2026-06-06',
    due_date: '2026-06-30',
    status,
    clinical_status: 'CRITICAL',
    approved_document_id: 'doc-pos',
    ...(status === 'COMPLIANT'
      ? {
          cleared_at: '2026-06-11T00:00:00.000Z',
          lead_time_days: 19,
        }
      : {}),
  });
  db.seed('documents', {
    id: 'doc-pos',
    employee_id: 'emp-ana',
    compliance_record_id: 'rec-ana',
    storage_path: 'p',
    file_type: 'application/pdf',
    file_size_bytes: 1,
    doc_type: 'APE',
    cxr_result: 'INFILTRATE',
    genexpert_result: 'NOT_APPLICABLE',
    exam_date: options.examDate === undefined ? '2026-06-05' : options.examDate,
    review_status: 'APPROVED',
    reviewed_by: 'emp-admin',
    reviewed_at: options.firstApprovedAt ?? '2026-06-10T08:00:00.000Z',
  });
  // The clinical alert raised when the positive result was approved, and the escalation that opened for it.
  const alert = db.seed('events', {
    id: 'evt-alert',
    employee_id: 'emp-ana',
    compliance_record_id: 'rec-ana',
    event_type: 'EXCEPTION',
    event_subtype: 'CLINICAL_ALERT',
    severity: 2,
    message: 'Approved result is positive.',
    payload: { sourceId: 'doc-pos', sourceIds: ['doc-pos'] },
    detected_at: '2026-06-10T08:00:05.000Z',
  });
  db.seed('escalations', {
    id: 'esc-alert',
    event_id: alert.id,
    employee_id: 'emp-ana',
    escalated_to_id: 'emp-head',
  });
  return { db, service, classifier, escalations, handleEvent, log };
}

const record = (db: InMemoryDatabase) =>
  db.all('compliance_records').find((r) => r.id === 'rec-ana')!;
const closures = (db: InMemoryDatabase) =>
  db.all('events').filter((e) => e.event_subtype === 'CRITICAL_CASE_CLOSED');

beforeEach(() => {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'nextTick',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'hrtime',
      'performance',
    ],
  });
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('ClinicalCaseService.close: the physician has cleared the person', () => {
  it('clears the record: no longer critical, cleared as of now, lead time from when the result was first approved', async () => {
    const { db, service } = build();

    const result = await service.close(admin, 'emp-ana', dto(), NOW);

    expect(result).toEqual({
      closedAt: NOW.toISOString(),
      escalationsResolved: 1,
    });
    expect(record(db)).toMatchObject({
      clinical_status: 'COMPLIANT',
      status: 'COMPLIANT',
      cleared_at: NOW.toISOString(),
      // Due 30 June, first approved 10 June: 20 calendar days before the deadline, as the normal route measures it. (It
      // read 19 while the two were compared as moments in time, which dropped a day for any approval after 8 a.m. Manila.)
      lead_time_days: 20,
    });
  });

  it('decides which notice is for this year by the year in Manila, not the year on the server', async () => {
    const { db, service } = build();
    db.seed('compliance_records', {
      id: 'rec-ana-2027',
      employee_id: 'emp-ana',
      sla_definition_id: 'sla-ape',
      cycle_year: 2027,
      birthday_date: '2027-06-20',
      window_open_date: '2027-06-06',
      due_date: '2027-06-30',
      status: 'NON_COMPLIANT',
      clinical_status: 'CRITICAL',
    });

    // 00:30 on 1 January in Manila is still 31 December in UTC.
    await service.close(
      admin,
      'emp-ana',
      dto({ clearanceDate: '2027-01-01' }),
      new Date('2026-12-31T16:30:00.000Z'),
    );

    expect(
      Object.fromEntries(
        closures(db).map((e) => [e.compliance_record_id, e.message]),
      ),
    ).toEqual({
      'rec-ana-2027':
        'Your clinical follow-up is complete. Your annual TB clearance is now recorded as cleared.',
      'rec-ana': 'Your clinical follow-up from 2026 is complete.',
    });
  });

  it('records the physician, the day, the note and who recorded it, as an event the person is told about', async () => {
    const { db, service, handleEvent } = build();

    await service.close(admin, 'emp-ana', dto(), NOW);

    const [event] = closures(db);
    expect(event).toMatchObject({
      employee_id: 'emp-ana',
      compliance_record_id: 'rec-ana',
      event_type: 'INFORMATIONAL',
      payload: {
        physicianName: 'Dr. Elena Cruz',
        clearanceDate: '2026-06-19',
        note: 'Ref 2026-0412',
        recordedById: 'emp-admin',
      },
    });
    // The message is what the person reads in the bell: no clinical detail, and nothing about the note.
    expect(String(event.message)).toBe(
      'Your clinical follow-up is complete. Your annual TB clearance is now recorded as cleared.',
    );
    expect(handleEvent).toHaveBeenCalledTimes(1);
    expect(handleEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        id: event.id,
        employee_id: 'emp-ana',
        event_type: 'INFORMATIONAL',
        event_subtype: 'CRITICAL_CASE_CLOSED',
      }),
    );
  });

  it('writes the audit trail entry, with before and after', async () => {
    const { service, log } = build();

    await service.close(admin, 'emp-ana', dto(), NOW);

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({
      actorId: 'emp-admin',
      action: 'CRITICAL_CASE_CLOSED',
      entityType: 'compliance-record',
      entityId: 'rec-ana',
      before: { clinicalStatus: 'CRITICAL', status: 'NON_COMPLIANT' },
      after: {
        clinicalStatus: 'COMPLIANT',
        physicianName: 'Dr. Elena Cruz',
        clearanceDate: '2026-06-19',
        note: 'Ref 2026-0412',
        escalationsResolved: 1,
      },
    });
  });

  it('trims the note and records none when it is blank', async () => {
    const { db, service } = build();

    await service.close(admin, 'emp-ana', dto({ note: '   ' }), NOW);

    expect(closures(db)[0].payload).toMatchObject({ note: null });
  });

  it('keeps the date and lead time of someone already cleared by an earlier negative result', async () => {
    const { db, service } = build({ status: 'COMPLIANT' });

    await service.close(admin, 'emp-ana', dto(), NOW);

    expect(record(db)).toMatchObject({
      clinical_status: 'COMPLIANT',
      status: 'COMPLIANT',
      cleared_at: '2026-06-11T00:00:00.000Z',
      lead_time_days: 19,
    });
  });

  it('records a late clearance as a negative lead time when the result was first approved after the deadline', async () => {
    const { db, service } = build({
      status: 'OVERDUE',
      firstApprovedAt: '2026-07-02T08:00:00.000Z',
      examDate: '2026-07-01',
    });
    const later = new Date('2026-07-10T04:00:00.000Z');
    jest.setSystemTime(later);

    await service.close(
      admin,
      'emp-ana',
      dto({ clearanceDate: '2026-07-09' }),
      later,
    );

    expect(record(db).status).toBe('COMPLIANT');
    expect(Number(record(db).lead_time_days)).toBeLessThan(0);
  });
});

describe('ClinicalCaseService.close: the open clinical-alert escalation', () => {
  it('is resolved, whether it was still open or already acknowledged, and a missed-deadline escalation of the same record is not', async () => {
    const { db, service } = build();
    const second = db.seed('events', {
      id: 'evt-alert-2',
      employee_id: 'emp-ana',
      compliance_record_id: 'rec-ana',
      event_type: 'EXCEPTION',
      event_subtype: 'CLINICAL_ALERT',
      severity: 2,
      message: 'Second positive result.',
    });
    db.seed('escalations', {
      id: 'esc-alert-2',
      event_id: second.id,
      employee_id: 'emp-ana',
      escalated_to_id: 'emp-head',
      status: 'ACKNOWLEDGED',
      acknowledged_at: '2026-06-11T00:00:00.000Z',
    });
    const breach = db.seed('events', {
      id: 'evt-breach',
      employee_id: 'emp-ana',
      compliance_record_id: 'rec-ana',
      event_type: 'EXCEPTION',
      event_subtype: 'SLA_BREACH',
      severity: 2,
      message: 'Deadline passed.',
    });
    db.seed('escalations', {
      id: 'esc-breach',
      event_id: breach.id,
      employee_id: 'emp-ana',
      escalated_to_id: 'emp-head',
    });

    const result = await service.close(admin, 'emp-ana', dto(), NOW);

    expect(result.escalationsResolved).toBe(2);
    const byId = Object.fromEntries(
      db.all('escalations').map((e) => [e.id as string, e]),
    );
    expect(byId['esc-alert']).toMatchObject({
      status: 'RESOLVED',
      resolved_at: NOW.toISOString(),
    });
    expect(byId['esc-alert-2']).toMatchObject({
      status: 'RESOLVED',
      // Acknowledging is the head's own act and is left as it was.
      acknowledged_at: '2026-06-11T00:00:00.000Z',
    });
    expect(byId['esc-breach']).toMatchObject({
      status: 'OPEN',
      resolved_at: null,
    });
  });

  it('is left alone if it was already resolved', async () => {
    const { db, service } = build();
    await db.client
      .from('escalations')
      .update({ status: 'RESOLVED', resolved_at: '2026-06-12T00:00:00.000Z' })
      .eq('id', 'esc-alert');

    const result = await service.close(admin, 'emp-ana', dto(), NOW);

    expect(result.escalationsResolved).toBe(0);
    expect(db.all('escalations')[0].resolved_at).toBe(
      '2026-06-12T00:00:00.000Z',
    );
  });

  it('failing to resolve it does not undo or fail the closure', async () => {
    const { db, service, escalations } = build();
    jest
      .spyOn(escalations, 'resolveForRecord')
      .mockRejectedValue(new Error('database blip'));

    const result = await service.close(admin, 'emp-ana', dto(), NOW);

    expect(result.escalationsResolved).toBe(0);
    expect(record(db).clinical_status).toBe('COMPLIANT');
    expect(closures(db)).toHaveLength(1);
  });
});

describe('ClinicalCaseService.close: refusals change nothing', () => {
  const untouched = (
    db: InMemoryDatabase,
    handleEvent: jest.Mock,
    log: jest.Mock,
  ) => {
    expect(record(db)).toMatchObject({
      clinical_status: 'CRITICAL',
      status: 'NON_COMPLIANT',
      cleared_at: null,
    });
    expect(closures(db)).toHaveLength(0);
    expect(db.all('escalations')[0].status).toBe('OPEN');
    expect(handleEvent).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  };

  it.each([
    ['a unit head', as('emp-head', 'UNIT_HEAD')],
    ['a staff member', as('emp-ana', 'STAFF')],
  ])('%s cannot close a case', async (_label, who) => {
    const { db, service, handleEvent, log } = build();

    await expect(
      service.close(who, 'emp-ana', dto(), NOW),
    ).rejects.toMatchObject({ status: 403 });

    untouched(db, handleEvent, log);
  });

  it('an administrator cannot close their own case', async () => {
    const { db, service, handleEvent, log } = build();

    await expect(
      service.close(admin, 'emp-admin', dto(), NOW),
    ).rejects.toMatchObject({ status: 403 });

    untouched(db, handleEvent, log);
  });

  it('refuses a clearance date in the future (judged by the Manila day)', async () => {
    const { db, service, handleEvent, log } = build();

    await expect(
      service.close(
        admin,
        'emp-ana',
        dto({ clearanceDate: '2026-06-21' }),
        NOW,
      ),
    ).rejects.toMatchObject({ status: 400 });
    untouched(db, handleEvent, log);

    // 5 a.m. on the 21st in Manila is still the 20th in UTC: the 21st is today there, so it is allowed.
    const earlyManila = new Date('2026-06-20T21:00:00.000Z');
    jest.setSystemTime(earlyManila);
    await expect(
      service.close(
        admin,
        'emp-ana',
        dto({ clearanceDate: '2026-06-21' }),
        earlyManila,
      ),
    ).resolves.toBeDefined();
  });

  it('refuses a clearance date before the exam that found the result', async () => {
    const { db, service, handleEvent, log } = build();

    await expect(
      service.close(
        admin,
        'emp-ana',
        dto({ clearanceDate: '2026-06-04' }),
        NOW,
      ),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('2026-06-05') as string,
    });

    untouched(db, handleEvent, log);
  });

  it('accepts the day of the exam itself, and any day when the exam has no date on file', async () => {
    const same = build();
    await expect(
      same.service.close(
        admin,
        'emp-ana',
        dto({ clearanceDate: '2026-06-05' }),
        NOW,
      ),
    ).resolves.toBeDefined();

    const undated = build({ examDate: null });
    await expect(
      undated.service.close(
        admin,
        'emp-ana',
        dto({ clearanceDate: '2026-01-02' }),
        NOW,
      ),
    ).resolves.toBeDefined();
  });

  describe('which exams the clearance date is judged against', () => {
    const extraExam = (db: InMemoryDatabase, over: Record<string, unknown>) =>
      db.seed('documents', {
        employee_id: 'emp-ana',
        compliance_record_id: 'rec-ana',
        storage_path: 'p',
        file_type: 'application/pdf',
        file_size_bytes: 1,
        doc_type: 'APE',
        ...over,
      });

    it('only the positive exam counts: a later clean exam does not push the earliest allowed day back', async () => {
      const { db, service } = build();
      // A repeat X-ray taken on the 18th came back clear and was approved. The physician's clearance on the 10th still
      // follows the exam that found the result (the 5th).
      extraExam(db, {
        id: 'doc-clear',
        cxr_result: 'CLEARED',
        genexpert_result: 'NOT_DETECTED',
        exam_date: '2026-06-18',
        review_status: 'APPROVED',
        reviewed_by: 'emp-admin',
        reviewed_at: '2026-06-19T08:00:00.000Z',
      });

      await expect(
        service.close(
          admin,
          'emp-ana',
          dto({ clearanceDate: '2026-06-10' }),
          NOW,
        ),
      ).resolves.toBeDefined();
    });

    it('only an approved exam counts: a positive upload still waiting for review is not the exam that found the result', async () => {
      const { db, service } = build();
      extraExam(db, {
        id: 'doc-waiting',
        cxr_result: 'INFILTRATE',
        genexpert_result: 'NOT_APPLICABLE',
        exam_date: '2026-06-18',
        review_status: 'PENDING',
      });

      await expect(
        service.close(
          admin,
          'emp-ana',
          dto({ clearanceDate: '2026-06-10' }),
          NOW,
        ),
      ).resolves.toBeDefined();
    });
  });

  it('404s for a person with no record this year', async () => {
    const { service } = build();

    await expect(
      service.close(admin, 'emp-head', dto(), NOW),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses when the exams cannot be read, rather than skipping the date rule', async () => {
    const { db, service, handleEvent, log } = build();
    const from = db.client.from.bind(db.client);
    jest.spyOn(db.client, 'from').mockImplementation((table: string) => {
      const query = from(table);
      if (table === 'documents') {
        jest
          .spyOn(query, 'then')
          .mockImplementation(((resolve: (value: unknown) => unknown) =>
            Promise.resolve({
              data: null,
              error: { message: 'db down' },
            }).then(resolve)) as never);
      }
      return query;
    });

    await expect(
      service.close(admin, 'emp-ana', dto(), NOW),
    ).rejects.toMatchObject({ message: 'db down' });

    untouched(db, handleEvent, log);
  });

  it('409s when another administrator closed the case between the check and the update, and then does nothing more', async () => {
    const { db, service, classifier, handleEvent, log } = build();
    jest.spyOn(classifier, 'closeCriticalCase').mockResolvedValue(false);

    await expect(
      service.close(admin, 'emp-ana', dto(), NOW),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('closed a moment ago') as string,
    });

    // Whoever won the race does the follow-through; this request touches nothing.
    expect(db.all('escalations')[0].status).toBe('OPEN');
    expect(handleEvent).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('409s when the person has no open case, and a second close of the same case changes nothing more', async () => {
    const { db, service, handleEvent, log } = build();
    await service.close(admin, 'emp-ana', dto(), NOW);

    await expect(
      service.close(
        admin,
        'emp-ana',
        dto({ physicianName: 'Dr. Someone Else' }),
        NOW,
      ),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('no open critical case') as string,
    });

    expect(closures(db)).toHaveLength(1);
    expect(closures(db)[0].payload).toMatchObject({
      physicianName: 'Dr. Elena Cruz',
    });
    expect(handleEvent).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('409s for a person who was never critical', async () => {
    const { db, service } = build();
    await db.client
      .from('compliance_records')
      .update({ clinical_status: 'COMPLIANT' })
      .eq('id', 'rec-ana');

    await expect(
      service.close(admin, 'emp-ana', dto(), NOW),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('no open critical case') as string,
    });
  });
});

describe('EventClassifierService.closeCriticalCase: two administrators at the same moment', () => {
  it('lets only one win, and sends and records the closure once', async () => {
    const { db, classifier, handleEvent } = build();
    const row = db.all(
      'compliance_records',
    )[0] as unknown as ComplianceRecordRow;
    const closure = {
      physicianName: 'Dr. Elena Cruz',
      clearanceDate: '2026-06-19',
      note: null,
      recordedById: 'emp-admin',
    };

    // Both read the record while it was still critical, then both try to close it.
    const results = await Promise.all([
      classifier.closeCriticalCase(row, closure, null, NOW),
      classifier.closeCriticalCase(row, closure, null, NOW),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(closures(db)).toHaveLength(1);
    expect(handleEvent).toHaveBeenCalledTimes(1);
  });
});

describe('after a case is closed', () => {
  it('a later scan does not raise the same alert again or make the person critical', async () => {
    const { db, service, classifier, handleEvent } = build();
    await service.close(admin, 'emp-ana', dto(), NOW);
    handleEvent.mockClear();
    const closed = record(db) as unknown as ComplianceRecordRow;

    const emitted = await classifier.classify(closed, NOW);

    expect(emitted).toEqual([]);
    expect(record(db).clinical_status).toBe('COMPLIANT');
    expect(handleEvent).not.toHaveBeenCalled();
  });

  it('a new positive result makes them critical again with a new alert, and that case can be closed in turn', async () => {
    const { db, service, classifier } = build();
    await service.close(admin, 'emp-ana', dto(), NOW);

    db.seed('documents', {
      id: 'doc-pos-2',
      employee_id: 'emp-ana',
      compliance_record_id: 'rec-ana',
      storage_path: 'p2',
      file_type: 'application/pdf',
      file_size_bytes: 1,
      doc_type: 'APE',
      cxr_result: 'NOT_APPLICABLE',
      genexpert_result: 'DETECTED',
      exam_date: '2026-06-18',
      review_status: 'APPROVED',
      reviewed_by: 'emp-admin',
      reviewed_at: '2026-06-20T01:00:00.000Z',
    });
    const emitted = await classifier.classify(
      record(db) as unknown as ComplianceRecordRow,
      NOW,
    );

    expect(emitted).toEqual(['CLINICAL_ALERT']);
    expect(record(db).clinical_status).toBe('CRITICAL');

    await service.close(
      admin,
      'emp-ana',
      dto({ physicianName: 'Dr. Ramon Uy', clearanceDate: '2026-06-20' }),
      NOW,
    );

    expect(closures(db)).toHaveLength(2);
    expect(closures(db)[1].payload).toMatchObject({
      physicianName: 'Dr. Ramon Uy',
    });
    expect(record(db).clinical_status).toBe('COMPLIANT');
  });
});
