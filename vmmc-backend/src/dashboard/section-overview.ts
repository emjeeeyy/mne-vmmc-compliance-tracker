import type { TrackerEntry } from '../compliance/types';
import type { SectionOverview, SectionPerson } from './types';

/** How many overdue people the dashboard lists. The registry holds the rest; the count beside it is always the true one. */
export const SECTION_ACTION_LIMIT = 10;

/** The fields of a tracker row that the unit head's section summary reads. */
export type SectionSource = Pick<TrackerEntry, 'employeeId' | 'fullName' | 'jobTitle' | 'status' | 'clinicalStatus' | 'dueDate' | 'bucket'>;

function toPerson(entry: SectionSource): SectionPerson {
  return {
    employeeId: entry.employeeId,
    fullName: entry.fullName,
    jobTitle: entry.jobTitle,
    status: entry.clinicalStatus === 'CRITICAL' ? 'CRITICAL' : 'OVERDUE',
    dueDate: entry.dueDate,
  };
}

/**
 * What a unit head sees about their own section on the dashboard: how many people are Cleared, Due Soon and Overdue, and who
 * the overdue ones are (the paper's own test for this screen is "the unit head finds all Overdue employees on the dashboard").
 *
 * It is built from the rows the registry is built from (`ComplianceRecordService.getTracker`) and reads the word each row
 * already carries (`bucket`, `common/clearance-bucket.ts`), so the dashboard and the registry's filter chips cannot disagree.
 * Pure (no database access), so the counting and the order are tested directly.
 */
export function buildSectionOverview(entries: SectionSource[]): SectionOverview {
  const counts = { upToDate: 0, dueSoon: 0, overdue: 0 };
  const late: SectionSource[] = [];
  for (const entry of entries) {
    if (entry.bucket === 'OVERDUE') {
      counts.overdue++;
      late.push(entry);
    } else if (entry.bucket === 'DUE_SOON') {
      counts.dueSoon++;
    } else {
      counts.upToDate++;
    }
  }

  // Critical cases first, then whoever has been overdue the longest, then by name. `late` is a copy, so the caller's list keeps its order.
  late.sort(
    (a, b) =>
      Number(b.clinicalStatus === 'CRITICAL') - Number(a.clinicalStatus === 'CRITICAL') ||
      a.dueDate.localeCompare(b.dueDate) ||
      a.fullName.localeCompare(b.fullName),
  );

  return { total: entries.length, counts, needsAction: late.slice(0, SECTION_ACTION_LIMIT).map(toPerson) };
}
