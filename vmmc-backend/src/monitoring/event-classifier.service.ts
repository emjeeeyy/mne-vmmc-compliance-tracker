import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { daysFromTo, manilaYear, todayInManila } from '../common/manila-date';
import { SlaSettingsService } from '../compliance/sla-settings.service';
import { NotificationDispatcherService } from '../notifications/notification-dispatcher.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ImmunizationRow } from '../tracking/immunizations.service';
import { PepLogRow } from '../tracking/pep-logs.service';
import { ApprovedDocument, ClinicalAlertEvent, documentsNeedingClinicalAlert, isPositiveResult } from './clinical-alerts';
import { ComplianceRecordRow, EventSubtype, EventType } from './types';

const MANUAL_REMINDER_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** How long after the birthday the three-month notice is raised. The weekly "overdue" reminders end there too. */
const THREE_MONTHS_DAYS = 90;

/** The notices the weekly spacing is counted from. */
const WEEKLY_CLOCK = ['BIRTHDAY_DUE', 'WEEKLY_REMINDER', 'SLA_BREACH', 'OVERDUE_REMINDER'];

/** A file sent for this exam (only exam uploads are linked to a compliance record) that nobody has reviewed yet. */
const isWaiting = (files: { review_status: string }[]) => files.some((file) => file.review_status === 'PENDING');

/** What the person is told when their Hep B titer is approved. Neither names the result (see classifyHepBTiterApproved). The
 * follow-up sentence gives no medical advice and names no office: it points to an administrator or the person's physician. */
export const HEPB_TITER_APPROVED_MESSAGE = 'Your Hep B titer was approved and is now on your record.';
export const HEPB_TITER_FOLLOW_UP_MESSAGE =
  'Your Hep B titer was reviewed and needs a follow-up. Please speak with an administrator or your physician about the next step.';

/** The note stored with the three-month notice (event THREE_MONTH_HR_NOTICE: the identifier is kept, it is stored in the database).
 * It names no office: the admin role is just "the administrator" (HANDOFF row 93). */
export const THREE_MONTH_NOTICE_MESSAGE = 'Three months after birthday with no approved clearance — administrator follow-up required.';

/** What the person is told when an uploaded immunization certificate is approved. It names the vaccine and dose (so someone who
 * uploaded several knows which one) and nothing else: it goes to the person's own list in the app only. */
export const immunizationApprovedMessage = (vaccine: string, dose: number) =>
  `Your ${vaccine} vaccination (dose ${dose}) was approved and is now on your record.`;

/** What an administrator records to close a Critical case: the physician's clearance, not a clinical judgement. */
export interface CriticalCaseClosure {
  physicianName: string;
  /** The day the physician cleared the person (YYYY-MM-DD). */
  clearanceDate: string;
  note: string | null;
  recordedById: string;
}

/** The database client answers with an error instead of throwing. Inside the engine that must stop this record, not read as
 * "nothing there": the scan counts it, carries on with the others, and the next scan tries again. */
function assertOk(error: { message: string } | null, doing: string) {
  if (error) throw new Error(`Could not ${doing}: ${error.message}`);
}

/** What happened to a notice: recorded (and dispatched) here, already recorded by another run, or not recorded at all. */
type EmitOutcome = 'sent' | 'duplicate' | 'failed';

/**
 * The only thing in the system that writes to `events` or mutates
 * compliance_records.status/clinical_status. Every emission is gated on what
 * already exists in `events` for the record, so re-running classify() on the
 * same record + same day is always a no-op past the first pass (de-duplication).
 */
@Injectable()
export class EventClassifierService {
  private readonly logger = new Logger(EventClassifierService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly notificationDispatcherService: NotificationDispatcherService,
    private readonly slaSettingsService: SlaSettingsService,
  ) {}

