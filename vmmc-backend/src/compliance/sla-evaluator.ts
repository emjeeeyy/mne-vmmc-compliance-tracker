/** Ch.3 cadence: window opens N days before the birthday; the deadline is the end of the birth month. */
export interface CycleDates {
  birthdayDate: string;
  windowOpenDate: string;
  dueDate: string;
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The timeline status a record with these dates has on a given day (`todayIso` is a YYYY-MM-DD day). Before the window opens
 * nothing is expected yet (PENDING); from the window onward a submission is expected (NON_COMPLIANT); once the birth month is
 * over it is OVERDUE. Never COMPLIANT: only an approved negative result clears a record. Used when a record's dates move
 * (an approved birth-date change), so a status set against the old dates is not left behind. */
export function timelineStatus(dates: CycleDates, todayIso: string): 'PENDING' | 'NON_COMPLIANT' | 'OVERDUE' {
  if (todayIso > dates.dueDate) return 'OVERDUE';
  if (todayIso >= dates.windowOpenDate) return 'NON_COMPLIANT';
  return 'PENDING';
}

export function computeCycleDates(
  birthDate: Date,
  cycleYear: number,
  firstReminderDaysBeforeBirthday: number,
): CycleDates {
  const birthdayDate = new Date(Date.UTC(cycleYear, birthDate.getUTCMonth(), birthDate.getUTCDate()));

  const windowOpenDate = new Date(birthdayDate);
  windowOpenDate.setUTCDate(windowOpenDate.getUTCDate() - firstReminderDaysBeforeBirthday);

  // Day 0 of the following month == the last day of the birth month.
  const dueDate = new Date(Date.UTC(cycleYear, birthDate.getUTCMonth() + 1, 0));

  return {
    birthdayDate: toIsoDate(birthdayDate),
    windowOpenDate: toIsoDate(windowOpenDate),
    dueDate: toIsoDate(dueDate),
  };
}
