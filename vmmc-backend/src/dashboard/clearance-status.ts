import { daysFromTo, manilaYear, todayInManila } from '../common/manila-date';
import type { ClearanceStatus } from './types';

/** This year's compliance record, as far as the status card needs it. */
export interface OwnRecord {
  id: string;
  status: string;
  clinical_status: string;
  due_date: string;
  window_open_date: string;
}

/** One of the person's APE (chest X-ray) uploads. */
export interface ApeUploadRow {
  compliance_record_id: string | null;
  review_status: string;
  rejection_reason?: string | null;
  uploaded_at: string;
}

/** The uploads that belong to this year: linked to this year's record, or not linked yet and sent this year (Manila). */
function thisCycleUploads(rows: ApeUploadRow[], record: OwnRecord | null, cycleYear: number): ApeUploadRow[] {
  return rows
    .filter((row) =>
      row.compliance_record_id ? row.compliance_record_id === record?.id : manilaYear(new Date(row.uploaded_at)) === cycleYear,
    )
    .sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
}

/**
 * The one answer behind the staff dashboard's status card and its X-ray row: where the person stands this year.
 * The order matters, first match wins: a positive result that is not closed (this year's or an earlier one) outranks
 * "cleared"; past the deadline stays overdue until something is approved (the paper's rule), even while an upload waits.
 * A pure function (no database), like `buildScreeningProgress`.
 */
export function buildClearanceStatus(input: {
  cycleYear: number;
  record: OwnRecord | null;
  uploads: ApeUploadRow[];
  /** A Critical case still open from before this year (`common/open-cases.ts`). */
  earlierOpenCase: boolean;
  today?: string;
}): ClearanceStatus {
  const { cycleYear, record, earlierOpenCase } = input;
  const today = input.today ?? todayInManila();

  const uploads = thisCycleUploads(input.uploads, record, cycleYear);
  const waiting = uploads.find((u) => u.review_status === 'PENDING');
  // Once something was approved, an older rejection is history, not something to resend.
  const rejected = uploads.some((u) => u.review_status === 'APPROVED') ? undefined : uploads.find((u) => u.review_status === 'REJECTED');
  const submission: ClearanceStatus['submission'] = waiting ? 'PENDING' : rejected ? 'REJECTED' : 'NONE';

  const state: ClearanceStatus['state'] =
    record?.clinical_status === 'CRITICAL' || earlierOpenCase
      ? 'CLINICAL_REVIEW'
      : record?.status === 'COMPLIANT'
        ? 'CLEARED'
        : record && (record.status === 'OVERDUE' || record.due_date < today)
          ? 'OVERDUE'
          : submission === 'PENDING'
            ? 'WAITING_REVIEW'
            : submission === 'REJECTED'
              ? 'SENT_BACK'
              : !record
                ? 'NO_SCHEDULE'
                : today >= record.window_open_date
                  ? 'DUE_SOON'
                  : 'NOT_DUE';

  return {
    state,
    cycleYear,
    dueDate: record?.due_date ?? null,
    windowOpenDate: record?.window_open_date ?? null,
    // The deadline is the end of the birth month, so next year's is the end of the same month (day 0 of the month after).
    nextDueDate:
      state === 'CLEARED' && record
        ? new Date(Date.UTC(cycleYear + 1, Number(record.due_date.slice(5, 7)), 0)).toISOString().slice(0, 10)
        : null,
    daysLeft: record ? daysFromTo(today, record.due_date) : null,
    submission,
    sentOn: waiting ? todayInManila(new Date(waiting.uploaded_at)) : null,
    reason: submission === 'REJECTED' ? rejected?.rejection_reason?.trim() || null : null,
  };
}