  /** Admin-triggered "Send Reminder" from the dashboard's follow-up table. Goes through the same
   * event -> notification pipeline as the automatic reminders (in-app + SMS + email), and is limited
   * to one per record per 24 hours so the button can't be used to spam someone. */
  async sendManualReminder(recordId: string): Promise<{ sentAt: string }> {
    const client = this.supabaseService.getClient();
    const { data: record } = await client
      .from('compliance_records')
      .select('id, employee_id, cycle_year, birthday_date, window_open_date, due_date, status, clinical_status')
      .eq('id', recordId)
      .maybeSingle<ComplianceRecordRow>();
    if (!record) throw new NotFoundException('Compliance record not found.');
    if (record.status === 'COMPLIANT') throw new BadRequestException('This person is already cleared for the current cycle.');

    // Same rule as the scan: someone with an approved (positive) result has submitted; "please submit your results" is wrong.
    const { data: approved } = await client
      .from('documents')
      .select('id')
      .eq('compliance_record_id', record.id)
      .eq('review_status', 'APPROVED')
      .limit(1);
    if (approved && approved.length > 0) {
      throw new BadRequestException('This person has an approved result that is waiting for clinical review, so a reminder to submit does not apply.');
    }

    const since = new Date(Date.now() - MANUAL_REMINDER_COOLDOWN_MS).toISOString();
    const { data: recent } = await client
      .from('events')
      .select('id')
      .eq('compliance_record_id', record.id)
      .eq('event_subtype', 'MANUAL_REMINDER')
      .gte('detected_at', since)
      .limit(1);
    if (recent && recent.length > 0) {
      throw new ConflictException('A reminder was already sent to this person in the last 24 hours.');
    }

    const sent = await this.emit(
      record,
      'WARNING',
      'MANUAL_REMINDER',
      1,
      'Manual reminder sent by TB DOTS: annual clearance overdue.',
    );
    if (sent !== 'sent') throw new BadRequestException('The reminder could not be recorded. Please try again.');
    return { sentAt: new Date().toISOString() };
  }

