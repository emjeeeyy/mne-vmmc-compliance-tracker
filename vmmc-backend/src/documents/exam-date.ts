import { BadRequestException } from '@nestjs/common';

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Today's date (YYYY-MM-DD) in the Philippines, where the hospital is. The server clock runs on UTC, which is still
 * "yesterday" until 8 a.m. in Manila, so a person entering today's exam in the early morning must not be refused. */
export function todayInManila(now: Date = new Date()): string {
  return new Date(now.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * An exam cannot have been taken on a day that has not happened yet.
 *
 * Found in the 3 Dec 2026 review: the upload form and the API both accepted any date, so a mistyped year ("2062") sat in the
 * review queue as a valid exam date. The calendar on the Upload screen stops at today; this is the same rule on the server,
 * for anything that does not go through that form.
 */
export function assertExamDateNotInFuture(examDate: string, now: Date = new Date()): void {
  // IsDateString also lets a full timestamp through; only the day matters here.
  if (examDate.slice(0, 10) > todayInManila(now)) {
    throw new BadRequestException('The exam date cannot be in the future. Enter the day the exam was actually taken.');
  }
}
