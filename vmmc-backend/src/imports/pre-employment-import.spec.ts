import { ANA, context, rowsOf } from './import-test-helpers';
import { ExistingPreEmployment, PRE_EMPLOYMENT_COLUMNS, preEmploymentImport } from './pre-employment-import';

const HEADER = 'employee_id,fit_for_duty,cleared_on,screening_result';
const run = (existing: ExistingPreEmployment[], ...lines: string[]) =>
  preEmploymentImport.analyse(rowsOf(PRE_EMPLOYMENT_COLUMNS, HEADER, ...lines), context(), existing);

describe('pre-employment import: a clean row', () => {
  it('becomes one record, with the clearance day kept as written (noon UTC is the same day in Manila)', () => {
    const out = run([], 'VMMC-26-0001,yes,2026-03-15,Chest X-ray clear');
    expect(out.errors).toEqual([]);
    expect(out.inserts).toEqual([{ employee_id: ANA.id, screening_result: 'Chest X-ray clear', fit_for_duty: true, cleared_at: '2026-03-15T12:00:00.000Z' }]);
    expect(out.preview[0].summary).toBe('Fit for duty, cleared 2026-03-15, Chest X-ray clear');
  });

  it('records someone not yet cleared with no clearance day', () => {
    const out = run([], 'VMMC-26-0001,no,,Awaiting sputum result');
    expect(out.inserts).toEqual([{ employee_id: ANA.id, screening_result: 'Awaiting sputum result', fit_for_duty: false, cleared_at: null }]);
    expect(out.preview[0].summary).toBe('Not yet fit for duty, Awaiting sputum result');
  });

  it('accepts yes, y, true, no, n and false in any case, and nothing else', () => {
    const fits = ['YES', 'y', 'True'].flatMap((v) => run([], `VMMC-26-0001,${v},2026-03-15,`).inserts.map((r) => r.fit_for_duty));
    expect(fits).toEqual([true, true, true]);
    expect(['No', 'n', 'FALSE'].flatMap((v) => run([], `VMMC-26-0001,${v},,`).inserts.map((r) => r.fit_for_duty))).toEqual([false, false, false]);
    expect(run([], 'VMMC-26-0001,maybe,2026-03-15,').errors[0]).toMatchObject({ column: 'fit_for_duty', message: '"maybe" is not yes or no.' });
    expect(run([], 'VMMC-26-0001,,2026-03-15,').errors[0].message).toContain('Write yes or no');
  });
});

describe('pre-employment import: what is refused', () => {
  it('needs a clearance day when fit for duty is yes, and refuses one when it is no', () => {
    expect(run([], 'VMMC-26-0001,yes,,').errors).toEqual([{ line: 2, column: 'cleared_on', message: 'The cleared_on date is required when fit_for_duty is yes.' }]);
    expect(run([], 'VMMC-26-0001,no,2026-03-15,').errors).toEqual([{ line: 2, column: 'cleared_on', message: 'Leave cleared_on empty when fit_for_duty is no.' }]);
  });

  it('refuses a clearance day in the future, in the wrong format or before the person was born', () => {
    expect(run([], 'VMMC-26-0001,yes,2026-12-07,').errors[0].message).toContain('has not happened yet');
    expect(run([], 'VMMC-26-0001,yes,15/03/2026,').errors[0].message).toContain('year-month-day');
    expect(run([], 'VMMC-26-0001,yes,1989-01-01,').errors[0].message).toContain('before Ana Reyes was born');
  });

  it('refuses an administrator: pre-employment is a baseline for people assigned to high-risk areas (common/screened.ts)', () => {
    expect(run([], 'VMMC-26-0004,yes,2026-03-15,').errors[0].message).toContain('is an administrator');
  });

  it('refuses an unknown or inactive person and a result over 500 characters', () => {
    expect(run([], 'VMMC-99-9999,yes,2026-03-15,').errors[0].message).toContain('No employee has the ID');
    expect(run([], 'VMMC-26-0003,yes,2026-03-15,').errors[0].message).toContain('not an active employee');
    expect(run([], `VMMC-26-0001,yes,2026-03-15,${'x'.repeat(501)}`).errors[0]).toMatchObject({ column: 'screening_result' });
  });
});

describe('pre-employment import: one record per person', () => {
  it('leaves a person who already has a record alone: skipped, counted and warned, never overwritten', () => {
    const out = run([{ employee_id: ANA.id }], 'VMMC-26-0001,yes,2026-03-15,');
    expect(out).toMatchObject({ alreadyOnFile: 1, inserts: [], errors: [] });
    expect(out.warnings[0].message).toContain('already has a pre-employment record. It is left unchanged');
  });

  it('refuses a second row for the same person in the file, naming the first line', () => {
    const out = run([], 'VMMC-26-0001,yes,2026-03-15,', 'VMMC-26-0001,no,,');
    expect(out.errors).toEqual([{ line: 3, column: 'employee_id', message: expect.stringContaining('already has a row on line 2') }]);
    expect(out.inserts).toHaveLength(1);
  });
});