  async classify(record: ComplianceRecordRow, today: Date): Promise<EventSubtype[]> {
    const client = this.supabaseService.getClient();
    const emitted: EventSubtype[] = [];

    const { data: existingEvents, error: eventsError } = await client
      .from('events')
      .select('event_subtype, detected_at, payload')
      .eq('compliance_record_id', record.id)
      .order('detected_at', { ascending: false });
    assertOk(eventsError, "read the record's earlier notices");

    const subtypesSeen = new Set((existingEvents ?? []).map((e) => e.event_subtype));

    // Nothing is emitted just because a record was scanned. This used to emit a WINDOW_OPENED notice on a record's very
    // first pass, which is the first scan of the year for everyone, so the bell said "your annual clearance window is
    // now open" in January to someone whose window opens in October. The real "your window is open" message is
    // FIRST_REMINDER below, sent on the real date (window_open_date) on every channel. Old WINDOW_OPENED rows stay in
    // the append-only `events` table and are still labelled for display.

    // Clinical dimension — independent of the SLA timeline, can fire regardless of it, and runs for everyone, cleared
    // or not. Every positive approved document of this cycle gets exactly one alert. This used to stop at "already
    // COMPLIANT" and to alert once per record, so a positive result approved after clearance (a repeat X-ray, a
    // follow-up GeneXpert) raised nothing, and neither did a new positive after an earlier alert had been dealt with.
    const { data: approvedRows, error: documentsError } = await client
      .from('documents')
      .select('id, cxr_result, genexpert_result, reviewed_at')
      .eq('compliance_record_id', record.id)
      .eq('review_status', 'APPROVED')
      .order('reviewed_at', { ascending: true })
      .returns<ApprovedDocument[]>();
    assertOk(documentsError, "read the record's approved documents");
    const approvedDocs = approvedRows ?? [];

    const alerts = (existingEvents ?? []).filter((e) => e.event_subtype === 'CLINICAL_ALERT') as ClinicalAlertEvent[];
    const needAlert = documentsNeedingClinicalAlert(approvedDocs, alerts);
    if (needAlert.length > 0) {
      await this.updateRecord(record.id, { clinical_status: 'CRITICAL' });
      await this.send(
        emitted,
        record,
        'EXCEPTION',
        'CLINICAL_ALERT',
        2,
        'Approved result is positive — restricted pending clinical review.',
        { sourceId: needAlert[needAlert.length - 1].id, sourceIds: needAlert.map((doc) => doc.id) },
      );
    }

    // Once cleared there is no deadline left to track; only the clinical check above still applies.
    if (record.status === 'COMPLIANT') return emitted;

    // A negative latest result clears the record. A CRITICAL status (already set, or set just above) is never
    // downgraded by it: the person stays restricted pending clinical review.
    const latest = approvedDocs[approvedDocs.length - 1];
    if (latest && !isPositiveResult(latest) && !subtypesSeen.has('CLEARANCE_RECORDED')) {
      const critical = record.clinical_status === 'CRITICAL' || needAlert.length > 0;
      const clinicalUpdate = critical ? {} : { clinical_status: 'COMPLIANT' };
      // Positive lead time = cleared before the deadline; negative = cleared after (late clearance).
      const leadTimeDays = daysFromTo(todayInManila(today), record.due_date);
      await this.updateRecord(record.id, { status: 'COMPLIANT', cleared_at: today.toISOString(), lead_time_days: leadTimeDays, ...clinicalUpdate });
      await this.send(emitted, record, 'INFORMATIONAL', 'CLEARANCE_RECORDED', 0, 'Negative clearance approved and signed.');
      return emitted; // resolved — no timeline events needed once cleared
    }

    // An approved result is on file, but it is positive, so the person is not cleared: they are waiting for clinical review,
    // not missing a submission. The reminders run "until an approval is recorded" (the business rule), so they stop here.
    // This used to fall through to the timeline below, and people with an approved positive result were told weekly that
    // their clearance was "still pending", then got an overdue breach and a second escalation saying "no approved
    // clearance" (4 such records, 12 messages, found in the 4 December 2026 data check). The clinical alert above is the
    // only reminder-type message that applies to them.
    //
    // One deadline fact still holds: if the FIRST approval came only after the birth month had ended, the deadline was
    // missed, and the on-time rate must count it. So that breach is still recorded (once). An approval on or before the
    // deadline means it was met, and nothing more is sent. The three-month notice ("still no approved clearance") never
    // applies once something is approved.
    // Both timelines compare calendar days in Manila: a date begins at Manila midnight, and the deadline day itself still counts.
    const day = todayInManila(today);
    if (latest) {
      const firstApprovedAt = approvedDocs[0]?.reviewed_at;
      const approvedAfterDeadline = Boolean(firstApprovedAt) && todayInManila(new Date(firstApprovedAt as string)) > record.due_date;
      if (approvedAfterDeadline && day > record.due_date && !subtypesSeen.has('SLA_BREACH')) {
        await this.updateRecord(record.id, { status: 'OVERDUE' });
        await this.send(emitted, record, 'EXCEPTION', 'SLA_BREACH', 2, 'Birth-month deadline passed with no approved clearance.');
      }
      return emitted;
    }

    // Timeline dimension. Every "please submit" reminder waits while a file of theirs is waiting for review: they have done
    // their part. The overdue notice and the three-month notice report a missed date, so they go either way.
    if (day > record.due_date) {
      const daysAfterBirthday = daysFromTo(record.birthday_date, day);
      if (!subtypesSeen.has('SLA_BREACH')) {
        await this.updateRecord(record.id, { status: 'OVERDUE' });
        await this.send(emitted, record, 'EXCEPTION', 'SLA_BREACH', 2, 'Birth-month deadline passed with no approved clearance.');
      } else if (
        // The weekly reminders carry on after the deadline, saying "overdue", until the three-month notice takes over.
        daysAfterBirthday < THREE_MONTHS_DAYS &&
        (await this.weeklyReminderDue(existingEvents, day)) &&
        !isWaiting(await this.filesSent(record.id))
      ) {
        await this.send(emitted, record, 'WARNING', 'OVERDUE_REMINDER', 1, 'Weekly reminder — clearance is overdue, still no submission.');
      }

      // EXCEPTION (not WARNING) — the most severe non-clinical state in the system, and
      // bumping it here also routes it into the escalations queue via the same
      // EXCEPTION handling everything else gets (see NotificationDispatcherService).
      if (daysAfterBirthday >= THREE_MONTHS_DAYS && !subtypesSeen.has('THREE_MONTH_HR_NOTICE')) {
        await this.send(
          emitted,
          record,
          'EXCEPTION',
          'THREE_MONTH_HR_NOTICE',
          2,
          THREE_MONTH_NOTICE_MESSAGE,
        );
      }
    } else if (day >= record.birthday_date) {
      const noBirthdayNotice = !subtypesSeen.has('BIRTHDAY_DUE');
      if (noBirthdayNotice) await this.updateRecord(record.id, { status: 'NON_COMPLIANT' });
      const weekly = day !== record.birthday_date && (await this.weeklyReminderDue(existingEvents, day));
      if (noBirthdayNotice || weekly) {
        const files = await this.filesSent(record.id);
        // The birthday notice is a first notice, so on a later day it goes only to someone who has sent nothing (a missed
        // check). Someone whose file was waiting on the day and turned down afterwards gets the weekly reminder instead.
        const onBirthday = noBirthdayNotice && (day === record.birthday_date || files.length === 0);
        if (!isWaiting(files) && (onBirthday || weekly)) {
          if (onBirthday) await this.send(emitted, record, 'WARNING', 'BIRTHDAY_DUE', 1, 'Birthday reached with no submission yet.');
          else await this.send(emitted, record, 'WARNING', 'WEEKLY_REMINDER', 1, 'Weekly reminder — still no submission.');
        }
      }
    } else if (day >= record.window_open_date) {
      if (!subtypesSeen.has('FIRST_REMINDER')) {
        await this.updateRecord(record.id, { status: 'NON_COMPLIANT' });
        if (!isWaiting(await this.filesSent(record.id))) {
          await this.send(emitted, record, 'WARNING', 'FIRST_REMINDER', 1, 'First reminder — clearance window is now open.');
        }
      }
    }

    return emitted;
  }

