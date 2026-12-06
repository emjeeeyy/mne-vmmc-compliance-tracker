import { Analysis, emptyAnalysis, ImportKindSpec } from './analysis';
import { ImportContext, Person, RowChecker } from './import-fields';
import { ColumnSpec, TableRow } from './import-table';
import { PREVIEW_ROWS } from './types';

export const PRE_EMPLOYMENT_COLUMNS: ColumnSpec[] = [
  { name: 'employee_id', required: true, help: 'The staff member, for example VMMC-25-0021.', example: 'VMMC-00-0000' },
  { name: 'fit_for_duty', required: true, help: 'yes if they were cleared fit for duty, otherwise no.', example: 'yes' },
  { name: 'cleared_on', required: false, help: 'The day they were cleared, as year-month-day. Required when fit_for_duty is yes; leave empty when it is no.', example: '2026-03-15' },
  { name: 'screening_result', required: false, help: 'The baseline screening result in a few words (up to 500 characters).', example: 'Chest X-ray clear' },
];

export interface ExistingPreEmployment {
  employee_id: string;
}

interface Accepted {
  line: number;
  person: Person;
  fit: boolean;
  clearedOn: string | null;
  result: string | null;
}

function analyse(rows: TableRow[], ctx: ImportContext, existing: ExistingPreEmployment[]): Analysis {
  const out = emptyAnalysis();
  const hasRecord = new Set(existing.map((e) => e.employee_id));
  const inFile = new Map<string, Accepted>();
  const accepted: Accepted[] = [];

  for (const row of rows) {
    const check = new RowChecker(row, ctx, out.errors);
    const before = out.errors.length;
    // Pre-employment is a baseline for people assigned to high-risk areas, which administrators are not (common/screened.ts).
    const person = check.person({ allowAdmin: false });
    const fit = check.yesNo('fit_for_duty');
    const clearedOn = check.day('cleared_on', { required: false, person });
    const result = check.text('screening_result', { required: false, max: 500 });
    if (fit === true && clearedOn === undefined) check.fail('cleared_on', 'The cleared_on date is required when fit_for_duty is yes.');
    if (fit === false && clearedOn) check.fail('cleared_on', 'Leave cleared_on empty when fit_for_duty is no.');
    if (out.errors.length > before || !person || fit === null) continue;

    if (hasRecord.has(person.id)) {
      out.alreadyOnFile++;
      out.warnings.push({ line: row.line, column: null, message: `${person.name} (${person.employeeId}) already has a pre-employment record. It is left unchanged; this row is skipped.` });
      continue;
    }
    const earlier = inFile.get(person.id);
    if (earlier) {
      check.fail('employee_id', `${person.name} (${person.employeeId}) already has a row on line ${earlier.line}. A person has one pre-employment record.`);
      continue;
    }
    const entry: Accepted = { line: row.line, person, fit, clearedOn: clearedOn ?? null, result: result ?? null };
    inFile.set(person.id, entry);
    accepted.push(entry);
  }

  out.inserts = accepted.map((a) => ({
    employee_id: a.person.id,
    screening_result: a.result,
    fit_for_duty: a.fit,
    // Noon UTC is the same calendar day in Manila, so the day shown is the day written.
    cleared_at: a.fit && a.clearedOn ? `${a.clearedOn}T12:00:00.000Z` : null,
  }));
  out.preview = accepted.slice(0, PREVIEW_ROWS).map((a) => ({
    line: a.line,
    person: `${a.person.name} (${a.person.employeeId})`,
    summary: a.fit ? `Fit for duty, cleared ${a.clearedOn}${a.result ? `, ${a.result}` : ''}` : `Not yet fit for duty${a.result ? `, ${a.result}` : ''}`,
  }));
  return out;
}

export const preEmploymentImport: ImportKindSpec<ExistingPreEmployment> = {
  columns: PRE_EMPLOYMENT_COLUMNS,
  table: 'pre_employment',
  existingColumns: 'employee_id',
  analyse,
};
