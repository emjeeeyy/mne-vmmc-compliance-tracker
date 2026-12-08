import type { EventSubtype } from '../monitoring/types';

/** Notices that are never texted: informational ones stay in the app, and an escalation notice goes by app and email. */
type NeverTexted =
  | 'WINDOW_OPENED'
  | 'CLEARANCE_RECORDED'
  | 'CHANGE_REQUEST_APPROVED'
  | 'CHANGE_REQUEST_REJECTED'
  | 'ESCALATION_NOTICE'
  | 'CRITICAL_CASE_CLOSED'
  | 'HEPB_TITER_APPROVED'
  | 'IMMUNIZATION_APPROVED';

/**
 * What each text message says. A text shows on a locked phone and passes through the SMS company, so it carries no health
 * detail (no result, vaccine name, exposure or reviewer's words), only what to do. The app and the email keep the details.
 * Each one fits in a single 160-character text together with the "VMMC TB DOTS" header iProg adds.
 * Typed by subtype, so a new kind of notice does not compile until someone decides what its text says.
 */
export const SMS_TEXTS: Record<Exclude<EventSubtype, NeverTexted>, string> = {
  // The reminders carry no detail and keep the email's words.
  FIRST_REMINDER:
    'Reminder: your annual clearance window is open, please submit your results.',
  BIRTHDAY_DUE:
    'Your clearance is due by the end of this month. Please submit your results as soon as possible.',
  WEEKLY_REMINDER: 'Reminder: your annual clearance is still pending.',
  SLA_BREACH:
    'Your clearance deadline has passed without an approved submission.',
  OVERDUE_REMINDER:
    'Reminder: your annual clearance is overdue. Please submit your results as soon as possible.',
  THREE_MONTH_HR_NOTICE:
    'Your clearance is still not approved 3 months after your birthday, so it is flagged for follow-up. Please submit your results now.',
  MANUAL_REMINDER:
    'Reminder from TB DOTS: your annual clearance is overdue. Please submit your results as soon as possible.',
  CLINICAL_ALERT:
    'Urgent: please contact TB DOTS today. Details are in the VMMC app.',
  PEP_FOLLOWUP_MISSED:
    'A health follow up is overdue. Please open the VMMC app for details.',
  IMMUNIZATION_OVERDUE:
    'A vaccine dose is overdue. Please open the VMMC app for details.',
  DOCUMENT_REJECTED:
    'Your document was not approved. Open the VMMC app to see why and send it again.',
  HEPB_TITER_FOLLOW_UP:
    'A result needs a follow up. Please open the VMMC app for details.',
};

/** For a kind of notice with no wording of its own: the notice itself is never texted. */
const FALLBACK = 'You have a new notice. Please open the VMMC app.';

export function smsText(subtype: string): string {
  return (SMS_TEXTS as Record<string, string | undefined>)[subtype] ?? FALLBACK;
}