  /**
   * Closes an open Critical case after the physician has cleared the person (see ClinicalCaseService, which checks the
   * request and does the follow-through). The person now counts as cleared, and is told in the app.
   *
   * The change is conditional on the record still being CRITICAL, so two administrators closing the same case at the
   * same moment cannot both win: the loser gets `false` and nothing is sent twice. If the person was not already
   * cleared (a positive result leaves the status where it was), the record becomes COMPLIANT as of now, with the lead
   * time measured from when their result was first approved, the same date the normal route would have used (the
   * paper measures the gap between the due date and the submission). Someone already cleared by an earlier negative
   * result keeps the date they were cleared.
   *
   * The event is INFORMATIONAL, so it reaches the person's bell only (no text, no email). It carries the physician's
   * name, the day and the note in its payload, which no person-facing query selects; the message holds no clinical detail.
   */
  async closeCriticalCase(
    record: ComplianceRecordRow,
    closure: CriticalCaseClosure,
    firstApprovedAt: string | null,
    now: Date,
  ): Promise<boolean> {
    const patch: Record<string, unknown> = { clinical_status: 'COMPLIANT' };
    if (record.status !== 'COMPLIANT') {
      const submittedAt = firstApprovedAt ? new Date(firstApprovedAt) : now;
      Object.assign(patch, {
        status: 'COMPLIANT',
        cleared_at: now.toISOString(),
        lead_time_days: daysFromTo(todayInManila(submittedAt), record.due_date),
      });
    }
    const { data, error } = await this.supabaseService
      .getClient()
      .from('compliance_records')
      .update(patch)
      .eq('id', record.id)
      .eq('clinical_status', 'CRITICAL')
      .select('id');
    if (error) throw error;
    if (!data || data.length === 0) return false;

    await this.emit(
      record,
      'INFORMATIONAL',
      'CRITICAL_CASE_CLOSED',
      0,
      // Closing an earlier year's case says nothing about this year's exam, so the notice must not either.
      record.cycle_year < manilaYear(now)
        ? `Your clinical follow-up from ${record.cycle_year} is complete.`
        : 'Your clinical follow-up is complete. Your annual TB clearance is now recorded as cleared.',
      {
        physicianName: closure.physicianName,
        clearanceDate: closure.clearanceDate,
        note: closure.note,
        recordedById: closure.recordedById,
      },
    );
    return true;
  }

  /** PEP logs aren't compliance_records — de-dup is by payload.sourceId instead of compliance_record_id. */
  async classifyPepFollowUp(log: PepLogRow): Promise<boolean> {
    const already = await this.hasSourceEvent(log.id, { failOnError: true });
    if (already) return false;

    const recorded = await this.emitOther(
      log.employee_id,
      'WARNING',
      'PEP_FOLLOWUP_MISSED',
      1,
      `Post-exposure prophylaxis follow-up for "${log.exposure_type}" (exposed ${log.exposure_date}) is overdue.`,
      log.id,
    );
    if (!recorded) throw new Error('The overdue follow-up notice could not be recorded.');
    return true;
  }

