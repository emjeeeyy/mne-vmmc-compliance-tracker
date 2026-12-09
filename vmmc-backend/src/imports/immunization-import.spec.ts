import { MAX_DOSE_NUMBER } from '../documents/review-dose';
import { ExistingDose, IMMUNIZATION_COLUMNS, immunizationImport, vaccineKey } from './immunization-import';
import { ANA, context, GONE, rowsOf, TODAY } from './import-test-helpers';

const HEADER = 'employee_id,vaccine,dose,date_given,next_due,quarter';
const run = (existing: ExistingDose[], ...lines: string[]) =>
  immunizationImport.analyse(rowsOf(IMMUNIZATION_COLUMNS, HEADER, ...lines), context(), existing);
const messages = (problems: { message: string }[]) => problems.map((p) => p.message);

const onFile = (over: Partial<ExistingDose> = {}): ExistingDose => ({
  employee_id: ANA.id,
  vaccine_type: 'Hepatitis B',
  dose: 1,
  administered_date: '2026-01-10',
  next_due_date: '2027-01-10',
  ...over,
});

describe('vaccineKey', () => {
  it('ignores case and spacing, as the registry does when it groups doses by vaccine', () => {
    expect(vaccineKey('  Hepatitis   B ')).toBe(vaccineKey('hepatitis b'));
  });
});

describe('immunization import: a clean row', () => {
  it('becomes one dose for the person, written the way the immunizations table stores it', () => {
    const out = run([], 'VMMC-26-0001,Hepatitis B,2,2026-03-15,2027-03-15,Q1');
    expect(out.errors).toEqual([]);
    expect(out.inserts).toEqual([
      { employee_id: ANA.id, vaccine_type: 'Hepatitis B', dose: 2, administered_date: '2026-03-15', next_due_date: '2027-03-15', quarter: 'Q1' },
    ]);
    expect(out.preview).toEqual([{ line: 2, person: 'Ana Reyes (VMMC-26-0001)', summary: 'Hepatitis B, dose 2, given 2026-03-15, next due 2027-03-15' }]);
  });

  it('leaves the next-due date and quarter empty when the logbook has none, and accepts a lower-case quarter', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2026-03-15,,', 'VMMC-26-0002,Influenza,1,2026-03-15,,q3');
    expect(out.errors).toEqual([]);
    expect(out.inserts).toMatchObject([{ next_due_date: null, quarter: null }, { quarter: 'Q3' }]);
  });

  it('finds the person whatever the case or spacing of the ID', () => {
    expect(run([], ' vmmc-26-0001 ,Influenza,1,2026-03-15,,').inserts).toHaveLength(1);
  });

  it('refuses an administrator: they are not monitored (common/screened.ts)', () => {
    const out = run([], 'VMMC-26-0004,Influenza,1,2026-03-15,,');
    expect(out.errors[0].message).toContain('is an administrator');
    expect(out.inserts).toEqual([]);
  });

  it('accepts a dose given today and a next dose due in the future', () => {
    expect(run([], `VMMC-26-0001,Influenza,1,${TODAY},2027-12-06,`).errors).toEqual([]);
  });
});

describe('immunization import: the person', () => {
  it('refuses an ID that is not in the registry, naming the line and column and quoting what was typed', () => {
    const out = run([], 'VMMC-99-9999,Influenza,1,2026-03-15,,');
    expect(out.errors).toEqual([{ line: 2, column: 'employee_id', message: expect.stringContaining('No employee has the ID "VMMC-99-9999"') }]);
    expect(out.inserts).toEqual([]);
  });

  it('refuses the template\'s example row left in the file', () => {
    expect(run([], 'VMMC-00-0000,Hepatitis B,1,2026-03-15,2027-03-15,Q1').errors[0].message).toContain('No employee has the ID');
  });

  it('refuses an empty ID and someone who is not active', () => {
    expect(messages(run([], ',Influenza,1,2026-03-15,,').errors)).toEqual(['The employee ID is empty.']);
    expect(messages(run([], 'VMMC-26-0003,Influenza,1,2026-03-15,,').errors)[0]).toContain(`${GONE.name}) is not an active employee`);
  });
});

describe('immunization import: the dose number', () => {
  it.each(['0', '21', '-1', '1.5', 'two', '', '1e1'])('refuses "%s"', (dose) => {
    const out = run([], `VMMC-26-0001,Influenza,${dose},2026-03-15,,`);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toMatchObject({ line: 2, column: 'dose' });
  });

  it(`accepts 1 and ${MAX_DOSE_NUMBER}, the same limits the reviewer's window applies`, () => {
    expect(run([], 'VMMC-26-0001,Influenza,1,2026-03-15,,').errors).toEqual([]);
    expect(run([], `VMMC-26-0001,Influenza,${MAX_DOSE_NUMBER},2026-03-15,,`).errors).toEqual([]);
  });
});

