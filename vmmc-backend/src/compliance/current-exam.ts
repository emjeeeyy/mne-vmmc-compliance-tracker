/**
 * Which year's exam a person is on. The birth month decides, not 1 January (team decision, 9 December 2026).
 *
 * There is one record per person per calendar year, and everything used to read "this calendar year's". At New Year that
 * reset everyone: an unfinished December exam turned back into "Pending" and was never marked overdue, a late file sent
 * in January counted for the new year (so a year could be skipped), and a birthday in the first two weeks of January had
 * no record yet when its window opened in December.
 *
 * So: your next exam starts when its window opens, and until then you are still on the last one, finished or not.
 *
 * These decide where a person stands today. A yearly figure ("the rate for 2027") still counts that calendar year's
 * records and does not use them.
 */
export interface ExamRecord {
  cycle_year: number;
  status: string;
  window_open_date: string;
}

type PersonExamRecord = ExamRecord & { employee_id: string };

/** The years a person's current exam can belong to, on a Manila day (YYYY-MM-DD): last year, this year and the two after.
 * The last one is only for a new hire whose first exam is that far on (hired after an early-January window had opened). */
export function examYears(today: string): [number, number, number, number] {
  const year = Number(today.slice(0, 4));
  return [year - 1, year, year + 1, year + 2];
}

/** The exam the person is on today, which their screens show:
 *  - next year's, once its window has opened (a birthday in early January);
 *  - otherwise last year's, until this year's window opens or this year's is cleared early;
 *  - otherwise this year's;
 *  - and for a new hire who has no other, the one still ahead. */
export function currentExam<R extends ExamRecord>(records: R[], today: string): R | null {
  const [last, thisYear, next, later] = examYears(today).map((year) => records.find((r) => r.cycle_year === year));
  if (next && today >= next.window_open_date) return next;
  if (last && (!thisYear || (today < thisYear.window_open_date && thisYear.status !== 'COMPLIANT'))) return last;
  return thisYear ?? next ?? later ?? null;
}

/** The exam a newly sent file counts for: the current one, except that a file sent after last year's was cleared is for
 * this year's. Null when that record does not exist yet. */
export function examForUpload<R extends ExamRecord>(records: R[], today: string): R | null {
  const exam = currentExam(records, today);
  const thisYear = examYears(today)[1];
  if (exam && exam.status === 'COMPLIANT' && exam.cycle_year < thisYear) {
    return records.find((r) => r.cycle_year === thisYear) ?? null;
  }
  return exam;
}

function byPerson<R extends PersonExamRecord>(records: R[]): R[][] {
  const people = new Map<string, R[]>();
  for (const record of records) {
    const own = people.get(record.employee_id);
    if (own) own.push(record);
    else people.set(record.employee_id, [record]);
  }
  return [...people.values()];
}

/** The current exam of each person in a list of records. */
export function currentExams<R extends PersonExamRecord>(records: R[], today: string): R[] {
  return byPerson(records).flatMap((own) => currentExam(own, today) ?? []);
}

/** What the daily check goes through: each person's current exam, and the one a new file would count for when that is a
 * different one, so a result approved on it is still checked. */
export function examsToCheck<R extends PersonExamRecord>(records: R[], today: string): R[] {
  return byPerson(records).flatMap((own) => {
    const exam = currentExam(own, today);
    const upload = examForUpload(own, today);
    return [...(exam ? [exam] : []), ...(upload && upload !== exam ? [upload] : [])];
  });
}