  async classifyImmunizationOverdue(dose: ImmunizationRow): Promise<boolean> {
    const already = await this.hasSourceEvent(dose.id, { failOnError: true });
    if (already) return false;

    const recorded = await this.emitOther(
      dose.employee_id,
      'WARNING',
      'IMMUNIZATION_OVERDUE',
      1,
      `Next ${dose.vaccine_type} dose (after dose ${dose.dose}, administered ${dose.administered_date}) is overdue.`,
      dose.id,
    );
    if (!recorded) throw new Error('The overdue dose notice could not be recorded.');
    return true;
  }

  /** Called directly from DocumentsService.review() on reject — not part of the
   * daily classify() sweep, since a rejection is a one-off reviewer action, not
   * something that gets re-detected by scanning compliance_records. De-duped on
   * documentId like PEP/immunization above, though in practice a document can
   * only ever be reviewed once (documents.service.ts guards against re-review). */
  async classifyDocumentRejected(documentId: string, employeeId: string, reason: string): Promise<boolean> {
    const already = await this.hasSourceEvent(documentId);
    if (already) return false;

    await this.emitOther(
      employeeId,
      'WARNING',
      'DOCUMENT_REJECTED',
      1,
      `Your submitted document was not approved: ${reason}`,
      documentId,
    );
    return true;
  }

  /** Called from DocumentsService.review() when an administrator approves a Hep B titer, so the person is told (before, an
   * approval changed nothing they could see, and a non-reactive result raised no follow-up). A titer is not tied to a
   * compliance record, so the daily scan never sees it; like a rejection this is a one-off reviewer action, de-duped on the
   * document id. A reactive (immune) result is INFORMATIONAL: the bell only, since nothing is asked of the person. A
   * non-reactive result is a WARNING, so it also goes out by text and email: the person needs to speak to someone.
   * Neither message states the result, because a text or an email can be read on a shared screen (the same rule as the
   * clinical alert); the person's own record shows it. Any other value does nothing: only the reviewer's two readings exist. */
  async classifyHepBTiterApproved(documentId: string, employeeId: string, titerResult: string): Promise<boolean> {
    if (titerResult !== 'REACTIVE' && titerResult !== 'NON_REACTIVE') return false;
    const already = await this.hasSourceEvent(documentId);
    if (already) return false;

    if (titerResult === 'NON_REACTIVE') {
      await this.emitOther(employeeId, 'WARNING', 'HEPB_TITER_FOLLOW_UP', 1, HEPB_TITER_FOLLOW_UP_MESSAGE, documentId);
    } else {
      await this.emitOther(employeeId, 'INFORMATIONAL', 'HEPB_TITER_APPROVED', 0, HEPB_TITER_APPROVED_MESSAGE, documentId);
    }
    return true;
  }

  /** Called from DocumentsService.review() when an administrator approves an uploaded immunization certificate, so the person is
   * told (before this existed an approval changed nothing they could see, the same gap the Hep B titer notice closed). The vaccine
   * and dose are already on their record by now. A one-off reviewer action like a rejection, de-duped on the document id.
   * INFORMATIONAL: in the app only, because nothing is asked of the person. */
  async classifyImmunizationApproved(documentId: string, employeeId: string, vaccine: string, dose: number): Promise<boolean> {
    const already = await this.hasSourceEvent(documentId);
    if (already) return false;

    await this.emitOther(employeeId, 'INFORMATIONAL', 'IMMUNIZATION_APPROVED', 0, immunizationApprovedMessage(vaccine, dose), documentId);
    return true;
  }

  /** Called from ChangeRequestsService when an administrator approves or rejects a request, so the person who asked is told
   * (before, they only found out by opening Account Settings). An INFORMATIONAL event: it needs no response, so it goes to
   * the in-app list only, never SMS or email (the paper's Informational tier includes "a personnel record changes normally").
   * De-duped on the request id. `message` is the text the person reads. */
  async classifyChangeRequestDecided(requestId: string, employeeId: string, outcome: 'APPROVED' | 'REJECTED', message: string): Promise<boolean> {
    const already = await this.hasSourceEvent(requestId);
    if (already) return false;

    await this.emitOther(employeeId, 'INFORMATIONAL', outcome === 'APPROVED' ? 'CHANGE_REQUEST_APPROVED' : 'CHANGE_REQUEST_REJECTED', 0, message, requestId);
    return true;
  }

