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

export interface StaffOverview {
  role: 'staff';
  employeeId: string;
  nextDue: { date: string; progressPercent: number; triggerLabel: string } | null;
  /** The section's name for everyone; its two figures for a unit head only. */
  department: { name: string; code: string; complianceRate?: number; pendingStaffCount?: number };
  /** These four are the unit head's department figures. Plain staff see only their own record, so they are not sent. */
  urgentActiveActions?: number;
  registryCompliance?: number;
  reportsVerifiedToday?: number;
  monthlyTrend?: MonthlyPoint[];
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
  /** People who asked to be added and are waiting for an answer. */
  signupRequestsWaiting: number;
}
