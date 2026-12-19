export interface MonthlyPoint {
  label: string;
  value: number;
}

export interface ScreeningChecklistItem {
  key: 'APE' | 'HEPB_TITER' | 'IMMUNIZATION';
  label: string;
  status: 'VERIFIED' | 'DUE' | 'MISSING';
  detail: string | null;
  /** Why the document was rejected, when that is what the row is waiting on. Optional so an older client
   * (or an older backend answering a newer client) simply doesn't have it. */
  reason?: string | null;
  /** True on the Hep B row when the approved titer needs a follow-up. The row's status stays VERIFIED so the progress count
   * is unchanged; the screen shows the detail text instead of "Verified". Optional, so an older client simply ignores it. */
  followUp?: boolean;
  /** True when sending a document for this row is what the person can do now. False once it is verified, waiting for
   * review or under clinical review. Optional, so an older client simply ignores it. */
  canSubmit?: boolean;
}

export interface ScreeningProgress {
  verifiedCount: number;
  total: number;
  percent: number;
  items: ScreeningChecklistItem[];
}

/** Where the person stands on their exam: the status card at the top of the staff dashboard (`clearance-status.ts`). */
export interface ClearanceStatus {
  state: 'CLINICAL_REVIEW' | 'CLEARED' | 'OVERDUE' | 'WAITING_REVIEW' | 'SENT_BACK' | 'DUE_SOON' | 'NOT_DUE' | 'NO_SCHEDULE';
  cycleYear: number;
  dueDate: string | null;
  /** The day of the first reminder. */
  windowOpenDate: string | null;
  /** Next year's deadline, only once cleared. */
  nextDueDate: string | null;
  /** Calendar days from today (Manila) to the deadline; negative once it has passed. */
  daysLeft: number | null;
  /** What became of this exam's X-ray upload. */
  submission: 'NONE' | 'PENDING' | 'REJECTED';
  /** The Manila day the waiting upload was sent. */
  sentOn: string | null;
  /** Why it was sent back, in the reviewer's words. */
  reason: string | null;
}

/** The person's own dates still ahead. A post-exposure follow-up is only its date: no exposure details. */
export interface Upcoming {
  nextDose: { vaccine: string; date: string } | null;
  exposureFollowUp: { date: string; overdue: boolean } | null;
}

/** One overdue person in the unit head's section: just what the dashboard list shows. */
export interface SectionPerson {
  employeeId: string;
  fullName: string;
  jobTitle: string | null;
  /** CRITICAL when a positive result or an open case needs clinical action, even if the paperwork came in on time. */
  status: 'CRITICAL' | 'OVERDUE';
  dueDate: string;
}

/** A unit head's own section, in the registry's three words (`common/clearance-bucket.ts`), built from the registry's own rows
 * (`section-overview.ts`) so the dashboard and the registry's filter chips cannot disagree. */
export interface SectionOverview {
  total: number;
  counts: { upToDate: number; dueSoon: number; overdue: number };
  /** The overdue people (a Critical case counts as overdue): Critical first, then the longest overdue; capped at SECTION_ACTION_LIMIT.
   * `counts.overdue` is the true number. */
  needsAction: SectionPerson[];
}

export interface StaffOverview {
  role: 'staff';
  employeeId: string;
  nextDue: { date: string; progressPercent: number; triggerLabel: string } | null;
  /** The section's name, for everyone. */
  department: { name: string; code: string };
  /** The unit head's own section. Not sent to plain staff, who see only their own record. `null` when it could not be read just now
   * (the rest of the page still loads), so the screen can say so instead of showing zeros. */
  section?: SectionOverview | null;
  pendingActions: string;
  screeningProgress: ScreeningProgress;
  clearance: ClearanceStatus;
  upcoming: Upcoming;
}

/** Where a current-cycle record stands for the admin landing page's charts. "Up to date" is cleared, or
 * not cleared but with the deadline more than DUE_SOON_DAYS away; "overdue" is past the deadline uncleared. */
export type ClearanceBucket = 'UP_TO_DATE' | 'DUE_SOON' | 'OVERDUE';

export interface DepartmentClearance {
  name: string;
  code: string;
  upToDate: number;
  dueSoon: number;
  overdue: number;
}

export interface FollowUpEntry {
  recordId: string;
  employeeId: string;
  fullName: string;
  department: string;
  module: string;
  dueDate: string;
  lastReminderAt: string | null;
}

/** How quickly escalations are acknowledged this cycle (paper p.12: the time from an Exception Event's detection to the
 * acknowledgment). The average counts only escalations that WERE acknowledged, so `waiting` is shown beside it: an average
 * of the quick ones must not hide escalations nobody has answered. */
export interface AcknowledgmentStats {
  /** Average whole minutes from an escalation opening to its acknowledgment; null when none has been acknowledged yet. */
  averageMinutes: number | null;
  /** Escalations raised this cycle that someone has acknowledged (including ones resolved afterwards). */
  acknowledged: number;
  /** Escalations of any year still OPEN, i.e. nobody has acknowledged them. */
  waiting: number;
}

/** How early or late this cycle's clearances were against the birth-month deadline (paper p.12: "the lead time between the
 * birth-month due date and the actual clearance submission"). Worked out from the day each cleared exam file was uploaded
 * (Manila), not from the approval day. A positive number is days before the deadline; negative is days after it. */
export interface LeadTimeStats {
  /** Average whole days (rounded) across the clearances measured; null when none could be measured yet. */
  averageDays: number | null;
  /** Cleared exams this cycle whose upload day could be read, i.e. the ones the average is made of. */
  measured: number;
  /** Of those, how many were uploaded on or before the deadline day. */
  onTime: number;
  /** Of those, how many were uploaded after the deadline day. */
  late: number;
}

export interface AdminOverview {
  role: 'admin';
  /** targetPercent is the clearance-rate goal stored on the APE SLA row (a whole percent, default 95). */
  hospitalCompliance: { rate: number; trendDelta: number; targetPercent: number };
  /** Whether weekly reminders are on and how many days apart (APE SLA row), so the page does not say "weekly" when it is not. */
  reminderCadence: { enabled: boolean; intervalDays: number; paused?: boolean };
  totalPersonnel: number;
  criticalCases: number;
  annualClearanceProgress: { rate: number; monthlyBreakdown: MonthlyPoint[] };
  /** % of active staff with a record in the current cycle. */
  trackedPercent: number;
  /** Final clearance rate of the previous cycle, or null when there was no previous cycle on file. */
  previousCycleRate: number | null;
  clearanceCounts: { upToDate: number; dueSoon: number; overdue: number };
  departmentClearance: DepartmentClearance[];
  /** Overdue personnel, most overdue first, capped at FOLLOW_UP_LIMIT; followUpTotal is the uncapped count. */
  followUps: FollowUpEntry[];
  followUpTotal: number;
  /** Time-to-acknowledge for escalations; null when it could not be read (the rest of the page still loads). */
  acknowledgment: AcknowledgmentStats | null;
  /** Lead time of this cycle's clearances; null when it could not be read (the rest of the page still loads). */
  leadTime: LeadTimeStats | null;
  /** People who asked to be added and are waiting for an answer. */
  signupRequestsWaiting: number;
}
