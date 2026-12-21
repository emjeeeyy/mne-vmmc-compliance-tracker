import { parseCsv } from './csv';
import { ImportContext, Person } from './import-fields';
import { ColumnSpec, readTable, TableRow } from './import-table';

/** Today, for every rule test: a fixed day so "in the future" and "overdue" do not depend on when the tests run. */
export const TODAY = '2026-12-06';

export const ANA: Person = { id: 'emp-ana', employeeId: 'VMMC-26-0001', name: 'Ana Reyes', role: 'STAFF', birthDate: '1990-05-10', active: true };
export const BEN: Person = { id: 'emp-ben', employeeId: 'VMMC-26-0002', name: 'Ben Cruz', role: 'STAFF', birthDate: '1985-01-20', active: true };
export const GONE: Person = { id: 'emp-gone', employeeId: 'VMMC-26-0003', name: 'Gina Lopez', role: 'STAFF', birthDate: '1980-03-03', active: false };
export const ADMIN_PERSON: Person = { id: 'emp-admin', employeeId: 'VMMC-26-0004', name: 'Hana Santos', role: 'ADMIN', birthDate: '1982-07-07', active: true };

export function context(...people: Person[]): ImportContext {
  const everyone = people.length > 0 ? people : [ANA, BEN, GONE, ADMIN_PERSON];
  return { today: TODAY, people: new Map(everyone.map((p) => [p.employeeId.toUpperCase(), p])) };
}

/** The rows of a CSV given as lines; throws if the header is wrong, so a rule test never silently tests nothing. */
export function rowsOf(columns: ColumnSpec[], ...lines: string[]): TableRow[] {
  const parsed = parseCsv(lines.join('\n'));
  const table = readTable(parsed.records, columns);
  if (table.errors.length > 0) throw new Error(`test CSV is malformed: ${table.errors.map((e) => e.message).join(' | ')}`);
  return table.rows;
}
