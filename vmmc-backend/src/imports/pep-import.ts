import { PROPHYLAXIS_STATUSES } from '../tracking/dto/create-pep-log.dto';
import { Analysis, emptyAnalysis, ImportKindSpec, plural } from './analysis';
import { ImportContext, Person, RowChecker } from './import-fields';
import { ColumnSpec, TableRow } from './import-table';
import { PREVIEW_ROWS } from './types';

export const PEP_COLUMNS: ColumnSpec[] = [
  { name: 'employee_id', required: true, help: 'The staff member who was exposed, for example VMMC-25-0021.', example: 'VMMC-00-0000' },
  { name: 'exposure_date', required: true, help: 'The day of the exposure, as year-month-day (2026-03-15).', example: '2026-03-15' },
  { name: 'exposure_type', required: true, help: 'What happened, for example Needlestick injury.', example: 'Needlestick injury' },
  { name: 'prophylaxis_status', required: true, help: `Where the treatment stands: ${PROPHYLAXIS_STATUSES.join(', ')}.`, example: 'COMPLETED' },
  { name: 'follow_up_date', required: false, help: 'The day of the next follow-up, as year-month-day. Leave empty if there is none.', example: '2026-04-15' },
  { name: 'notes', required: false, help: 'Anything worth keeping (up to 500 characters).', example: '' },
];

export interface ExistingPepLog {
  employee_id: string;
  exposure_date: string;
  exposure_type: string;
  prophylaxis_status: string;
  follow_up_date: string | null;
}

const TERMINAL = ['COMPLETED', 'DECLINED'];
const typeKey = (type: string) => type.trim().toLowerCase().replace(/\s+/g, ' ');

interface Accepted {
  line: number;
  person: Person;
  date: string;
  type: string;
  status: string;
  followUp: string | null;
  notes: string | null;
}

function analyse(rows: TableRow[], ctx: ImportContext, existing: ExistingPepLog[]): Analysis {
  const out = emptyAnalysis();
  const onFile = new Map<string, ExistingPepLog>();
  for (const log of existing) onFile.set(`${log.employee_id}|${log.exposure_date}|${typeKey(log.exposure_type)}`, log);

  const inFile = new Map<string, Accepted>();
  const accepted: Accepted[] = [];

  for (const row of rows) {
    const check = new RowChecker(row, ctx, out.errors);
    const before = out.errors.length;
    // An exposure is an incident that can happen to anyone in the building, so administrators are allowed (common/screened.ts).
    const person = check.person({ allowAdmin: true });
    const date = check.day('exposure_date', { required: true, person });
    const type = check.text('exposure_type', { required: true, max: 100 });
    const status = check.choice('prophylaxis_status', PROPHYLAXIS_STATUSES);
    const followUp = check.day('follow_up_date', { required: false, notFuture: false, person, notBefore: date ? { column: 'exposure_date', value: date } : undefined });
    const notes = check.text('notes', { required: false, max: 500 });
    if (out.errors.length > before || !person || !date || !type || !status) continue;

    const key = `${person.id}|${date}|${typeKey(type)}`;
    const already = onFile.get(key);
    if (already) {
      out.alreadyOnFile++;
      if (already.prophylaxis_status !== status) {
        out.warnings.push({
          line: row.line,
          column: 'prophylaxis_status',
          message: `This exposure is already on file for ${person.name} with the status ${already.prophylaxis_status}; the file says ${status}. The record on file is left unchanged.`,
        });
      }
      continue;
    }
    const earlier = inFile.get(key);
    if (earlier) {
      if (earlier.status === status && earlier.followUp === (followUp ?? null)) {
        out.repeatedInFile++;
        out.warnings.push({ line: row.line, column: null, message: `Repeats line ${earlier.line} (same person, date and type); counted once.` });
      } else {
        check.fail(null, `Line ${earlier.line} is the same exposure (same person, date and type) with different details. Check the logbook.`);
      }
      continue;
    }

    const entry: Accepted = { line: row.line, person, date, type, status, followUp: followUp ?? null, notes: notes ?? null };
    inFile.set(key, entry);
    accepted.push(entry);
  }

  out.inserts = accepted.map((a) => ({
    employee_id: a.person.id,
    exposure_date: a.date,
    exposure_type: a.type,
    prophylaxis_status: a.status,
    follow_up_date: a.followUp,
    notes: a.notes,
  }));
  out.preview = accepted.slice(0, PREVIEW_ROWS).map((a) => ({
    line: a.line,
    person: `${a.person.name} (${a.person.employeeId})`,
    summary: `${a.type}, ${a.date}, ${a.status}${a.followUp ? `, follow-up ${a.followUp}` : ''}`,
  }));

  // The nightly scan tells people about a follow-up that has passed on an exposure whose treatment is not finished.
  const overdue = accepted.filter((a) => a.followUp && a.followUp < ctx.today && !TERMINAL.includes(a.status)).length;
  if (overdue > 0) {
    out.notes.push(`${plural(overdue, 'exposure')} from this file ${overdue === 1 ? 'has' : 'have'} a follow-up date that has already passed with the treatment not finished. The nightly scan tells people about overdue follow-ups, so ${overdue === 1 ? 'that person is' : 'those people are'} notified on its next run. Import before switching alerts on if that is not wanted.`);
  }
  return out;
}

export const pepImport: ImportKindSpec<ExistingPepLog> = {
  columns: PEP_COLUMNS,
  table: 'pep_logs',
  existingColumns: 'employee_id, exposure_date, exposure_type, prophylaxis_status, follow_up_date',
  analyse,
};
