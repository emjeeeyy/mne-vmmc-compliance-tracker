import { Logger } from '@nestjs/common';
import { ApeSlaSettings, DEFAULT_APE_SLA_SETTINGS, SlaSettingsService } from '../compliance/sla-settings.service';
import { NotificationDispatcherService } from '../notifications/notification-dispatcher.service';
import { SupabaseService } from '../supabase/supabase.service';
import { createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { EventClassifierService, HEPB_TITER_APPROVED_MESSAGE, immunizationApprovedMessage, HEPB_TITER_FOLLOW_UP_MESSAGE, THREE_MONTH_NOTICE_MESSAGE } from './event-classifier.service';
import { ComplianceRecordRow } from './types';

function makeRecord(overrides: Partial<ComplianceRecordRow> = {}): ComplianceRecordRow {
  return {
    id: 'record-1',
    employee_id: 'employee-1',
    cycle_year: 2026,
    birthday_date: '2026-06-15',
    window_open_date: '2026-06-01',
    due_date: '2026-06-30',
    status: 'PENDING',
    clinical_status: 'PENDING',
    ...overrides,
  };
}

const EVENT_ROW = {
  id: 'event-1',
  employee_id: 'employee-1',
  compliance_record_id: 'record-1',
  event_type: 'INFORMATIONAL',
  event_subtype: 'WHATEVER',
  severity: 0,
  message: 'x',
  detected_at: new Date().toISOString(),
};

const APPROVED_NEGATIVE = { id: 'doc-1', cxr_result: 'CLEARED', genexpert_result: 'NOT_DETECTED', reviewed_at: '2026-06-09T00:00:00Z' };

function slaSettings(over: Partial<ApeSlaSettings> = {}) {
  return { getApe: jest.fn().mockResolvedValue({ ...DEFAULT_APE_SLA_SETTINGS, ...over }) } as unknown as SlaSettingsService;
}

function buildClassifier(chainResults: { data: unknown; error: unknown }[], sla: Partial<ApeSlaSettings> = {}) {
  const { client, calls } = createSupabaseClientMock(chainResults);
  const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
  const notificationDispatcherService = { handleEvent: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationDispatcherService;
  const classifier = new EventClassifierService(supabaseService, notificationDispatcherService, slaSettings(sla));
  return { classifier, calls, notificationDispatcherService };
}

describe('EventClassifierService.classify', () => {
  it('for an already-COMPLIANT record with nothing positive: reads only, emits and writes nothing, no deadline logic', async () => {
    const { classifier, calls, notificationDispatcherService } = buildClassifier([
      { data: [], error: null }, // existingEvents
      { data: [APPROVED_NEGATIVE], error: null }, // approved documents: one negative
    ]);
    const emitted = await classifier.classify(makeRecord({ status: 'COMPLIANT' }), new Date('2026-07-10')); // even past the deadline
    expect(emitted).toEqual([]);
    expect(calls).toEqual(['events', 'documents']);
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it('says nothing before the person\'s window opens, even on the very first scan of a record', async () => {
    // Real bug this guards: the first pass used to emit WINDOW_OPENED ("your annual clearance window is now open")
    // for every record, so everyone was told their window was open on the first scan of the year, whatever their
    // real window date was. A November birthday got it in January.
    const { classifier, calls, notificationDispatcherService } = buildClassifier([
      { data: [], error: null }, // existingEvents (none yet: this is the first pass)
      { data: null, error: null }, // approvedDoc (none)
      // today (May 20) is before window_open_date (Jun 1) -> no timeline event either
    ]);
    const emitted = await classifier.classify(makeRecord(), new Date('2026-05-20'));
    expect(emitted).toEqual([]);
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
    expect(calls).toEqual(['events', 'documents']); // only reads: nothing was inserted
  });

  it('on the first scan after the window has opened, sends just the first reminder (no separate "window open" notice)', async () => {
    const { classifier, notificationDispatcherService } = buildClassifier([
      { data: [], error: null }, // existingEvents (none yet)
      { data: null, error: null }, // approvedDoc (none)
      { data: null, error: null }, // compliance_records update -> NON_COMPLIANT
      { data: [], error: null }, // their submitted files: none
      { data: EVENT_ROW, error: null }, // emit(FIRST_REMINDER)
    ]);
    const emitted = await classifier.classify(makeRecord(), new Date('2026-06-02')); // window opened Jun 1, birthday Jun 15
    expect(emitted).toEqual(['FIRST_REMINDER']);
    expect(notificationDispatcherService.handleEvent).toHaveBeenCalledTimes(1);
  });

  it('emits FIRST_REMINDER once the window has opened, and sets status to NON_COMPLIANT', async () => {
    const { classifier } = buildClassifier([
      { data: [{ event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' }], error: null },
      { data: null, error: null }, // approvedDoc
      { data: null, error: null }, // compliance_records update -> NON_COMPLIANT
      { data: [], error: null }, // their submitted files: none
      { data: EVENT_ROW, error: null }, // emit(FIRST_REMINDER)
    ]);
    const emitted = await classifier.classify(makeRecord(), new Date('2026-06-10')); // window open, before birthday
    expect(emitted).toEqual(['FIRST_REMINDER']);
  });

  it('emits BIRTHDAY_DUE (Warning) on/after the birthday with no submission', async () => {
    const { classifier } = buildClassifier([
      { data: [{ event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' }], error: null },
      { data: null, error: null },
      { data: null, error: null }, // update -> NON_COMPLIANT
      { data: [], error: null }, // their submitted files: none
      { data: EVENT_ROW, error: null }, // emit(BIRTHDAY_DUE)
    ]);
    const emitted = await classifier.classify(makeRecord(), new Date('2026-06-15')); // exactly the birthday
    expect(emitted).toEqual(['BIRTHDAY_DUE']);
  });

  it('emits SLA_BREACH (Exception) once the birth-month deadline has passed with no clearance', async () => {
    const { classifier } = buildClassifier([
      { data: [{ event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' }], error: null },
      { data: null, error: null }, // approvedDoc
      { data: null, error: null }, // update -> OVERDUE
      { data: EVENT_ROW, error: null }, // emit(SLA_BREACH)
    ]);
    const emitted = await classifier.classify(makeRecord(), new Date('2026-07-05')); // past due_date (Jun 30)
    expect(emitted).toEqual(['SLA_BREACH']);
  });

  it('emits CLINICAL_ALERT (Exception) for a positive approved result, and no "please submit" reminder alongside it', async () => {
    // This test used to expect FIRST_REMINDER here too ("the clinical and timeline dimensions are independent"). That was
    // the bug: the person HAS submitted and been approved, so a reminder to submit is false. Reminders run until an approval
    // is recorded (the business rule), and a positive result is an approval.
    const { classifier, calls } = buildClassifier([
      { data: [{ event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' }], error: null },
      { data: [{ id: 'doc-1', cxr_result: 'INFILTRATE', genexpert_result: 'NOT_DETECTED', reviewed_at: '2026-06-09T00:00:00Z' }], error: null }, // one positive approved document
      { data: null, error: null }, // compliance_records update -> clinical_status CRITICAL
      { data: EVENT_ROW, error: null }, // emit(CLINICAL_ALERT)
    ]);
    const emitted = await classifier.classify(makeRecord(), new Date('2026-06-10'));
    expect(emitted).toEqual(['CLINICAL_ALERT']);
    expect(calls).toEqual(['events', 'documents', 'compliance_records', 'events']); // no NON_COMPLIANT update, no reminder
  });

  describe('after a positive result is approved, the deadline timeline stops (it used to keep nagging)', () => {
    // Real bug (4 Dec 2026 data check): 4 people with an approved positive result were still sent weekly "your clearance is
    // still pending" reminders, then an overdue breach and an escalation saying "no approved clearance" (12 messages).
    const POSITIVE = { id: 'doc-1', cxr_result: 'NOT_APPLICABLE', genexpert_result: 'DETECTED', reviewed_at: '2026-06-09T00:00:00Z' };
    const ALREADY_ALERTED = { event_subtype: 'CLINICAL_ALERT', detected_at: '2026-06-09T00:00:10Z', payload: { sourceId: 'doc-1', sourceIds: ['doc-1'] } };

    it('after the deadline: no overdue breach, no status change to OVERDUE, no escalation', async () => {
      const { classifier, calls, notificationDispatcherService } = buildClassifier([
        { data: [ALREADY_ALERTED], error: null },
        { data: [POSITIVE], error: null },
      ]);
      const emitted = await classifier.classify(makeRecord({ status: 'NON_COMPLIANT', clinical_status: 'CRITICAL' }), new Date('2026-07-05'));
      expect(emitted).toEqual([]);
      expect(calls).toEqual(['events', 'documents']); // read only
      expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
    });

    it('three months after the birthday: no three-month notice', async () => {
      const { classifier, calls } = buildClassifier([
        { data: [ALREADY_ALERTED, { event_subtype: 'SLA_BREACH', detected_at: '2026-07-01T00:00:00Z' }], error: null },
        { data: [POSITIVE], error: null },
      ]);
      const emitted = await classifier.classify(makeRecord({ status: 'OVERDUE', clinical_status: 'CRITICAL' }), new Date('2026-09-20'));
      expect(emitted).toEqual([]);
      expect(calls).toEqual(['events', 'documents']);
    });

    it('after the birthday, weeks later: no weekly reminder', async () => {
      const { classifier, calls } = buildClassifier([
        { data: [ALREADY_ALERTED, { event_subtype: 'BIRTHDAY_DUE', detected_at: '2026-06-15T00:00:00Z' }], error: null },
        { data: [POSITIVE], error: null },
      ]);
      const emitted = await classifier.classify(makeRecord({ status: 'NON_COMPLIANT', clinical_status: 'CRITICAL' }), new Date('2026-06-29'));
      expect(emitted).toEqual([]);
      expect(calls).toEqual(['events', 'documents']);
    });

    it('a positive result approved only AFTER the birth month ended still records the missed deadline, once', async () => {
      // The on-time rate (the 95% target) must count a late submission as late, even though reminders stop.
      const LATE_POSITIVE = { ...POSITIVE, reviewed_at: '2026-07-03T00:00:00Z' }; // due 2026-06-30
      const { classifier, calls } = buildClassifier([
        { data: [{ ...ALREADY_ALERTED, detected_at: '2026-07-03T00:00:10Z' }], error: null },
        { data: [LATE_POSITIVE], error: null },
        { data: null, error: null }, // compliance_records update -> OVERDUE
        { data: EVENT_ROW, error: null }, // emit(SLA_BREACH)
      ]);
      const emitted = await classifier.classify(makeRecord({ status: 'NON_COMPLIANT', clinical_status: 'CRITICAL' }), new Date('2026-07-03T12:00:00Z'));
      expect(emitted).toEqual(['SLA_BREACH']);
      expect(calls).toEqual(['events', 'documents', 'compliance_records', 'events']);
    });

    it('and does not record that breach a second time on the next scan', async () => {
      const LATE_POSITIVE = { ...POSITIVE, reviewed_at: '2026-07-03T00:00:00Z' };
      const { classifier, calls } = buildClassifier([
        { data: [ALREADY_ALERTED, { event_subtype: 'SLA_BREACH', detected_at: '2026-07-03T12:00:00Z' }], error: null },
        { data: [LATE_POSITIVE], error: null },
      ]);
      const emitted = await classifier.classify(makeRecord({ status: 'OVERDUE', clinical_status: 'CRITICAL' }), new Date('2026-10-01'));
      expect(emitted).toEqual([]); // no repeat breach, and no three-month notice either
      expect(calls).toEqual(['events', 'documents']);
    });

    it('a person with NO approved result still gets the full timeline, unchanged', async () => {
      const { classifier } = buildClassifier([
        { data: [{ event_subtype: 'BIRTHDAY_DUE', detected_at: '2026-06-15T00:00:00Z' }], error: null },
        { data: [], error: null }, // nothing approved
        { data: null, error: null }, // compliance_records update -> OVERDUE
        { data: EVENT_ROW, error: null }, // emit(SLA_BREACH)
      ]);
      const emitted = await classifier.classify(makeRecord({ status: 'NON_COMPLIANT' }), new Date('2026-07-05'));
      expect(emitted).toEqual(['SLA_BREACH']);
    });
  });

  it('emits CLEARANCE_RECORDED for a negative result and stops — no timeline event fires even if overdue', async () => {
    const dueDate = '2026-06-30';
    const today = new Date('2026-07-10'); // 10 days AFTER the deadline
    const { classifier } = buildClassifier([
      { data: [{ event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' }], error: null },
      { data: [APPROVED_NEGATIVE], error: null }, // negative approved document
      { data: null, error: null }, // compliance_records update -> COMPLIANT
      { data: EVENT_ROW, error: null }, // emit(CLEARANCE_RECORDED)
    ]);
    const emitted = await classifier.classify(makeRecord({ due_date: dueDate }), today);
    expect(emitted).toEqual(['CLEARANCE_RECORDED']);
  });

  it('computes lead_time_days as (due_date - today): positive when cleared early', async () => {
    const { client, calls } = createSupabaseClientMock([
      { data: [{ event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' }], error: null },
      { data: [APPROVED_NEGATIVE], error: null },
      { data: null, error: null },
      { data: EVENT_ROW, error: null },
    ]);
    const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
    const notificationDispatcherService = { handleEvent: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationDispatcherService;
    const classifier = new EventClassifierService(supabaseService, notificationDispatcherService, slaSettings());

    // due_date is June 30; clearing on June 20 is 10 days early -> lead_time_days should be 10.
    await classifier.classify(makeRecord({ due_date: '2026-06-30' }), new Date('2026-06-20'));

    // The 3rd .from() call in this sequence is the compliance_records update — inspect what
    // `.update()` was called with via the chain object returned for that call.
    const complianceRecordsChain = client.from.mock.results[2].value;
    const updateCallArg = complianceRecordsChain.update.mock.calls[0][0];
    expect(updateCallArg.lead_time_days).toBe(10);
    expect(calls[2]).toBe('compliance_records');
  });

  it('de-dupes: re-running classify() after every subtype already exists emits nothing and writes nothing', async () => {
    const existingEvents = [
      { event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' },
      { event_subtype: 'SLA_BREACH', detected_at: '2026-07-01T00:00:00Z' },
    ];
    const { classifier, calls } = buildClassifier([
      { data: existingEvents, error: null },
      { data: null, error: null }, // approvedDoc
    ]);
    const emitted = await classifier.classify(makeRecord(), new Date('2026-07-05'));
    expect(emitted).toEqual([]);
    expect(calls).toEqual(['events', 'documents']); // no compliance_records update, no events insert
  });

  it('sends WEEKLY_REMINDER once 7+ days have passed since the last reminder, and not before', async () => {
    const existingEvents = [
      { event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' },
      { event_subtype: 'BIRTHDAY_DUE', detected_at: '2026-06-15T00:00:00Z' },
    ];

    // 3 days later — too soon, no reminder.
    const tooSoon = buildClassifier([
      { data: existingEvents, error: null },
      { data: null, error: null },
    ]);
    const emittedTooSoon = await tooSoon.classifier.classify(makeRecord(), new Date('2026-06-18'));
    expect(emittedTooSoon).toEqual([]);

    // 8 days later — due for another reminder.
    const dueForReminder = buildClassifier([
      { data: existingEvents, error: null },
      { data: null, error: null },
      { data: [], error: null }, // their submitted files: none
      { data: EVENT_ROW, error: null }, // emit(WEEKLY_REMINDER)
    ]);
    const emitted = await dueForReminder.classifier.classify(makeRecord(), new Date('2026-06-23'));
    expect(emitted).toEqual(['WEEKLY_REMINDER']);
  });

  describe('the weekly reminder follows the stored APE SLA settings (it used to be a hard-coded 7 days)', () => {
    const afterBirthday = [
      { event_subtype: 'BIRTHDAY_DUE', detected_at: '2026-06-15T00:00:00Z' },
    ];

    it('a shorter stored gap sends the reminder sooner: 3 days fires on day 3, not on day 2', async () => {
      const day2 = buildClassifier([{ data: afterBirthday, error: null }, { data: null, error: null }], { weeklyReminderIntervalDays: 3 });
      expect(await day2.classifier.classify(makeRecord(), new Date('2026-06-17'))).toEqual([]);

      const day3 = buildClassifier(
        [{ data: afterBirthday, error: null }, { data: null, error: null }, { data: [], error: null }, { data: EVENT_ROW, error: null }],
        { weeklyReminderIntervalDays: 3 },
      );
      expect(await day3.classifier.classify(makeRecord(), new Date('2026-06-18'))).toEqual(['WEEKLY_REMINDER']);
    });

    it('a longer stored gap holds the reminder back: 14 days does not fire on day 8', async () => {
      const day8 = buildClassifier([{ data: afterBirthday, error: null }, { data: null, error: null }], { weeklyReminderIntervalDays: 14 });
      expect(await day8.classifier.classify(makeRecord(), new Date('2026-06-23'))).toEqual([]);
    });

    it('with the weekly reminder switched off nothing is sent, however long it has been', async () => {
      const off = buildClassifier([{ data: afterBirthday, error: null }, { data: null, error: null }], { weeklyReminderEnabled: false });
      expect(await off.classifier.classify(makeRecord(), new Date('2026-06-28'))).toEqual([]);
      expect(off.notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
    });

    it('switching it off does not stop the birthday-day notice', async () => {
      const { classifier } = buildClassifier(
        [
          { data: [], error: null },
          { data: null, error: null },
          { data: null, error: null }, // update -> NON_COMPLIANT
          { data: [], error: null }, // their submitted files: none
          { data: EVENT_ROW, error: null }, // emit(BIRTHDAY_DUE)
        ],
        { weeklyReminderEnabled: false },
      );
      expect(await classifier.classify(makeRecord(), new Date('2026-06-15'))).toEqual(['BIRTHDAY_DUE']);
    });
  });

  // The event keeps its old identifier (THREE_MONTH_HR_NOTICE, stored in the database), but the words a person reads name no office:
  // the admin role is just "the administrator", and the paper never mentions an HR office (HANDOFF row 93).
  it('the three-month notice asks for administrator follow-up and names no HR office', () => {
    expect(THREE_MONTH_NOTICE_MESSAGE).toContain('administrator follow-up required');
    expect(THREE_MONTH_NOTICE_MESSAGE).not.toMatch(/\bHR\b|human resources/i);
  });

  it('emits THREE_MONTH_HR_NOTICE once the employee is still non-compliant three months after birthday', async () => {
    const existingEvents = [
      { event_subtype: 'WINDOW_OPENED', detected_at: '2026-06-01T00:00:00Z' },
      { event_subtype: 'BIRTHDAY_DUE', detected_at: '2026-06-15T00:00:00Z' },
      { event_subtype: 'SLA_BREACH', detected_at: '2026-07-05T00:00:00Z' },
    ];

    const { classifier } = buildClassifier([
      { data: existingEvents, error: null },
      { data: null, error: null },
      { data: EVENT_ROW, error: null }, // emit(THREE_MONTH_HR_NOTICE)
    ]);

    const emitted = await classifier.classify(makeRecord(), new Date('2026-09-15'));
    expect(emitted).toEqual(['THREE_MONTH_HR_NOTICE']);
  });
});

describe('EventClassifierService — PEP / Immunization overdue classification', () => {
  it('classifyPepFollowUp emits once and is de-duped by payload.sourceId on a repeat scan', async () => {
    const pepLog = {
      id: 'pep-1',
      employee_id: 'employee-1',
      exposure_date: '2026-07-01',
      exposure_type: 'Needlestick injury',
      prophylaxis_status: 'PENDING',
      follow_up_date: '2026-07-15',
      notes: null,
    };

    const firstPass = buildClassifier([
      { data: null, error: null }, // hasSourceEvent -> not found
      { data: EVENT_ROW, error: null }, // emitOther insert
    ]);
    expect(await firstPass.classifier.classifyPepFollowUp(pepLog)).toBe(true);

    const secondPass = buildClassifier([
      { data: { id: 'event-existing' }, error: null }, // hasSourceEvent -> already exists
    ]);
    expect(await secondPass.classifier.classifyPepFollowUp(pepLog)).toBe(false);
    expect(secondPass.calls).toEqual(['events']); // no insert attempted
  });

  it('classifyImmunizationOverdue emits once and is de-duped the same way', async () => {
    const dose = {
      id: 'dose-1',
      employee_id: 'employee-1',
      vaccine_type: 'Hepatitis B',
      dose: 1,
      administered_date: '2026-04-01',
      next_due_date: '2026-07-01',
      quarter: 'Q2',
    };

    const firstPass = buildClassifier([
      { data: null, error: null },
      { data: EVENT_ROW, error: null },
    ]);
    expect(await firstPass.classifier.classifyImmunizationOverdue(dose)).toBe(true);

    const secondPass = buildClassifier([{ data: { id: 'event-existing' }, error: null }]);
    expect(await secondPass.classifier.classifyImmunizationOverdue(dose)).toBe(false);
  });
});

describe('EventClassifierService.sendManualReminder — admin "Send Reminder"', () => {
  it('records a MANUAL_REMINDER warning event and dispatches it (in-app + SMS + email via the dispatcher)', async () => {
    const { classifier, calls, notificationDispatcherService } = buildClassifier([
      { data: makeRecord({ status: 'OVERDUE' }), error: null }, // the compliance record
      { data: [], error: null }, // no approved document this cycle
      { data: [], error: null }, // no reminder in the last 24h
      { data: { ...EVENT_ROW, event_type: 'WARNING', event_subtype: 'MANUAL_REMINDER' }, error: null }, // event insert
    ]);

    const result = await classifier.sendManualReminder('record-1');

    expect(result.sentAt).toBeTruthy();
    expect(calls).toEqual(['compliance_records', 'documents', 'events', 'events']);
    expect(notificationDispatcherService.handleEvent).toHaveBeenCalledWith(expect.objectContaining({ event_subtype: 'MANUAL_REMINDER', event_type: 'WARNING' }));
  });

  it('refuses a second reminder within 24 hours (409), without sending anything', async () => {
    const { classifier, notificationDispatcherService } = buildClassifier([
      { data: makeRecord({ status: 'OVERDUE' }), error: null },
      { data: [], error: null }, // no approved document this cycle
      { data: [{ id: 'event-earlier' }], error: null },
    ]);

    await expect(classifier.sendManualReminder('record-1')).rejects.toMatchObject({ status: 409 });
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it('refuses to remind someone already cleared for the cycle', async () => {
    const { classifier, notificationDispatcherService } = buildClassifier([{ data: makeRecord({ status: 'COMPLIANT' }), error: null }]);

    await expect(classifier.sendManualReminder('record-1')).rejects.toMatchObject({ status: 400 });
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it('refuses to remind someone whose positive result was approved: they have submitted, they are awaiting clinical review', async () => {
    const { classifier, calls, notificationDispatcherService } = buildClassifier([
      { data: makeRecord({ status: 'OVERDUE', clinical_status: 'CRITICAL' }), error: null },
      { data: [{ id: 'doc-1' }], error: null }, // an approved document this cycle
    ]);

    await expect(classifier.sendManualReminder('record-1')).rejects.toMatchObject({ status: 400 });
    expect(calls).toEqual(['compliance_records', 'documents']); // nothing written
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it('404s for an unknown record', async () => {
    const { classifier } = buildClassifier([{ data: null, error: null }]);

    await expect(classifier.sendManualReminder('missing')).rejects.toMatchObject({ status: 404 });
  });

  it('reports a failure instead of claiming success when the event insert fails', async () => {
    const { classifier, notificationDispatcherService } = buildClassifier([
      { data: makeRecord({ status: 'OVERDUE' }), error: null },
      { data: [], error: null }, // no approved document this cycle
      { data: [], error: null },
      { data: null, error: { message: 'insert failed' } },
    ]);

    await expect(classifier.sendManualReminder('record-1')).rejects.toMatchObject({ status: 400 });
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });
});

describe('EventClassifierService.classify — a clinical alert for every positive approved document', () => {
  const doc = (id: string, positive: boolean, reviewedAt: string) => ({
    id,
    cxr_result: positive ? 'INFILTRATE' : 'CLEARED',
    genexpert_result: 'NOT_DETECTED',
    reviewed_at: reviewedAt,
  });
  const cleared = () => makeRecord({ status: 'COMPLIANT', clinical_status: 'COMPLIANT' });

  function build(chainResults: { data: unknown; error: unknown }[]) {
    const { client, calls } = createSupabaseClientMock(chainResults);
    const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
    const dispatcher = { handleEvent: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationDispatcherService;
    const classifier = new EventClassifierService(supabaseService, dispatcher, slaSettings());
    return { classifier, client, calls, dispatcher };
  }
  const insertedPayload = (client: { from: jest.Mock }, callIndex: number) =>
    (client.from.mock.results[callIndex].value as { insert: jest.Mock }).insert.mock.calls[0][0].payload;

  it('a positive result approved AFTER the person was cleared raises the alert and marks them Critical (it used to be ignored)', async () => {
    const { classifier, client, calls, dispatcher } = build([
      { data: [], error: null }, // existingEvents: no alert yet
      { data: [doc('d-neg', false, '2026-02-10T00:00:00Z'), doc('d-pos', true, '2026-06-20T00:00:00Z')], error: null },
      { data: null, error: null }, // compliance_records update -> clinical_status CRITICAL
      { data: EVENT_ROW, error: null }, // emit(CLINICAL_ALERT)
    ]);
    const emitted = await classifier.classify(cleared(), new Date('2026-06-21'));
    expect(emitted).toEqual(['CLINICAL_ALERT']);
    expect(calls).toEqual(['events', 'documents', 'compliance_records', 'events']);
    expect(dispatcher.handleEvent).toHaveBeenCalledTimes(1);
    const criticalUpdate = (client.from.mock.results[2].value as { update: jest.Mock }).update.mock.calls[0][0];
    expect(criticalUpdate).toEqual({ clinical_status: 'CRITICAL' }); // clinical only: the deadline status is left alone
    expect(insertedPayload(client, 3)).toEqual({ sourceId: 'd-pos', sourceIds: ['d-pos'] }); // the alert records which document
  });

  it('does not alert twice for the same document (re-running the check changes nothing)', async () => {
    const { classifier, calls } = build([
      { data: [{ event_subtype: 'CLINICAL_ALERT', detected_at: '2026-06-20T01:00:00Z', payload: { sourceId: 'd-pos', sourceIds: ['d-pos'] } }], error: null },
      { data: [doc('d-pos', true, '2026-06-20T00:00:00Z')], error: null },
    ]);
    expect(await classifier.classify(cleared(), new Date('2026-06-21'))).toEqual([]);
    expect(calls).toEqual(['events', 'documents']);
  });

  it('a NEW positive document after an earlier alert alerts again: the first one may already have been dealt with', async () => {
    const { classifier } = build([
      { data: [{ event_subtype: 'CLINICAL_ALERT', detected_at: '2026-03-01T01:00:00Z', payload: { sourceId: 'd-1', sourceIds: ['d-1'] } }], error: null },
      { data: [doc('d-1', true, '2026-03-01T00:00:00Z'), doc('d-2', true, '2026-09-01T00:00:00Z')], error: null },
      { data: null, error: null },
      { data: EVENT_ROW, error: null },
    ]);
    expect(await classifier.classify(cleared(), new Date('2026-09-02'))).toEqual(['CLINICAL_ALERT']);
  });

  it('alerts sent before they carried document ids still count: they cover documents approved before them, not after', async () => {
    const legacyAlert = { event_subtype: 'CLINICAL_ALERT', detected_at: '2026-08-01T05:00:00Z', payload: null };
    const covered = build([{ data: [legacyAlert], error: null }, { data: [doc('d-1', true, '2026-08-01T04:59:00Z')], error: null }]);
    expect(await covered.classifier.classify(cleared(), new Date('2026-08-02'))).toEqual([]);

    const laterDoc = build([
      { data: [legacyAlert], error: null },
      { data: [doc('d-1', true, '2026-08-01T04:59:00Z'), doc('d-2', true, '2026-08-05T00:00:00Z')], error: null },
      { data: null, error: null },
      { data: EVENT_ROW, error: null },
    ]);
    expect(await laterDoc.classifier.classify(cleared(), new Date('2026-08-06'))).toEqual(['CLINICAL_ALERT']);
  });

  it('several positive documents found at once (a backlog) raise ONE alert that covers them all, so they are not alerted again', async () => {
    const { classifier, client } = build([
      { data: [], error: null },
      { data: [doc('d-1', true, '2026-04-01T00:00:00Z'), doc('d-2', true, '2026-05-01T00:00:00Z')], error: null },
      { data: null, error: null },
      { data: EVENT_ROW, error: null },
    ]);
    expect(await classifier.classify(cleared(), new Date('2026-06-01'))).toEqual(['CLINICAL_ALERT']);
    expect(insertedPayload(client, 3)).toEqual({ sourceId: 'd-2', sourceIds: ['d-1', 'd-2'] });
  });

  it('an earlier positive that was missed is alerted even when the latest document is negative, and Critical is never downgraded by the clearance', async () => {
    const { classifier, client } = build([
      { data: [], error: null }, // no alert yet
      { data: [doc('d-pos', true, '2026-06-05T00:00:00Z'), doc('d-neg', false, '2026-06-09T00:00:00Z')], error: null },
      { data: null, error: null }, // update -> CRITICAL
      { data: EVENT_ROW, error: null }, // emit(CLINICAL_ALERT)
      { data: null, error: null }, // update -> COMPLIANT (clearance)
      { data: EVENT_ROW, error: null }, // emit(CLEARANCE_RECORDED)
    ]);
    const emitted = await classifier.classify(makeRecord(), new Date('2026-06-10'));
    expect(emitted).toEqual(['CLINICAL_ALERT', 'CLEARANCE_RECORDED']);
    const clearanceUpdate = (client.from.mock.results[4].value as { update: jest.Mock }).update.mock.calls[0][0];
    expect(clearanceUpdate.status).toBe('COMPLIANT');
    expect(clearanceUpdate).not.toHaveProperty('clinical_status'); // would have overwritten the Critical set a moment ago
  });

  it('if the alert could not be recorded it is not reported as sent, so the next scan tries again', async () => {
    const { classifier } = build([
      { data: [], error: null },
      { data: [doc('d-pos', true, '2026-06-20T00:00:00Z')], error: null },
      { data: null, error: null },
      { data: null, error: { message: 'insert failed' } }, // emit(CLINICAL_ALERT) fails
    ]);
    // It fails the record (the scan counts it) instead of passing as "nothing to send".
    await expect(classifier.classify(cleared(), new Date('2026-06-21'))).rejects.toThrow('CLINICAL_ALERT notice could not be recorded');
  });

  it('a cleared person with only negative results is left completely alone, however many documents they have', async () => {
    const { classifier, calls } = build([
      { data: [], error: null },
      { data: [doc('a', false, '2026-02-01T00:00:00Z'), doc('b', false, '2026-04-01T00:00:00Z'), doc('c', false, '2026-06-01T00:00:00Z')], error: null },
    ]);
    expect(await classifier.classify(cleared(), new Date('2026-06-21'))).toEqual([]);
    expect(calls).toEqual(['events', 'documents']);
  });
});

describe('EventClassifierService.classify — two runners at the same moment', () => {
  // Real bug this guards (found 3 Dec 2026): on 27 Nov at midnight Manila the hosted backend and a backend on a
  // developer's PC (same database) both scanned. Each read "no FIRST_REMINDER yet" before the other inserted, so both
  // inserted, and two staff members each got a duplicate event with its own email, text, in-app notice and escalation.
  // The database now rejects the second insert (events_one_shot_per_record_idx); this is the classifier's half.
  const quietLogger = (classifier: EventClassifierService) => {
    const logger = (classifier as unknown as { logger: Logger }).logger;
    return { log: jest.spyOn(logger, 'log').mockImplementation(), error: jest.spyOn(logger, 'error').mockImplementation() };
  };
  const reminderQueue = (insertError: unknown) => [
    { data: [], error: null }, // existingEvents: none yet (the other runner has not inserted when this one looked)
    { data: null, error: null }, // approvedDoc
    { data: null, error: null }, // update -> NON_COMPLIANT
    { data: [], error: null }, // their submitted files: none
    { data: null, error: insertError }, // emit(FIRST_REMINDER): the database says another run got there first
  ];

  it('skips an event the other run just recorded: nothing is sent a second time, and it is not logged as a failure', async () => {
    const { classifier, notificationDispatcherService } = buildClassifier(
      reminderQueue({ code: '23505', message: 'duplicate key value violates unique constraint "events_one_shot_per_record_idx"' }),
    );
    const logs = quietLogger(classifier);
    await classifier.classify(makeRecord(), new Date('2026-06-02')); // window open, so FIRST_REMINDER is due
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled(); // no second email, text, in-app notice or escalation
    expect(logs.error).not.toHaveBeenCalled();
    expect(logs.log).toHaveBeenCalledTimes(1);
  });

  it('still logs every other kind of insert failure as an error, and sends nothing', async () => {
    const { classifier, notificationDispatcherService } = buildClassifier(
      reminderQueue({ code: '42501', message: 'permission denied for table events' }),
    );
    const logs = quietLogger(classifier);
    await expect(classifier.classify(makeRecord(), new Date('2026-06-02'))).rejects.toThrow('notice could not be recorded');
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
    expect(logs.error).toHaveBeenCalledTimes(1);
  });
});

describe('EventClassifierService.classifyHepBTiterApproved: telling the person their Hep B titer was approved', () => {
  // Found in the 3 December 2026 review: approving a titer changed nothing the person could see, and a non-reactive (not
  // immune) result raised no follow-up. A titer has no compliance record, so the daily scan can never notice either.
  function build(chain: { data: unknown; error: unknown }[]) {
    const { client, calls } = createSupabaseClientMock(chain);
    const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
    const notificationDispatcherService = { handleEvent: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationDispatcherService;
    const classifier = new EventClassifierService(supabaseService, notificationDispatcherService, slaSettings());
    return { classifier, client, calls, notificationDispatcherService };
  }
  /** What was written to the events table (the second table call: the first is the look for an earlier notice). */
  const inserted = (client: { from: jest.Mock }) => (client.from.mock.results[1].value as { insert: jest.Mock }).insert.mock.calls[0][0];

  it('a reactive (immune) result: one notice for the app only, with no result in it', async () => {
    const { classifier, client, calls, notificationDispatcherService } = build([
      { data: null, error: null }, // no earlier notice for this document
      { data: { ...EVENT_ROW, event_type: 'INFORMATIONAL', event_subtype: 'HEPB_TITER_APPROVED' }, error: null },
    ]);

    await expect(classifier.classifyHepBTiterApproved('doc-1', 'employee-1', 'REACTIVE')).resolves.toBe(true);

    expect(calls).toEqual(['events', 'events']);
    expect(inserted(client)).toEqual({
      employee_id: 'employee-1',
      compliance_record_id: null, // a titer is not tied to a compliance record
      event_type: 'INFORMATIONAL', // the app only: the dispatcher sends nothing else for this tier
      event_subtype: 'HEPB_TITER_APPROVED',
      severity: 0,
      message: HEPB_TITER_APPROVED_MESSAGE,
      source: 'monitoring-engine',
      payload: { sourceId: 'doc-1' },
    });
    expect(notificationDispatcherService.handleEvent).toHaveBeenCalledTimes(1);
  });

  it('a non-reactive result: a warning (so it also reaches the person by text and email), with no result in it', async () => {
    const { classifier, client, notificationDispatcherService } = build([
      { data: null, error: null },
      { data: { ...EVENT_ROW, event_type: 'WARNING', event_subtype: 'HEPB_TITER_FOLLOW_UP' }, error: null },
    ]);

    await expect(classifier.classifyHepBTiterApproved('doc-2', 'employee-1', 'NON_REACTIVE')).resolves.toBe(true);

    expect(inserted(client)).toEqual({
      employee_id: 'employee-1',
      compliance_record_id: null,
      event_type: 'WARNING',
      event_subtype: 'HEPB_TITER_FOLLOW_UP',
      severity: 1,
      message: HEPB_TITER_FOLLOW_UP_MESSAGE,
      source: 'monitoring-engine',
      payload: { sourceId: 'doc-2' },
    });
    expect(notificationDispatcherService.handleEvent).toHaveBeenCalledWith(expect.objectContaining({ event_type: 'WARNING', event_subtype: 'HEPB_TITER_FOLLOW_UP' }));
  });

  it('neither message names the result: a text or an email can be read on a shared screen', () => {
    for (const message of [HEPB_TITER_APPROVED_MESSAGE, HEPB_TITER_FOLLOW_UP_MESSAGE]) {
      expect(message).not.toMatch(/reactive|immune|positive|negative/i);
    }
  });

  it('the follow-up gives no medical advice and names no office: it points to an administrator or the physician', () => {
    expect(HEPB_TITER_FOLLOW_UP_MESSAGE).toContain('administrator or your physician');
    expect(HEPB_TITER_FOLLOW_UP_MESSAGE).not.toMatch(/TB DOTS|booster|vaccin|dose/i);
  });

  it('tells the person once: a second look at the same document sends nothing and writes nothing', async () => {
    const { classifier, calls, notificationDispatcherService } = build([{ data: { id: 'event-existing' }, error: null }]);

    await expect(classifier.classifyHepBTiterApproved('doc-1', 'employee-1', 'NON_REACTIVE')).resolves.toBe(false);

    expect(calls).toEqual(['events']); // the look for an earlier notice only
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it.each(['NOT_APPLICABLE', 'PENDING', ''])('does nothing for a reading that is not one of the reviewer\'s two (%p): not even a database call', async (reading) => {
    const { classifier, calls, notificationDispatcherService } = build([]);

    await expect(classifier.classifyHepBTiterApproved('doc-1', 'employee-1', reading)).resolves.toBe(false);

    expect(calls).toEqual([]);
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it('a notice that cannot be saved is logged and dispatches nothing; it does not throw', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { classifier, notificationDispatcherService } = build([
      { data: null, error: null },
      { data: null, error: { message: 'insert failed' } },
    ]);

    await expect(classifier.classifyHepBTiterApproved('doc-1', 'employee-1', 'REACTIVE')).resolves.toBe(true);

    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(1);
    logError.mockRestore();
  });
});

describe('EventClassifierService.classifyImmunizationApproved: telling the person their immunization certificate was approved', () => {
  function build(chain: { data: unknown; error: unknown }[]) {
    const { client, calls } = createSupabaseClientMock(chain);
    const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
    const notificationDispatcherService = { handleEvent: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationDispatcherService;
    const classifier = new EventClassifierService(supabaseService, notificationDispatcherService, slaSettings());
    return { classifier, client, calls, notificationDispatcherService };
  }
  /** What was written to the events table (the second table call: the first is the look for an earlier notice). */
  const inserted = (client: { from: jest.Mock }) => (client.from.mock.results[1].value as { insert: jest.Mock }).insert.mock.calls[0][0];

  it('one notice for the app only, naming the vaccine and dose, filed under the document', async () => {
    const { classifier, client, calls, notificationDispatcherService } = build([
      { data: null, error: null }, // no earlier notice for this document
      { data: { ...EVENT_ROW, event_type: 'INFORMATIONAL', event_subtype: 'IMMUNIZATION_APPROVED' }, error: null },
    ]);

    await expect(classifier.classifyImmunizationApproved('doc-1', 'employee-1', 'Influenza', 2)).resolves.toBe(true);

    expect(calls).toEqual(['events', 'events']);
    expect(inserted(client)).toEqual({
      employee_id: 'employee-1',
      compliance_record_id: null, // a certificate is not tied to a compliance record
      event_type: 'INFORMATIONAL', // the app only: the dispatcher sends nothing else for this tier
      event_subtype: 'IMMUNIZATION_APPROVED',
      severity: 0,
      message: 'Your Influenza vaccination (dose 2) was approved and is now on your record.',
      source: 'monitoring-engine',
      payload: { sourceId: 'doc-1' },
    });
    expect(notificationDispatcherService.handleEvent).toHaveBeenCalledWith(expect.objectContaining({ event_type: 'INFORMATIONAL', event_subtype: 'IMMUNIZATION_APPROVED' }));
  });

  it('the wording is the vaccine and dose and nothing else', () => {
    expect(immunizationApprovedMessage('BCG', 1)).toBe('Your BCG vaccination (dose 1) was approved and is now on your record.');
  });

  it('tells the person once: a second look at the same document sends nothing and writes nothing', async () => {
    const { classifier, calls, notificationDispatcherService } = build([{ data: { id: 'event-existing' }, error: null }]);

    await expect(classifier.classifyImmunizationApproved('doc-1', 'employee-1', 'Influenza', 1)).resolves.toBe(false);

    expect(calls).toEqual(['events']); // the look for an earlier notice only
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });
});

/** A moment written in Manila time. */
const manila = (local: string) => new Date(`${local}+08:00`);

describe('EventClassifierService - every date is a Manila calendar day', () => {
  // Found while building Phase 2 (8 Dec 2026): the dates were compared with moments in time, so a date "began" at 8 a.m.
  // Manila. The nightly scan runs at midnight Manila, so the window-open, birthday and three-month notices went out a day
  // late, "weekly" meant every eight days, and clearing on the deadline day after 8 a.m. counted as late.
  const ok = { data: null, error: null };
  const sent = { data: EVENT_ROW, error: null };
  const none = { data: [], error: null };
  const seen = (...subtypes: [string, string][]) => ({ data: subtypes.map(([event_subtype, at]) => ({ event_subtype, detected_at: manila(at).toISOString() })), error: null });

  it('sends the first reminder on the day the window opens, at the midnight scan', async () => {
    const { classifier } = buildClassifier([none, none, ok, none, sent]);
    expect(await classifier.classify(makeRecord(), manila('2026-06-01T00:00:00'))).toEqual(['FIRST_REMINDER']);
  });

  it('sends the birthday notice on the birthday, not the day after', async () => {
    const { classifier } = buildClassifier([seen(['FIRST_REMINDER', '2026-06-01T00:00:05']), none, ok, none, sent]);
    expect(await classifier.classify(makeRecord(), manila('2026-06-15T00:00:00'))).toEqual(['BIRTHDAY_DUE']);
  });

  it('does not call anyone overdue during the deadline day itself', async () => {
    const { classifier, notificationDispatcherService } = buildClassifier([seen(['BIRTHDAY_DUE', '2026-06-29T00:00:05']), none]);
    expect(await classifier.classify(makeRecord(), manila('2026-06-30T10:00:00'))).toEqual([]);
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it('calls it overdue from the midnight after the deadline', async () => {
    const { classifier } = buildClassifier([seen(['BIRTHDAY_DUE', '2026-06-29T00:00:05']), none, ok, sent]);
    expect(await classifier.classify(makeRecord(), manila('2026-07-01T00:00:00'))).toEqual(['SLA_BREACH']);
  });

  it('sends the weekly reminder after seven calendar days, even a few seconds short of 168 hours', async () => {
    const last = seen(['BIRTHDAY_DUE', '2026-06-15T00:00:07']);
    const sixth = buildClassifier([last, none]);
    expect(await sixth.classifier.classify(makeRecord(), manila('2026-06-21T00:00:01'))).toEqual([]);
    const seventh = buildClassifier([last, none, none, sent]);
    expect(await seventh.classifier.classify(makeRecord(), manila('2026-06-22T00:00:01'))).toEqual(['WEEKLY_REMINDER']);
  });

  it('raises the three-month notice on the ninetieth day after the birthday', async () => {
    const { classifier } = buildClassifier([seen(['BIRTHDAY_DUE', '2026-06-15T00:00:05'], ['SLA_BREACH', '2026-07-01T00:00:05']), none, sent]);
    expect(await classifier.classify(makeRecord(), manila('2026-09-13T00:00:00'))).toEqual(['THREE_MONTH_HR_NOTICE']);
  });

  it('records a clearance on the deadline day as on time (0 days), not one day late', async () => {
    const { client } = createSupabaseClientMock([none, { data: [APPROVED_NEGATIVE], error: null }, ok, sent]);
    const classifier = new EventClassifierService(
      { getClient: () => client } as unknown as SupabaseService,
      { handleEvent: jest.fn() } as unknown as NotificationDispatcherService,
      slaSettings(),
    );
    await classifier.classify(makeRecord(), manila('2026-06-30T10:00:00'));
    expect((client.from.mock.results[2].value as { update: jest.Mock }).update.mock.calls[0][0].lead_time_days).toBe(0);
  });

  it('counts a positive result approved on the deadline day as meeting the deadline', async () => {
    const positive = { id: 'doc-1', cxr_result: 'INFILTRATE', genexpert_result: 'NOT_DETECTED', reviewed_at: manila('2026-06-30T15:00:00').toISOString() };
    const alerted = { data: [{ event_subtype: 'CLINICAL_ALERT', detected_at: manila('2026-06-30T15:00:10').toISOString(), payload: { sourceIds: ['doc-1'] } }], error: null };
    const { classifier, notificationDispatcherService } = buildClassifier([alerted, { data: [positive], error: null }]);
    expect(await classifier.classify(makeRecord({ clinical_status: 'CRITICAL' }), manila('2026-07-02T00:00:00'))).toEqual([]);
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it('measures a closed critical case from the Manila day the result was approved', async () => {
    const { client } = createSupabaseClientMock([{ data: [{ id: 'record-1' }], error: null }, sent]);
    const classifier = new EventClassifierService(
      { getClient: () => client } as unknown as SupabaseService,
      { handleEvent: jest.fn() } as unknown as NotificationDispatcherService,
      slaSettings(),
    );
    await classifier.closeCriticalCase(
      makeRecord({ clinical_status: 'CRITICAL' }),
      { physicianName: 'Dr. A', clearanceDate: '2026-07-10', note: null, recordedById: 'admin-1' },
      manila('2026-06-30T15:00:00').toISOString(),
      manila('2026-07-10T09:00:00'),
    );
    expect((client.from.mock.results[0].value as { update: jest.Mock }).update.mock.calls[0][0].lead_time_days).toBe(0);
  });
});

describe('EventClassifierService - a database failure is reported, never mistaken for "nothing there"', () => {
  // The database client answers with an error instead of throwing, and the engine ignored it: an unreadable list of
  // approved documents looked like "no submission", and a status that failed to save was never tried again once its
  // notice had been recorded. The nightly scan needs the failure to count it and carry on.
  const ok = { data: null, error: null };
  const none = { data: [], error: null };
  const sent = { data: EVENT_ROW, error: null };
  const broken = (message: string, code?: string) => ({ data: null, error: { message, code } });
  const birthday = () => manila('2026-06-15T00:00:00');
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['the record\'s past notices cannot be read', [broken('events unreadable')], 'events unreadable'],
    ['the approved documents cannot be read', [none, broken('documents unreadable')], 'documents unreadable'],
    ['the status cannot be saved', [none, none, broken('status refused')], 'status refused'],
    ['the notice cannot be recorded', [none, none, ok, none, broken('insert refused')], 'notice could not be recorded'],
  ])('fails, and sends nothing, when %s', async (_name, queue, message) => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { classifier, notificationDispatcherService } = buildClassifier(queue);
    await expect(classifier.classify(makeRecord(), birthday())).rejects.toThrow(message);
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });

  it('does not record "cleared" when the clearance itself cannot be saved, so the next scan tries again', async () => {
    const { classifier, calls } = buildClassifier([none, { data: [APPROVED_NEGATIVE], error: null }, broken('clearance refused')]);
    await expect(classifier.classify(makeRecord(), birthday())).rejects.toThrow('clearance refused');
    expect(calls).toEqual(['events', 'documents', 'compliance_records']);
  });

  it('treats a notice another run already recorded as normal: no failure, and not counted again', async () => {
    const { classifier } = buildClassifier([none, none, ok, none, broken('duplicate', '23505')]);
    expect(await classifier.classify(makeRecord(), birthday())).toEqual([]);
  });

  const pepLog = { id: 'pep-1', employee_id: 'employee-1', exposure_date: '2026-05-01', exposure_type: 'Needlestick', prophylaxis_status: 'ONGOING', follow_up_date: '2026-05-15', notes: null };
  const dose = { id: 'dose-1', employee_id: 'employee-1', vaccine_type: 'Hepatitis B', dose: 1, administered_date: '2026-01-01', next_due_date: '2026-02-01', quarter: null };

  it.each([
    ['exposure follow-up', (c: EventClassifierService) => c.classifyPepFollowUp(pepLog)],
    ['vaccine dose', (c: EventClassifierService) => c.classifyImmunizationOverdue(dose)],
  ])('does not send an overdue %s notice again just because the earlier one cannot be looked up', async (_name, run) => {
    const { classifier, calls } = buildClassifier([broken('lookup failed'), sent]);
    await expect(run(classifier)).rejects.toThrow('lookup failed');
    expect(calls).toEqual(['events']);
  });

  it.each([
    ['exposure follow-up', (c: EventClassifierService) => c.classifyPepFollowUp(pepLog)],
    ['vaccine dose', (c: EventClassifierService) => c.classifyImmunizationOverdue(dose)],
  ])('fails when the overdue %s notice cannot be recorded', async (_name, run) => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { classifier } = buildClassifier([{ data: null, error: null }, broken('insert refused')]);
    await expect(run(classifier)).rejects.toThrow();
  });
});

// Three gaps found on 9 December 2026: the weekly reminders stopped when the birth month ended (an overdue person then heard
// nothing until the three-month notice), "please submit" went to people whose file was already waiting for review, and
// someone whose file was turned down days after the birthday would have been sent the birthday notice.
const NO_ROWS = { data: [], error: null };
const SAVED = { data: null, error: null };
const SENT = { data: EVENT_ROW, error: null };
const WAITING = { data: [{ review_status: 'PENDING' }], error: null };
const TURNED_DOWN = { data: [{ review_status: 'REJECTED' }], error: null };
/** Earlier notices as the database returns them: newest first, each sent by the 8 a.m. check of its day. */
const earlier = (...rows: [string, string][]) => ({
  data: rows.map(([event_subtype, day]) => ({ event_subtype, detected_at: manila(`${day}T08:00:05`).toISOString() })),
  error: null,
});
const onDay = (day: string) => manila(`${day}T08:00:00`);

describe('EventClassifierService - the weekly reminders carry on after the deadline, saying "overdue"', () => {
  const breached = () => earlier(['SLA_BREACH', '2026-07-01'], ['BIRTHDAY_DUE', '2026-06-15']);
  const overdue = () => makeRecord({ status: 'OVERDUE' });

  it('sends one a week after the overdue notice, as a warning (so by app, text and email)', async () => {
    const { client, calls } = createSupabaseClientMock([breached(), NO_ROWS, NO_ROWS, SENT]);
    const classifier = new EventClassifierService(
      { getClient: () => client } as unknown as SupabaseService,
      { handleEvent: jest.fn() } as unknown as NotificationDispatcherService,
      slaSettings(),
    );

    expect(await classifier.classify(overdue(), onDay('2026-07-08'))).toEqual(['OVERDUE_REMINDER']);

    expect(calls).toEqual(['events', 'documents', 'documents', 'events']);
    expect((client.from.mock.results[3].value as { insert: jest.Mock }).insert.mock.calls[0][0]).toMatchObject({
      event_type: 'WARNING',
      event_subtype: 'OVERDUE_REMINDER',
      severity: 1,
    });
  });

  it('waits the full week: nothing on the sixth day', async () => {
    const { classifier, calls } = buildClassifier([breached(), NO_ROWS]);
    expect(await classifier.classify(overdue(), onDay('2026-07-07'))).toEqual([]);
    expect(calls).toEqual(['events', 'documents']);
  });

  it('counts from the last overdue reminder, not from the overdue notice', async () => {
    const reminded = () => earlier(['OVERDUE_REMINDER', '2026-07-08'], ['SLA_BREACH', '2026-07-01']);
    const sixth = buildClassifier([reminded(), NO_ROWS]);
    expect(await sixth.classifier.classify(overdue(), onDay('2026-07-14'))).toEqual([]);
    const seventh = buildClassifier([reminded(), NO_ROWS, NO_ROWS, SENT]);
    expect(await seventh.classifier.classify(overdue(), onDay('2026-07-15'))).toEqual(['OVERDUE_REMINDER']);
  });

  it('adds none in the same check as the overdue notice itself', async () => {
    const { classifier, calls } = buildClassifier([earlier(['BIRTHDAY_DUE', '2026-06-15']), NO_ROWS, SAVED, SENT]);
    expect(await classifier.classify(makeRecord({ status: 'NON_COMPLIANT' }), onDay('2026-07-05'))).toEqual(['SLA_BREACH']);
    expect(calls).toHaveLength(4);
  });

  it('stops at the three-month notice (the 90th day after the birthday, here 13 September)', async () => {
    const lastly = () => earlier(['OVERDUE_REMINDER', '2026-09-05'], ['SLA_BREACH', '2026-07-01']);
    const day89 = buildClassifier([lastly(), NO_ROWS, NO_ROWS, SENT]);
    expect(await day89.classifier.classify(overdue(), onDay('2026-09-12'))).toEqual(['OVERDUE_REMINDER']);

    const day90 = buildClassifier([lastly(), NO_ROWS, SENT]);
    expect(await day90.classifier.classify(overdue(), onDay('2026-09-13'))).toEqual(['THREE_MONTH_HR_NOTICE']);

    const later = buildClassifier([earlier(['THREE_MONTH_HR_NOTICE', '2026-09-13'], ['SLA_BREACH', '2026-07-01']), NO_ROWS]);
    expect(await later.classifier.classify(overdue(), onDay('2026-09-30'))).toEqual([]);
    expect(later.calls).toEqual(['events', 'documents']);
  });

  it('follows the stored settings: a shorter gap sends sooner, and switched off sends nothing', async () => {
    const sooner = buildClassifier([breached(), NO_ROWS, NO_ROWS, SENT], { weeklyReminderIntervalDays: 3 });
    expect(await sooner.classifier.classify(overdue(), onDay('2026-07-04'))).toEqual(['OVERDUE_REMINDER']);
    const off = buildClassifier([breached(), NO_ROWS], { weeklyReminderEnabled: false });
    expect(await off.classifier.classify(overdue(), onDay('2026-08-01'))).toEqual([]);
  });
});

describe('EventClassifierService - no "please submit" reminder while a file waits for review', () => {
  it.each([
    ['the first reminder', [NO_ROWS, NO_ROWS, SAVED, WAITING], '2026-06-02'],
    ['the birthday reminder', [earlier(['FIRST_REMINDER', '2026-06-01']), NO_ROWS, SAVED, WAITING], '2026-06-15'],
    ['the weekly reminder', [earlier(['BIRTHDAY_DUE', '2026-06-15']), NO_ROWS, WAITING], '2026-06-22'],
    ['the overdue reminder', [earlier(['SLA_BREACH', '2026-07-01']), NO_ROWS, WAITING], '2026-07-08'],
  ])('holds back %s', async (_name, queue, day) => {
    const { classifier, calls, notificationDispatcherService } = buildClassifier(queue);
    expect(await classifier.classify(makeRecord(), onDay(day))).toEqual([]);
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
    expect(calls).toHaveLength(queue.length); // the look at their files is the last thing that happens
  });

  it('still marks them non-compliant while the file waits: waiting is not cleared', async () => {
    const { client } = createSupabaseClientMock([NO_ROWS, NO_ROWS, SAVED, WAITING]);
    const classifier = new EventClassifierService(
      { getClient: () => client } as unknown as SupabaseService,
      { handleEvent: jest.fn() } as unknown as NotificationDispatcherService,
      slaSettings(),
    );
    await classifier.classify(makeRecord(), onDay('2026-06-15'));
    expect((client.from.mock.results[2].value as { update: jest.Mock }).update).toHaveBeenCalledWith({ status: 'NON_COMPLIANT' });
  });

  it('a file that was turned down holds nothing back', async () => {
    const { classifier } = buildClassifier([earlier(['BIRTHDAY_DUE', '2026-06-15']), NO_ROWS, TURNED_DOWN, SENT]);
    expect(await classifier.classify(makeRecord(), onDay('2026-06-22'))).toEqual(['WEEKLY_REMINDER']);
  });

  it('days after the birthday, someone whose file was turned down gets the weekly one, not the birthday notice', async () => {
    const { classifier } = buildClassifier([earlier(['FIRST_REMINDER', '2026-06-01']), NO_ROWS, SAVED, TURNED_DOWN, SENT]);
    expect(await classifier.classify(makeRecord(), onDay('2026-06-18'))).toEqual(['WEEKLY_REMINDER']);
  });

  it('on the birthday itself the birthday notice goes, whatever was turned down before', async () => {
    const { classifier } = buildClassifier([earlier(['FIRST_REMINDER', '2026-06-01']), NO_ROWS, SAVED, TURNED_DOWN, SENT]);
    expect(await classifier.classify(makeRecord(), onDay('2026-06-15'))).toEqual(['BIRTHDAY_DUE']);
  });

  it('a check that missed the birthday still sends the birthday notice to someone who has sent nothing', async () => {
    const { classifier } = buildClassifier([earlier(['FIRST_REMINDER', '2026-06-01']), NO_ROWS, SAVED, NO_ROWS, SENT]);
    expect(await classifier.classify(makeRecord(), onDay('2026-06-16'))).toEqual(['BIRTHDAY_DUE']);
  });

  it('fails rather than guesses when their files cannot be read', async () => {
    const { classifier, notificationDispatcherService } = buildClassifier([NO_ROWS, NO_ROWS, SAVED, { data: null, error: { message: 'files unreadable' } }]);
    await expect(classifier.classify(makeRecord(), onDay('2026-06-15'))).rejects.toThrow('files unreadable');
    expect(notificationDispatcherService.handleEvent).not.toHaveBeenCalled();
  });
});
