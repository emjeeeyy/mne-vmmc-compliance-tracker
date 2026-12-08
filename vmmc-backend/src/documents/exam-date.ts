import { BadRequestException } from '@nestjs/common';
import { todayInManila } from '../common/manila-date';

export { todayInManila };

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
