import { parseCsv } from './csv';
import { ColumnSpec, normalizeHeader, readTable } from './import-table';
import { MAX_IMPORT_ROWS } from './types';

const COLUMNS: ColumnSpec[] = [
  { name: 'employee_id', required: true, help: '', example: 'VMMC-00-0000' },
  { name: 'dose', required: true, help: '', example: '1' },
  { name: 'notes', required: false, help: '', example: 'a, "b"' },
];
const read = (text: string) => readTable(parseCsv(text).records, COLUMNS);

describe('normalizeHeader', () => {
  it('treats spaces, hyphens, capitals and stray spaces as the same column name', () => {
    expect(normalizeHeader('Employee ID')).toBe('employee_id');
    expect(normalizeHeader(' EMPLOYEE-ID ')).toBe('employee_id');
    expect(normalizeHeader('employee_id')).toBe('employee_id');
  });
});

describe('readTable', () => {
  it('keys each row by column name, in whatever order the columns come, and trims the values', () => {
    const table = read('Dose,Employee ID\n 2 ,VMMC-26-0001 \n');
    expect(table.errors).toEqual([]);
    expect(table.rows).toEqual([{ line: 2, cells: { dose: '2', employee_id: 'VMMC-26-0001' } }]);
    expect(table.rowsRead).toBe(1);
  });

  it('skips blank rows (a spreadsheet leaves them at the end) without counting them', () => {
    const table = read('employee_id,dose\nA,1\n,\n\nB,2\n,,\n');
    expect(table.rows.map((r) => r.line)).toEqual([2, 5]);
    expect(table.rowsRead).toBe(2);
  });

  it('refuses a file with no columns row', () => {
    expect(read('').errors[0].message).toContain('The file is empty');
    expect(read('\n\n').errors[0].message).toContain('The file is empty');
  });

  it('refuses a column it does not know, naming it and listing the ones it does', () => {
    const { errors, rows } = read('employee_id,dose,vaccine\nA,1,x\n');
    expect(rows).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ line: 1, column: 'vaccine' });
    expect(errors[0].message).toContain('employee_id, dose, notes');
  });

  it('says one thing, not one line per column, when the whole header is wrong (the wrong kind of file was chosen)', () => {
    const { errors } = readTable(parseCsv('vaccine,date_given,quarter,next_due\nA,B,C,D\n').records, COLUMNS, 'the demo import');
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('does not match the demo import');
    expect(errors[0].message).toContain('It should name: employee_id, dose, notes');
    expect(errors[0].message).toContain("This file's first row names: vaccine, date_given, quarter, next_due");
  });

  it('lists up to three header problems one by one, and folds four into the one message', () => {
    expect(read('employee_id,dose,vaccine,extra\nA,1,x,y\n').errors.map((e) => e.column)).toEqual(['vaccine', 'extra']);
    // "dose" missing and two columns unknown: three problems, each listed
    expect(read('employee_id,vaccine,extra\nA,x,y\n').errors.map((e) => e.column)).toEqual(['vaccine', 'extra', 'dose']);
    // one more unknown column makes four: now it is the wrong-kind message
    const four = read('employee_id,vaccine,extra,more\nA,x,y,z\n').errors;
    expect(four).toHaveLength(1);
    expect(four[0].message).toContain('does not match this import');
  });

  it('refuses a missing required column but not a missing optional one', () => {
    expect(read('employee_id\nA\n').errors[0].message).toContain('"dose" is missing');
    expect(read('employee_id,dose\nA,1\n').errors).toEqual([]);
  });

  it('refuses a column named twice and a column with no name', () => {
    expect(read('employee_id,dose,dose\nA,1,1\n').errors[0].message).toContain('appears twice');
    expect(read('employee_id,dose,\nA,1,\n').errors[0].message).toContain('Column 3 of the first row has no name');
  });

  it('recognises a semicolon-separated file (a regional Excel setting) and says how to save it', () => {
    const { errors } = read('employee_id;dose\nA;1\n');
    expect(errors[0].message).toContain('semicolons');
    expect(errors[0].message).toContain('CSV UTF-8');
  });

  it('turns a row with more values than columns into an error naming the line (an unquoted comma), and keeps the other rows', () => {
    const table = read('employee_id,dose\nA,1\nB,2,3\nC,4\n');
    expect(table.errors).toEqual([{ line: 3, column: null, message: expect.stringContaining('3 values but the file has 2 columns') }]);
    expect(table.rows.map((r) => r.line)).toEqual([2, 4]);
    expect(table.rowsRead).toBe(3);
  });

  it('allows trailing empty values (Excel writes them) without calling it a mismatch', () => {
    expect(read('employee_id,dose\nA,1,,\n').errors).toEqual([]);
  });

  it('pads a short row with empty values, so a missing trailing cell reads as empty', () => {
    expect(read('employee_id,dose,notes\nA,1\n').rows[0].cells).toEqual({ employee_id: 'A', dose: '1', notes: '' });
  });

  it(`refuses a file with more than ${MAX_IMPORT_ROWS} rows, and accepts exactly ${MAX_IMPORT_ROWS}`, () => {
    const body = (n: number) => Array.from({ length: n }, () => 'A,1').join('\n');
    expect(read(`employee_id,dose\n${body(MAX_IMPORT_ROWS)}`).errors).toEqual([]);
    expect(read(`employee_id,dose\n${body(MAX_IMPORT_ROWS + 1)}`).errors[0].message).toContain(`${MAX_IMPORT_ROWS + 1} rows`);
  });
});
