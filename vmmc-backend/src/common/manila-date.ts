/**
 * Every "today", "this year" and "how many days" in the system is a calendar day in the Philippines, where the hospital is.
 * The server clock runs on UTC, which is still "yesterday" until 8 a.m. in Manila, and the nightly scan runs at midnight
 * Manila, inside those eight hours. Manila is UTC+8 all year (no daylight saving).
 */
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The date (YYYY-MM-DD) it is in Manila at this moment. */
export function todayInManila(now: Date = new Date()): string {
  return new Date(now.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

/** The year it is in Manila: the compliance cycle year. */
export function manilaYear(now: Date = new Date()): number {
  return Number(todayInManila(now).slice(0, 4));
}

/** Whole calendar days from one date to another (both YYYY-MM-DD). Negative when `to` is the earlier one. */
export function daysFromTo(from: string, to: string): number {
  return Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY_MS);
}

/** The moment a Manila date begins, as a stored timestamp, for filtering rows by day. */
export function manilaDayStart(day: string): string {
  return new Date(`${day}T00:00:00+08:00`).toISOString();
}
