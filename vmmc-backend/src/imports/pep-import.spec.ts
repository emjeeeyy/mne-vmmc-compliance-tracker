import { ANA, context, rowsOf, TODAY } from './import-test-helpers';
import { ExistingPepLog, PEP_COLUMNS, pepImport } from './pep-import';

const HEADER = 'employee_id,exposure_date,exposure_type,prophylaxis_status,follow_up_date,notes';
const run = (existing: ExistingPepLog[], ...lines: string[]) => pepImport.analyse(rowsOf(PEP_COLUMNS, HEADER, ...lines), context(), existing);

const onFile = (over: Partial<ExistingPepLog> = {}): ExistingPepLog => ({
  employee_id: ANA.id,
  exposure_date: '2026-03-15',
  exposure_type: 'Needlestick injury',
  prophylaxis_status: 'COMPLETED',
  follow_up_date: '2026-04-15',
  ...over,
});

describe('exposure (PEP) import: a clean row', () => {
  it('becomes one exposure log, written the way the pep_logs table stores it', () => {
    const out = run([], 'VMMC-26-0001,2026-03-15,Needlestick injury,COMPLETED,2026-04-15,Source patient negative');
    expect(out.errors).toEqual([]);
    expect(out.inserts).toEqual([
      { employee_id: ANA.id, exposure_date: '2026-03-15', exposure_type: 'Needlestick injury', prophylaxis_status: 'COMPLETED', follow_up_date: '2026-04-15', notes: 'Source patient negative' },
    ]);
    expect(out.preview[0].summary).toBe('Needlestick injury, 2026-03-15, COMPLETED, follow-up 2026-04-15');
  });

  it('leaves the follow-up date and notes empty when the logbook has none', () => {
    expect(run([], 'VMMC-26-0001,2026-03-15,Splash,COMPLETED,,').inserts).toMatchObject([{ follow_up_date: null, notes: null }]);
  });

  it('refuses an administrator: they are not monitored (common/screened.ts)', () => {
    const out = run([], 'VMMC-26-0004,2026-03-15,Splash,COMPLETED,,');
    expect(out.errors[0].message).toContain('is an administrator');
    expect(out.inserts).toEqual([]);
  });

  it('forgives case, spaces and hyphens in the status ("in progress" is IN_PROGRESS)', () => {
    expect(run([], 'VMMC-26-0001,2026-03-15,Splash,in progress,,', 'VMMC-26-0002,2026-03-15,Splash,In-Progress,,').inserts).toMatchObject([
      { prophylaxis_status: 'IN_PROGRESS' },
      { prophylaxis_status: 'IN_PROGRESS' },
    ]);
  });
});

describe('exposure (PEP) import: what is refused', () => {
  it('refuses a status that is not one of the four, and an empty one (the screen would default it to PENDING; a migrated record must say)', () => {
    expect(run([], 'VMMC-26-0001,2026-03-15,Splash,finished,,').errors[0]).toMatchObject({ line: 2, column: 'prophylaxis_status' });
    expect(run([], 'VMMC-26-0001,2026-03-15,Splash,,,').errors[0].message).toContain('Use one of: PENDING, IN_PROGRESS, COMPLETED, DECLINED');
  });

  it.each([
    ['3/15/2026', 'exposure_date', 'year-month-day'],
    ['2026-12-07', 'exposure_date', 'has not happened yet'],
    ['1989-01-01', 'exposure_date', 'before Ana Reyes was born'],
  ])('refuses the exposure date "%s"', (date, column, why) => {
    const out = run([], `VMMC-26-0001,${date},Splash,COMPLETED,,`);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toMatchObject({ line: 2, column });
    expect(out.errors[0].message).toContain(why);
  });

  it('refuses a follow-up before the exposure but allows one in the future', () => {
    expect(run([], 'VMMC-26-0001,2026-03-15,Splash,PENDING,2026-03-14,').errors[0]).toMatchObject({ column: 'follow_up_date' });
    expect(run([], 'VMMC-26-0001,2026-03-15,Splash,PENDING,2027-03-15,').errors).toEqual([]);
  });

  it('refuses an empty exposure type, a type over 100 characters and notes over 500', () => {
    expect(run([], 'VMMC-26-0001,2026-03-15,,COMPLETED,,').errors[0]).toMatchObject({ column: 'exposure_type' });
    expect(run([], `VMMC-26-0001,2026-03-15,${'x'.repeat(101)},COMPLETED,,`).errors[0]).toMatchObject({ column: 'exposure_type' });
    expect(run([], `VMMC-26-0001,2026-03-15,Splash,COMPLETED,,${'x'.repeat(501)}`).errors[0]).toMatchObject({ column: 'notes' });
  });

  it('refuses an unknown person and reports every mistake of a row together', () => {
    const out = run([], 'VMMC-99-9999,3/15/2026,,finished,,');
    expect(out.errors.map((e) => e.column)).toEqual(['employee_id', 'exposure_date', 'exposure_type', 'prophylaxis_status']);
  });
});

