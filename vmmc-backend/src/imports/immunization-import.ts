import { MAX_DOSE_NUMBER, QUARTERS } from '../documents/review-dose';
import { Analysis, emptyAnalysis, ImportKindSpec, plural } from './analysis';
import { ImportContext, Person, RowChecker } from './import-fields';
import { ColumnSpec, TableRow } from './import-table';
import { PREVIEW_ROWS } from './types';

export const IMMUNIZATION_COLUMNS: ColumnSpec[] = [
  { name: 'employee_id', required: true, help: 'The staff member, for example VMMC-25-0021.', example: 'VMMC-00-0000' },
  { name: 'vaccine', required: true, help: 'The vaccine, written the same way every time (for example Hepatitis B).', example: 'Hepatitis B' },
  { name: 'dose', required: true, help: `Which dose in the series, a whole number from 1 to ${MAX_DOSE_NUMBER}.`, example: '1' },
  { name: 'date_given', required: true, help: 'The day the dose was given, as year-month-day (2026-03-15).', example: '2026-03-15' },
  { name: 'next_due', required: false, help: 'The day the next dose is due, as year-month-day. Leave empty if there is none.', example: '2027-03-15' },
  { name: 'quarter', required: false, help: 'Q1, Q2, Q3 or Q4. Leave empty if the logbook does not say.', example: 'Q1' },
];

/** A dose already in the registry. */
export interface ExistingDose {
  employee_id: string;
  vaccine_type: string;
  dose: number;
  administered_date: string;
  next_due_date: string | null;
}

/** Vaccines are told apart by name without regard to case or spacing (the registry does the same), so "hepatitis b " and
 * "Hepatitis B" are one vaccine. */
export const vaccineKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

interface Accepted {
  line: number;
  person: Person;
  vaccine: string;
  dose: number;
  given: string;
  next: string | null;
  quarter: string | null;
}

