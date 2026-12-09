import type { ClearanceBucket } from '../dashboard/types';

/**
 * Where a person's current exam stands, as one of three words: up to date (cleared), due soon, overdue. One rule for every
 * screen that says it: the administrator's Health Overview charts (`clearanceBucket`), the administrator's registry and the
 * unit head's section registry (`apeBucket`). It used to live inside two services, and the tracker could not reach it without
 * a circular import, so it sits here with no imports from any service.
 */

/** A person who is not cleared counts as "due soon" from this many days before the deadline (the paper's "Upcoming Due (15 Days)"). */
export const DUE_SOON_DAYS = 15;

export function clearanceBucket(record: { status: string; due_date: string }, today: string): ClearanceBucket {
  if (record.status === 'COMPLIANT') return 'UP_TO_DATE';
  if (record.status === 'OVERDUE' || record.due_date < today) return 'OVERDUE';
  const daysLeft = (Date.parse(record.due_date) - Date.parse(today)) / 86_400_000;
  return daysLeft <= DUE_SOON_DAYS ? 'DUE_SOON' : 'UP_TO_DATE';
}

/** The compliance-timeline bucket, tightened for a pill that reads "Up to Date / Cleared":
 *  - a CRITICAL clinical status always needs action: a positive result is not "up to date" just because
 *    the paperwork arrived on time;
 *  - only someone actually cleared this cycle is up to date. `clearanceBucket` (used by the Health Overview
 *    charts) files an uncleared person with a distant deadline under UP_TO_DATE; here that person is
 *    "upcoming" instead, so a row never says "cleared" beside a "Not cleared" action. */
export function apeBucket(record: { status: string; clinical_status: string; due_date: string }, todayIso: string): ClearanceBucket {
  if (record.clinical_status === 'CRITICAL') return 'OVERDUE';
  const bucket = clearanceBucket(record, todayIso);
  return bucket === 'UP_TO_DATE' && record.status !== 'COMPLIANT' ? 'DUE_SOON' : bucket;
}
