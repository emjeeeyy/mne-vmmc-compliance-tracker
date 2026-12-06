import { CsvRecord } from './csv';
import { ImportProblem, MAX_IMPORT_ROWS } from './types';

/** A column an import file must (or may) have. The first row of the file names its columns, in any order. */
export interface ColumnSpec {
  name: string;
  required: boolean;
  /** One plain sentence for the template and the "what goes in each column" help. */
  help: string;
  example: string;
}

export interface TableRow {
  line: number;
  cells: Record<string, string>;
}

export interface ReadTable {
  rows: TableRow[];
  /** Non-blank rows found below the header (counted whether or not they could be read). */
  rowsRead: number;
  /** Problems that are the file's own, not a value's: columns, an unreadable row, too many rows. */
  errors: ImportProblem[];
}

/** "Employee ID", "employee_id" and " EMPLOYEE-ID " all name the same column. */
export function normalizeHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const isBlank = (record: CsvRecord) => record.cells.every((cell) => cell.trim() === '');

/**
 * Turns the parsed records into rows keyed by column name, after checking the header row against the columns this kind of
 * file takes. A file with a wrong header is refused as a whole (nothing below it can be trusted to be in the column it
 * seems to be in); blank lines, which spreadsheets leave at the end, are skipped without comment.
 */
export function readTable(records: CsvRecord[], columns: ColumnSpec[], label = 'this import'): ReadTable {
  const fail = (message: string, line: number | null = 1, column: string | null = null): ReadTable => ({
    rows: [],
    rowsRead: 0,
    errors: [{ line, column, message }],
  });

  const body = records.filter((record) => !isBlank(record));
  if (body.length === 0) return fail('The file is empty. The first row must name the columns.');

  const [header, ...data] = body;
  const expected = columns.map((c) => c.name);

  if (header.cells.length === 1 && header.cells[0].includes(';')) {
    return fail(
      'The values are separated by semicolons. Save the sheet as "CSV UTF-8 (Comma delimited)" and try again.',
      header.line,
    );
  }

  const names = header.cells.map(normalizeHeader);
  const seen = new Set<string>();
  const problems: ImportProblem[] = [];
  names.forEach((name, i) => {
    if (!name) {
      problems.push({ line: header.line, column: null, message: `Column ${i + 1} of the first row has no name. Delete the empty column, or name it.` });
    } else if (!expected.includes(name)) {
      problems.push({
        line: header.line,
        column: header.cells[i].trim(),
        message: `The column "${header.cells[i].trim()}" is not one this import knows. The columns are: ${expected.join(', ')}.`,
      });
    } else if (seen.has(name)) {
      problems.push({ line: header.line, column: name, message: `The column "${name}" appears twice in the first row.` });
    }
    seen.add(name);
  });
  for (const column of columns) {
    if (column.required && !names.includes(column.name)) {
      problems.push({ line: header.line, column: column.name, message: `The column "${column.name}" is missing from the first row.` });
    }
  }
  // Two or three mismatches are listed one by one. More than that almost always means the wrong kind of file was chosen
  // (an immunization file picked for the exposure import), and eight lines of "unknown column" would bury the one thing to say.
  if (problems.length > 3) {
    return fail(
      `The first row does not match ${label}. It should name: ${columns.map((c) => c.name).join(', ')}. This file's first row names: ${header.cells.map((c) => c.trim() || '(empty)').join(', ')}. Check that you chose the right kind of import.`,
      header.line,
    );
  }
  if (problems.length > 0) return { rows: [], rowsRead: 0, errors: problems };

  if (data.length > MAX_IMPORT_ROWS) {
    return fail(`The file has ${data.length} rows. At most ${MAX_IMPORT_ROWS} can be imported at once; split it into smaller files.`, null);
  }

  const rows: TableRow[] = [];
  const errors: ImportProblem[] = [];
  for (const record of data) {
    const extra = record.cells.slice(names.length).some((cell) => cell.trim() !== '');
    if (extra) {
      errors.push({
        line: record.line,
        column: null,
        message: `This row has ${record.cells.length} values but the file has ${names.length} columns. A value that contains a comma must be wrapped in quote marks.`,
      });
      continue;
    }
    const cells: Record<string, string> = {};
    names.forEach((name, i) => {
      cells[name] = (record.cells[i] ?? '').trim();
    });
    rows.push({ line: record.line, cells });
  }
  return { rows, rowsRead: data.length, errors };
}