function analyse(rows: TableRow[], ctx: ImportContext, existing: ExistingDose[]): Analysis {
  const out = emptyAnalysis();

  // The spelling the registry already uses for each vaccine wins over whatever a logbook happened to write.
  const spelling = new Map<string, string>();
  for (const dose of existing) if (!spelling.has(vaccineKey(dose.vaccine_type))) spelling.set(vaccineKey(dose.vaccine_type), dose.vaccine_type.trim());
  const registryNames = [...new Set(spelling.values())].sort();
  const knownInRegistry = new Set(spelling.keys());

  const onFile = new Map<string, ExistingDose>();
  for (const dose of existing) onFile.set(`${dose.employee_id}|${vaccineKey(dose.vaccine_type)}|${dose.dose}`, dose);

  const inFile = new Map<string, Accepted>();
  const accepted: Accepted[] = [];
  const respelled = new Map<string, { to: string; rows: number }>();
  const newNames = new Map<string, { name: string; rows: number }>();

  for (const row of rows) {
    const check = new RowChecker(row, ctx, out.errors);
    const before = out.errors.length;
    const person = check.person({ allowAdmin: true });
    const typed = check.text('vaccine', { required: true, max: 100 });
    const dose = check.whole('dose', { min: 1, max: MAX_DOSE_NUMBER });
    const given = check.day('date_given', { required: true, person });
    const next = check.day('next_due', { required: false, notFuture: false, person, notBefore: given ? { column: 'date_given', value: given } : undefined });
    const quarterRaw = check.get('quarter').toUpperCase();
    if (quarterRaw && !QUARTERS.includes(quarterRaw)) check.fail('quarter', `"${check.get('quarter')}" is not Q1, Q2, Q3 or Q4.`);
    if (out.errors.length > before || !person || !typed || dose === null || !given) continue;

    const key = vaccineKey(typed);
    const vaccine = spelling.get(key) ?? [...inFile.values(), ...accepted].find((a) => vaccineKey(a.vaccine) === key)?.vaccine ?? typed;
    if (vaccine !== typed) {
      const entry = respelled.get(typed) ?? { to: vaccine, rows: 0 };
      entry.rows++;
      respelled.set(typed, entry);
    }
    if (!knownInRegistry.has(key) && registryNames.length > 0) {
      const entry = newNames.get(key) ?? { name: vaccine, rows: 0 };
      entry.rows++;
      newNames.set(key, entry);
    }

    const rowKey = `${person.id}|${key}|${dose}`;
    const already = onFile.get(rowKey);
    if (already) {
      if (already.administered_date === given) {
        out.alreadyOnFile++;
      } else {
        check.fail('date_given', `Dose ${dose} of ${vaccine} is already on file for ${person.name} dated ${already.administered_date}, but this row says ${given}. Check the logbook.`);
      }
      continue;
    }
    const earlier = inFile.get(rowKey);
    if (earlier) {
      if (earlier.given === given) {
        out.repeatedInFile++;
        out.warnings.push({ line: row.line, column: null, message: `Repeats line ${earlier.line} (same person, vaccine, dose and date); counted once.` });
      } else {
        check.fail('date_given', `Line ${earlier.line} already gives dose ${dose} of ${vaccine} for ${person.name} on ${earlier.given}, but this row says ${given}. Check the logbook.`);
      }
      continue;
    }

    const entry: Accepted = { line: row.line, person, vaccine, dose, given, next: next ?? null, quarter: quarterRaw || null };
    inFile.set(rowKey, entry);
    accepted.push(entry);
  }

  for (const [typed, { to, rows: count }] of respelled) {
    out.warnings.push({ line: null, column: 'vaccine', message: `"${typed}" will be saved as "${to}", the spelling already used in this registry (${plural(count, 'row')}).` });
  }
  for (const { name, rows: count } of newNames.values()) {
    out.warnings.push({
      line: null,
      column: 'vaccine',
      message: `"${name}" is not used anywhere in the registry yet, so it will be counted as a separate vaccine from ${registryNames.join(', ')} (${plural(count, 'row')}). If it is the same vaccine, correct the spelling and check again.`,
    });
  }

  out.inserts = accepted.map((a) => ({
    employee_id: a.person.id,
    vaccine_type: a.vaccine,
    dose: a.dose,
    administered_date: a.given,
    next_due_date: a.next,
    quarter: a.quarter,
  }));
  out.preview = accepted.slice(0, PREVIEW_ROWS).map((a) => ({
    line: a.line,
    person: `${a.person.name} (${a.person.employeeId})`,
    summary: `${a.vaccine}, dose ${a.dose}, given ${a.given}${a.next ? `, next due ${a.next}` : ''}`,
  }));

  // The nightly scan tells a person when the LATEST dose of a vaccine is past its next-due date. Count what this file adds to that.
  const latest = new Map<string, { date: string; dose: number; next: string | null; isNew: boolean }>();
  const consider = (personId: string, vaccine: string, date: string, dose: number, next: string | null, isNew: boolean) => {
    const k = `${personId}|${vaccineKey(vaccine)}`;
    const current = latest.get(k);
    if (!current || date > current.date || (date === current.date && dose > current.dose)) latest.set(k, { date, dose, next, isNew });
  };
  for (const d of existing) consider(d.employee_id, d.vaccine_type, d.administered_date, d.dose, d.next_due_date, false);
  for (const a of accepted) consider(a.person.id, a.vaccine, a.given, a.dose, a.next, true);
  const overdue = [...latest.values()].filter((l) => l.isNew && l.next && l.next < ctx.today).length;
  if (overdue > 0) {
    out.notes.push(`${plural(overdue, 'dose')} from this file ${overdue === 1 ? 'is' : 'are'} already past ${overdue === 1 ? 'its' : 'their'} next-due date. The nightly scan tells people about overdue doses, so ${overdue === 1 ? 'that person is' : 'those people are'} notified on its next run. Import before switching alerts on if that is not wanted.`);
  }
  return out;
}

export const immunizationImport: ImportKindSpec<ExistingDose> = {
  columns: IMMUNIZATION_COLUMNS,
  table: 'immunizations',
  existingColumns: 'employee_id, vaccine_type, dose, administered_date, next_due_date',
  analyse,
};
