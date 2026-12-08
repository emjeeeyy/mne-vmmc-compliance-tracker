import { PEP_TERMINAL } from '../common/pep-status';
import type { DoseRow } from './dashboard.service';
import type { Upcoming } from './types';

/** The person's own exposure rows, trimmed to what the date needs: nothing about the exposure itself is read. */
export interface FollowUpRow {
  prophylaxis_status: string;
  follow_up_date: string | null;
}

/** Only the latest dose of each vaccine speaks for it (a newer dose supersedes what an older one said). Newest first. */
export function latestPerVaccine(rows: DoseRow[]): DoseRow[] {
  const newestFirst = [...rows].sort(
    (a, b) => (b.administered_date ?? '').localeCompare(a.administered_date ?? '') || (b.dose ?? 0) - (a.dose ?? 0),
  );
  const latest = new Map<string, DoseRow>();
  for (const row of newestFirst) {
    const key = row.vaccine_type.trim().toLowerCase();
    if (!latest.has(key)) latest.set(key, row);
  }
  return [...latest.values()];
}

/** The soonest vaccine date still ahead. A date already past is the Immunization row's business: it says "Due". */
export function nextDose(rows: DoseRow[], today: string): Upcoming['nextDose'] {
  const [soonest] = latestPerVaccine(rows)
    .filter((d) => d.next_due_date && d.next_due_date >= today)
    .sort((a, b) => a.next_due_date!.localeCompare(b.next_due_date!));
  return soonest ? { vaccine: soonest.vaccine_type.trim(), date: soonest.next_due_date! } : null;
}

/** The earliest follow-up date of an exposure that is still being followed, and whether it has passed. */
export function exposureFollowUp(logs: FollowUpRow[], today: string): Upcoming['exposureFollowUp'] {
  const [date] = logs
    .filter((log) => !PEP_TERMINAL.includes(log.prophylaxis_status))
    .map((log) => log.follow_up_date)
    .filter((day): day is string => Boolean(day))
    .sort();
  return date ? { date, overdue: date < today } : null;
}
