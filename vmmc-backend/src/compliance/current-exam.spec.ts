import { currentExam, currentExams, examForUpload, examsToCheck, examYears } from './current-exam';

/**
 * Which year's exam a person is on. The birth month decides, not 1 January.
 */
const exam = (year: number, windowOpens: string, status = 'PENDING', employee_id = 'emp-1') => ({
  id: `${employee_id}-${year}`,
  employee_id,
  cycle_year: year,
  window_open_date: windowOpens,
  status,
});
const on = (records: ReturnType<typeof exam>[], today: string) => currentExam(records, today)?.cycle_year ?? null;
const sendsTo = (records: ReturnType<typeof exam>[], today: string) => examForUpload(records, today)?.cycle_year ?? null;

describe('currentExam - which year\'s exam a person is on', () => {
  it('looks at last year, this year and the two after', () => {
    expect(examYears('2027-01-05')).toEqual([2026, 2027, 2028, 2029]);
  });

  // A new hire's first exam can be next year's, or the one after (hired after an early-January window had opened).
  it('is the exam still ahead for someone who has no other', () => {
    expect(on([exam(2027, '2027-03-06')], '2026-12-09')).toBe(2027);
    expect(on([exam(2028, '2027-12-22')], '2026-12-29')).toBe(2028);
    expect(sendsTo([exam(2027, '2027-03-06')], '2026-12-09')).toBe(2027);
  });

  it('is this year\'s once this year\'s window has opened, from that day on', () => {
    const records = [exam(2026, '2026-06-06', 'OVERDUE'), exam(2027, '2027-06-06')];

    expect(on(records, '2027-06-05')).toBe(2026);
    expect(on(records, '2027-06-06')).toBe(2027);
    expect(on(records, '2027-12-31')).toBe(2027);
  });

  it('stays last year\'s while that one is not finished and the next window has not opened', () => {
    const records = [exam(2026, '2026-12-01', 'NON_COMPLIANT'), exam(2027, '2027-12-01')];

    expect(on(records, '2027-01-01')).toBe(2026);
    expect(on(records, '2027-11-30')).toBe(2026);
  });

  it('stays last year\'s when that one was cleared, too: the person is cleared until the next window opens', () => {
    const records = [exam(2026, '2026-10-27', 'COMPLIANT'), exam(2027, '2027-10-27')];

    expect(on(records, '2027-01-05')).toBe(2026);
    expect(on(records, '2027-10-27')).toBe(2027);
  });

  it('is this year\'s as soon as that one is cleared early, before its window', () => {
    expect(on([exam(2026, '2026-12-01', 'OVERDUE'), exam(2027, '2027-12-01', 'COMPLIANT')], '2027-03-01')).toBe(2027);
  });

  it('is next year\'s once its window has opened in December (a birthday in early January)', () => {
    const records = [exam(2026, '2025-12-22', 'COMPLIANT'), exam(2027, '2026-12-22')];

    expect(on(records, '2026-12-21')).toBe(2026);
    expect(on(records, '2026-12-22')).toBe(2027);
    expect(on(records, '2027-01-01')).toBe(2027);
  });

  it('is this year\'s for someone with no record from last year (a new hire, or the first year of the system)', () => {
    expect(on([exam(2027, '2027-06-06')], '2027-01-05')).toBe(2027);
  });

  it('keeps an unfinished exam even before this year\'s record has been created', () => {
    expect(on([exam(2026, '2026-12-01', 'OVERDUE')], '2027-01-01')).toBe(2026);
  });

  it('never goes back further than last year', () => {
    expect(on([exam(2024, '2024-06-06', 'OVERDUE'), exam(2027, '2027-06-06')], '2027-01-05')).toBe(2027);
    expect(on([exam(2024, '2024-06-06', 'OVERDUE')], '2027-01-05')).toBeNull();
  });

  it('is null when there is no record at all', () => {
    expect(on([], '2027-01-05')).toBeNull();
  });
});

describe('examForUpload - which exam a newly sent file counts for', () => {
  it('is the unfinished exam from last year, so a late file cannot skip a year', () => {
    expect(sendsTo([exam(2026, '2026-12-01', 'OVERDUE'), exam(2027, '2027-12-01')], '2027-01-10')).toBe(2026);
  });

  it('is this year\'s when last year\'s is already cleared: a file sent early is not lost on a finished exam', () => {
    expect(sendsTo([exam(2026, '2026-10-27', 'COMPLIANT'), exam(2027, '2027-10-27')], '2027-01-10')).toBe(2027);
  });

  it('is null, not the finished exam, when this year\'s record does not exist yet', () => {
    expect(sendsTo([exam(2026, '2026-10-27', 'COMPLIANT')], '2027-01-10')).toBeNull();
  });

  it('is the cleared exam of this year itself for a second file after clearance', () => {
    expect(sendsTo([exam(2027, '2027-03-01', 'COMPLIANT')], '2027-05-01')).toBe(2027);
  });

  it('is next year\'s in December, once that window has opened', () => {
    expect(sendsTo([exam(2026, '2025-12-22', 'COMPLIANT'), exam(2027, '2026-12-22')], '2026-12-23')).toBe(2027);
  });
});

describe('currentExams and examsToCheck - many people at once', () => {
  const records = [
    exam(2026, '2026-12-01', 'OVERDUE', 'late'),
    exam(2027, '2027-12-01', 'PENDING', 'late'),
    exam(2026, '2026-10-27', 'COMPLIANT', 'done'),
    exam(2027, '2027-10-27', 'PENDING', 'done'),
  ];

  it('gives one exam per person', () => {
    expect(currentExams(records, '2027-01-05').map((r) => r.id)).toEqual(['late-2026', 'done-2026']);
  });

  it('has the daily check look at the exam a new file would count for as well, so an early result is not missed', () => {
    expect(examsToCheck(records, '2027-01-05').map((r) => r.id)).toEqual(['late-2026', 'done-2026', 'done-2027']);
  });
});