describe('exposure (PEP) import: duplicates', () => {
  it('skips an exposure already on file (same person, day and type, whatever the case of the type)', () => {
    const out = run([onFile()], 'VMMC-26-0001,2026-03-15,NEEDLESTICK  injury,COMPLETED,2026-04-15,');
    expect(out).toMatchObject({ alreadyOnFile: 1, inserts: [], errors: [], warnings: [] });
  });

  it('skips it too when the file gives a different status, never changing the record on file, and warns', () => {
    const out = run([onFile()], 'VMMC-26-0001,2026-03-15,Needlestick injury,PENDING,,');
    expect(out.alreadyOnFile).toBe(1);
    expect(out.inserts).toEqual([]);
    expect(out.warnings[0].message).toContain('already on file for Ana Reyes with the status COMPLETED; the file says PENDING');
  });

  it('treats another day or another type as a different exposure', () => {
    const out = run([onFile()], 'VMMC-26-0001,2026-03-16,Needlestick injury,COMPLETED,,', 'VMMC-26-0001,2026-03-15,Splash,COMPLETED,,');
    expect(out.inserts).toHaveLength(2);
  });

  it('counts an identical repeat in the file once, and refuses a repeat with different details', () => {
    const same = run([], 'VMMC-26-0001,2026-03-15,Splash,COMPLETED,,', 'VMMC-26-0001,2026-03-15,Splash,COMPLETED,,');
    expect(same.inserts).toHaveLength(1);
    expect(same.repeatedInFile).toBe(1);
    const differ = run([], 'VMMC-26-0001,2026-03-15,Splash,COMPLETED,,', 'VMMC-26-0001,2026-03-15,Splash,PENDING,,');
    expect(differ.errors).toEqual([{ line: 3, column: null, message: expect.stringContaining('Line 2 is the same exposure') }]);
  });
});

describe('exposure (PEP) import: what the nightly scan will do with the file', () => {
  it('says how many follow-ups have already passed with the treatment not finished', () => {
    const out = run([], 'VMMC-26-0001,2026-03-15,Splash,PENDING,2026-04-15,', 'VMMC-26-0002,2026-03-15,Splash,IN_PROGRESS,2026-05-01,');
    expect(out.notes[0]).toContain('2 exposures from this file have a follow-up date that has already passed');
  });

  it('does not count finished treatment, a future follow-up, a follow-up of today or no follow-up', () => {
    const out = run(
      [],
      'VMMC-26-0001,2026-03-15,A,COMPLETED,2026-04-15,',
      'VMMC-26-0001,2026-03-15,B,DECLINED,2026-04-15,',
      'VMMC-26-0001,2026-03-15,C,PENDING,2027-04-15,',
      `VMMC-26-0001,2026-03-15,D,PENDING,${TODAY},`,
      'VMMC-26-0001,2026-03-15,E,PENDING,,',
    );
    expect(out.notes).toEqual([]);
  });
});