  /** `failOnError` is for the scan: a lookup that fails must not read as "not sent yet" and send the notice again. The
   * reviewer-action notices keep going as before, because the decision they report is already saved. */
  private async hasSourceEvent(sourceId: string, options: { failOnError?: boolean } = {}): Promise<boolean> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('events')
      .select('id')
      .eq('payload->>sourceId', sourceId)
      .limit(1)
      .maybeSingle();
    if (options.failOnError) assertOk(error, 'look up the earlier notice');
    return Boolean(data);
  }

  /** Whether weekly reminders go out at all, and how many days apart, come from the APE SLA row (they used to be a
   * hard-coded 7). The birthday-day and overdue notices do not depend on this. `events` is newest first. */
  private async weeklyReminderDue(events: { event_subtype: string; detected_at: string }[] | null, day: string): Promise<boolean> {
    const sla = await this.slaSettingsService.getApe();
    const last = events?.find((event) => WEEKLY_CLOCK.includes(event.event_subtype));
    const daysSince = last ? daysFromTo(todayInManila(new Date(last.detected_at)), day) : Infinity;
    return sla.weeklyReminderEnabled && daysSince >= sla.weeklyReminderIntervalDays;
  }

  /** The exam files sent for this record, whatever became of them. */
  private async filesSent(recordId: string): Promise<{ review_status: string }[]> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('documents')
      .select('review_status')
      .eq('compliance_record_id', recordId);
    assertOk(error, "read the record's submitted files");
    return data ?? [];
  }

  /** A status change made by the engine. It is saved before its notice is recorded: if the change fails nothing is recorded,
   * so the next scan does both again (a recorded notice is never repeated, so the other order left the status wrong for good). */
  private async updateRecord(recordId: string, patch: Record<string, unknown>) {
    const { error } = await this.supabaseService.getClient().from('compliance_records').update(patch).eq('id', recordId);
    assertOk(error, "save the record's status");
  }

  /** Records a notice from classify(): counted only when this run recorded it, and a failure stops the record. */
  private async send(
    emitted: EventSubtype[],
    record: ComplianceRecordRow,
    eventType: EventType,
    subtype: EventSubtype,
    severity: number,
    message: string,
    payload?: Record<string, unknown>,
  ) {
    const outcome = await this.emit(record, eventType, subtype, severity, message, payload);
    if (outcome === 'failed') throw new Error(`The ${subtype} notice could not be recorded.`);
    if (outcome === 'sent') emitted.push(subtype);
  }

  private async emitOther(
    employeeId: string,
    eventType: EventType,
    subtype: EventSubtype,
    severity: number,
    message: string,
    sourceId: string,
  ): Promise<boolean> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('events')
      .insert({
        employee_id: employeeId,
        compliance_record_id: null,
        event_type: eventType,
        event_subtype: subtype,
        severity,
        message,
        source: 'monitoring-engine',
        payload: { sourceId },
      })
      .select('id, employee_id, compliance_record_id, event_type, event_subtype, severity, message, detected_at')
      .single();

    if (error) {
      this.logger.error(`Failed to emit ${subtype} for source ${sourceId}: ${error.message}`);
      return false;
    }

    await this.notificationDispatcherService.handleEvent(data);
    return true;
  }

  private async emit(
    record: ComplianceRecordRow,
    eventType: EventType,
    subtype: EventSubtype,
    severity: number,
    message: string,
    payload?: Record<string, unknown>,
  ): Promise<EmitOutcome> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('events')
      .insert({
        employee_id: record.employee_id,
        compliance_record_id: record.id,
        event_type: eventType,
        event_subtype: subtype,
        severity,
        message,
        source: 'monitoring-engine',
        ...(payload ? { payload } : {}),
      })
      .select('id, employee_id, compliance_record_id, event_type, event_subtype, severity, message, detected_at')
      .single();

    if (error) {
      // 23505 = unique violation from events_one_shot_per_record_idx. Another run (a second backend on the same
      // database, a manual scan, or the check made right after a document review) recorded this same one-shot event a
      // moment earlier, and that run is the one that sends the notices and opens the escalation. Skipping here is the
      // de-dup rule working, not a failure: nothing is dispatched a second time, and it is not logged as an error.
      if (error.code === '23505') {
        this.logger.log(`${subtype} for record ${record.id} was already recorded by another run; nothing sent twice.`);
        return 'duplicate';
      }
      this.logger.error(`Failed to emit ${subtype} for record ${record.id}: ${error.message}`);
      return 'failed';
    }

    await this.notificationDispatcherService.handleEvent(data);
    return 'sent';
  }
}
