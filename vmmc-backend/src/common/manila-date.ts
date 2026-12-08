/**
 * Every "today", "this year" and "how many days" in the system is a calendar day in the Philippines, where the hospital is.
 * The server clock runs on UTC, which is still "yesterday" until 8 a.m. in Manila (the daily scan starts right at that
 * hour, and used to run at midnight). Manila is UTC+8 all year (no daylight saving).
 */
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The date (YYYY-MM-DD) it is in Manila at this moment. */
export function todayInManila(now: Date = new Date()): string {
  return new Date(now.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

/** The hour of the day (0 to 23) it is in Manila. */
export function manilaHour(now: Date = new Date()): number {
  return new Date(now.getTime() + MANILA_OFFSET_MS).getUTCHours();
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
