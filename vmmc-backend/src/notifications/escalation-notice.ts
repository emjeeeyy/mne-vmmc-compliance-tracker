/**
 * What the unit head and the administrators are told when an escalation is opened (paper pp.10 and 50: the Exception tier
 * "logs an open escalation for the Department Head and the TB DOTS Administrator").
 *
 * Kept as plain functions so the wording is tested directly. The text names the person and the reason and says where to act,
 * and nothing else: no test result and no document, because the same text goes out in an email.
 */

export type EscalationRecipientRole = 'UNIT_HEAD' | 'ADMIN';

export interface EscalationSubject {
  fullName: string;
  employeeId: string;
  departmentName: string;
}

/** Short reason shown in the email's detail table. */
export function escalationReason(subtype: string): string {
  switch (subtype) {
    case 'SLA_BREACH':
      return 'Missed the annual clearance deadline';
    case 'THREE_MONTH_HR_NOTICE':
      return 'No approved clearance 3 months after the birthday';
    case 'CLINICAL_ALERT':
      return 'Clinical alert open';
    default:
      return 'Follow-up needed';
  }
}

function longDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function whatHappened(subtype: string, dueDate: string | null): string {
  switch (subtype) {
    case 'SLA_BREACH':
      return dueDate
        ? `The clearance deadline of ${longDate(dueDate)} has passed with no approved clearance.`
        : 'The clearance deadline has passed with no approved clearance.';
    case 'THREE_MONTH_HR_NOTICE':
      return 'There is still no approved clearance 3 months after their birthday.';
    case 'CLINICAL_ALERT':
      return 'A clinical alert is open and needs follow-up.';
    default:
      return 'This needs follow-up.';
  }
}

/** The unit head acts from their dashboard; an administrator acts from the Escalations list in Notifications. */
function whereToAct(role: EscalationRecipientRole): string {
  return role === 'UNIT_HEAD'
    ? 'Please acknowledge it on your dashboard.'
    : 'Open Escalations in Notifications to follow it up.';
}

export function escalationNoticeMessage(params: {
  subtype: string;
  subject: EscalationSubject;
  recipientRole: EscalationRecipientRole;
  dueDate: string | null;
}): string {
  const { subtype, subject, recipientRole, dueDate } = params;
  return `Escalation opened for ${subject.fullName} (${subject.employeeId}, ${subject.departmentName}). ${whatHappened(subtype, dueDate)} ${whereToAct(recipientRole)}`;
}