describe('immunization import: dates', () => {
  it.each([
    ['3/15/2026', 'not a date written as year-month-day'],
    ['15/03/2026', 'not a date written as year-month-day'],
    ['2026-3-5', 'not a date written as year-month-day'],
    ['March 15 2026', 'not a date written as year-month-day'],
    ['2026-02-30', 'not a real date'],
    ['2026-13-01', 'not a real date'],
    ['1949-12-31', 'before 1950'],
    ['2026-12-07', 'has not happened yet'],
    ['2999-01-01', 'has not happened yet'],
    ['1989-12-31', 'before Ana Reyes was born'],
  ])('refuses the dose date "%s"', (date, why) => {
    const out = run([], `VMMC-26-0001,Influenza,1,${date},,`);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toMatchObject({ line: 2, column: 'date_given' });
    expect(out.errors[0].message).toContain(why);
  });

  it('refuses a missing dose date', () => {
    expect(messages(run([], 'VMMC-26-0001,Influenza,1,,,').errors)).toEqual(['The date_given is empty.']);
  });

  it('refuses a next dose due before the dose was given, but not on the same day', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2026-03-15,2026-03-14,');
    expect(out.errors).toEqual([{ line: 2, column: 'next_due', message: expect.stringContaining('before the date_given (2026-03-15)') }]);
    expect(run([], 'VMMC-26-0001,Influenza,1,2026-03-15,2026-03-15,').errors).toEqual([]);
  });

  it('refuses a quarter that is not Q1 to Q4', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2026-03-15,,Q5');
    expect(out.errors).toEqual([{ line: 2, column: 'quarter', message: expect.stringContaining('is not Q1, Q2, Q3 or Q4') }]);
  });
});

describe('immunization import: a row with several mistakes', () => {
  it('reports every one of them at once, so the file is corrected in one pass', () => {
    const out = run([], 'VMMC-99-9999,,0,3/15/2026,,Q9');
    expect(out.errors.map((e) => e.column)).toEqual(['employee_id', 'vaccine', 'dose', 'date_given', 'quarter']);
    expect(out.inserts).toEqual([]);
  });

  it('still checks the other rows, and saves nothing from the bad one', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2026-03-15,,', 'VMMC-99-9999,Influenza,1,2026-03-15,,', 'VMMC-26-0002,Influenza,1,2026-03-15,,');
    expect(out.errors.map((e) => e.line)).toEqual([3]);
    expect(out.inserts).toHaveLength(2);
  });

  it('does not save a row that has even one mistake, though its person, vaccine, dose and date are fine', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2026-03-15,2026-03-01,', 'VMMC-26-0001,Influenza,2,2026-03-15,,Q9', 'VMMC-26-0002,Influenza,1,2026-03-15,,');
    expect(out.errors.map((e) => [e.line, e.column])).toEqual([[2, 'next_due'], [3, 'quarter']]);
    expect(out.inserts).toHaveLength(1);
    expect(out.inserts[0]).toMatchObject({ employee_id: 'emp-ben' });
    expect(out.preview).toHaveLength(1);
  });
});

describe('immunization import: duplicates', () => {
  it('skips a dose that is already on file with the same date, and counts it', () => {
    const out = run([onFile()], 'VMMC-26-0001,Hepatitis B,1,2026-01-10,2027-01-10,');
    expect(out).toMatchObject({ alreadyOnFile: 1, inserts: [], errors: [] });
  });

  it('matches the vaccine without regard to case or spacing', () => {
    expect(run([onFile()], 'VMMC-26-0001,  hepatitis   b ,1,2026-01-10,,').alreadyOnFile).toBe(1);
  });

  it('refuses the same dose with a different date, quoting both, rather than adding a second or overwriting', () => {
    const out = run([onFile()], 'VMMC-26-0001,Hepatitis B,1,2026-02-10,,');
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0].message).toContain('Dose 1 of Hepatitis B is already on file for Ana Reyes dated 2026-01-10, but this row says 2026-02-10');
    expect(out.inserts).toEqual([]);
  });

  it('treats another person\'s dose, another vaccine and another dose number as different records', () => {
    const out = run([onFile()], 'VMMC-26-0002,Hepatitis B,1,2026-01-10,,', 'VMMC-26-0001,Influenza,1,2026-01-10,,', 'VMMC-26-0001,Hepatitis B,2,2026-02-10,,');
    expect(out).toMatchObject({ alreadyOnFile: 0, errors: [] });
    expect(out.inserts).toHaveLength(3);
  });

  it('counts a row repeated in the file once, with a warning that names the first line', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2026-03-15,,', 'VMMC-26-0001,Influenza,1,2026-03-15,,');
    expect(out.inserts).toHaveLength(1);
    expect(out.repeatedInFile).toBe(1);
    expect(out.warnings).toEqual([{ line: 3, column: null, message: expect.stringContaining('Repeats line 2') }]);
    expect(out.errors).toEqual([]);
  });

  it('refuses the same dose twice in the file with different dates', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2026-03-15,,', 'VMMC-26-0001,Influenza,1,2026-04-15,,');
    expect(out.errors).toEqual([{ line: 3, column: 'date_given', message: expect.stringContaining('Line 2 already gives dose 1 of Influenza') }]);
    expect(out.inserts).toHaveLength(1);
  });
});

