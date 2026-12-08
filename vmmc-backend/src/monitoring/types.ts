export type EventType = 'INFORMATIONAL' | 'WARNING' | 'EXCEPTION';

export type EventSubtype =
  // No longer emitted (it fired on a record's first scan, not on the real window date; FIRST_REMINDER is the real
  // "window open" message). Kept in the union because old rows exist in the append-only `events` table.
  | 'WINDOW_OPENED'
  | 'CLEARANCE_RECORDED'
  | 'FIRST_REMINDER'
  | 'BIRTHDAY_DUE'
  | 'WEEKLY_REMINDER'
  // The weekly reminder after the deadline, up to the three-month notice. Its own subtype so the words can say "overdue".
  | 'OVERDUE_REMINDER'
  | 'THREE_MONTH_HR_NOTICE'
  | 'SLA_BREACH'
  | 'CLINICAL_ALERT'
  | 'PEP_FOLLOWUP_MISSED'
  | 'IMMUNIZATION_OVERDUE'
  | 'DOCUMENT_REJECTED'
  | 'MANUAL_REMINDER'
  // Told to the person whose change request (job title, birth date, status, department) an administrator just decided.
  | 'CHANGE_REQUEST_APPROVED'
  | 'CHANGE_REQUEST_REJECTED'
  // Told to the unit head and to every administrator when an escalation is opened for someone else's Exception event.
  // One event per person told, so each one's bell, email and delivery record are their own.
  | 'ESCALATION_NOTICE'
  // Told to the person whose open Critical case an administrator closed after recording the physician's clearance.
  // Its payload is the evidence: the physician's name, the day, the note and who recorded it.
  | 'CRITICAL_CASE_CLOSED'
  // Told to the person whose Hep B titer an administrator just approved. A reactive (immune) result is INFORMATIONAL (the
  // app only); a non-reactive one is a WARNING that also goes out by text and email, because the person has to act on it.
  // Neither message states the result.
  | 'HEPB_TITER_APPROVED'
  | 'HEPB_TITER_FOLLOW_UP'
  // Told to the person whose uploaded immunization certificate an administrator just approved (the vaccine and dose were recorded
  // from it). INFORMATIONAL: the app only, nothing is asked of the person. A rejected certificate gets DOCUMENT_REJECTED like any
  // other document.
  | 'IMMUNIZATION_APPROVED';

export interface ComplianceRecordRow {
  id: string;
  employee_id: string;
  cycle_year: number;
  birthday_date: string;
  window_open_date: string;
  due_date: string;
  status: 'COMPLIANT' | 'PENDING' | 'NON_COMPLIANT' | 'OVERDUE';
  clinical_status: 'COMPLIANT' | 'CRITICAL' | 'PENDING';
}