describe('immunization import: vaccine names', () => {
  it('saves the spelling the registry already uses, and says so', () => {
    const out = run([onFile()], 'VMMC-26-0002,hepatitis b,1,2026-03-15,,');
    expect(out.inserts).toMatchObject([{ vaccine_type: 'Hepatitis B' }]);
    expect(out.warnings).toEqual([{ line: null, column: 'vaccine', message: expect.stringContaining('"hepatitis b" will be saved as "Hepatitis B"') }]);
  });

  it('uses the first spelling in the file for a vaccine the registry does not have yet', () => {
    const out = run([], 'VMMC-26-0001,Tetanus,1,2026-03-15,,', 'VMMC-26-0002,tetanus,1,2026-03-15,,');
    expect(out.inserts).toMatchObject([{ vaccine_type: 'Tetanus' }, { vaccine_type: 'Tetanus' }]);
  });

  it('warns about a vaccine name that is new to a registry that already has others, listing them, so a misspelling is caught', () => {
    const out = run([onFile()], 'VMMC-26-0002,Hep B,1,2026-03-15,,', 'VMMC-26-0001,Hep B,1,2026-03-15,,');
    expect(out.errors).toEqual([]);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0].message).toContain('"Hep B" is not used anywhere in the registry yet');
    expect(out.warnings[0].message).toContain('Hepatitis B');
    expect(out.warnings[0].message).toContain('2 rows');
  });

  it('does not warn when the registry has no doses at all (the first vaccine is not "new" to anything)', () => {
    expect(run([], 'VMMC-26-0001,Influenza,1,2026-03-15,,').warnings).toEqual([]);
  });

  it('collapses runs of spaces inside the name and refuses one over 100 characters', () => {
    expect(run([], 'VMMC-26-0001,Hepatitis    B,1,2026-03-15,,').inserts).toMatchObject([{ vaccine_type: 'Hepatitis B' }]);
    expect(run([], `VMMC-26-0001,${'x'.repeat(101)},1,2026-03-15,,`).errors[0]).toMatchObject({ column: 'vaccine' });
  });
});

describe('immunization import: what the nightly scan will do with the file', () => {
  it('says how many doses are already overdue, because the scan notifies those people', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2025-01-10,2026-01-10,', 'VMMC-26-0002,Influenza,1,2026-03-15,2027-03-15,');
    expect(out.notes).toHaveLength(1);
    expect(out.notes[0]).toContain('1 dose from this file is already past its next-due date');
  });

  it('counts only the LATEST dose of a vaccine: an older overdue dose superseded in the same file is not overdue', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2024-01-10,2025-01-10,', 'VMMC-26-0001,Influenza,2,2026-01-10,2027-01-10,');
    expect(out.notes).toEqual([]);
  });

  it('does not count an overdue dose when a newer dose already on file supersedes it', () => {
    const out = run([onFile({ vaccine_type: 'Influenza', dose: 2, administered_date: '2026-06-01', next_due_date: '2027-06-01' })], 'VMMC-26-0001,Influenza,1,2024-01-10,2025-01-10,');
    expect(out.notes).toEqual([]);
  });

  it('says nothing when no dose is overdue, and a due date of today is not overdue yet', () => {
    expect(run([], `VMMC-26-0001,Influenza,1,2026-03-15,${TODAY},`).notes).toEqual([]);
  });

  it('does not count a dose that was already overdue on file: the note is about what THIS file sets off', () => {
    const out = run([onFile({ administered_date: '2025-01-10', next_due_date: '2025-02-01' })], 'VMMC-26-0002,Influenza,1,2026-03-15,2027-03-15,');
    expect(out.notes).toEqual([]);
  });

  it('takes the higher dose number as the latest when two doses were given on the same day', () => {
    const out = run([], 'VMMC-26-0001,Influenza,1,2026-03-15,2026-06-01,', 'VMMC-26-0001,Influenza,2,2026-03-15,2027-03-15,');
    expect(out.notes).toEqual([]);
  });
});

describe('immunization import: the preview', () => {
  it('shows only the first few rows, so a long file does not flood the screen', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `VMMC-26-0001,Influenza,${i + 1},2026-03-15,,`);
    const out = run([], ...lines);
    expect(out.inserts).toHaveLength(12);
    expect(out.preview).toHaveLength(8);
  });
});
