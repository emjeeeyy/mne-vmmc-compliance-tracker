import { normalizeEmployeeId } from '../common/assert-access';
import { SCREENING_EXEMPT_ROLE } from '../common/screened';
import { ImportProblem } from './types';
import { TableRow } from './import-table';

/** Someone a row can be about, as the registry knows them. */
export interface Person {
  id: string;
  employeeId: string;
  name: string;
  role: string;
  birthDate: string;
  active: boolean;
}

export interface ImportContext {
  /** Today in Manila (YYYY-MM-DD): a date after it has not happened yet. */
  today: string;
  /** Everyone in the registry, keyed by upper-case employee ID. */
  people: Map<string, Person>;
}

/** Collects what is wrong with one row, so a row with three mistakes reports all three at once. */
export class RowChecker {
  constructor(
    readonly row: TableRow,
    private readonly ctx: ImportContext,
    private readonly sink: ImportProblem[],
  ) {}

  get line() {
    return this.row.line;
  }

  get(column: string): string {
    return this.row.cells[column] ?? '';
  }

  fail(column: string | null, message: string) {
    this.sink.push({ line: this.row.line, column, message });
  }

  /** The person the row is about. Administrators are only allowed where `allowAdmin` says so (see common/screened.ts). */
  person(options: { allowAdmin: boolean }): Person | null {
    const raw = this.get('employee_id');
    if (!raw) {
      this.fail('employee_id', 'The employee ID is empty.');
      return null;
    }
    const person = this.ctx.people.get(normalizeEmployeeId(raw));
    if (!person) {
      this.fail('employee_id', `No employee has the ID "${raw}". Check it against the registry (it looks like VMMC-25-0021).`);
      return null;
    }
    if (!person.active) {
      this.fail('employee_id', `${person.employeeId} (${person.name}) is not an active employee, so no record can be added for them.`);
      return null;
    }
    if (!options.allowAdmin && person.role === SCREENING_EXEMPT_ROLE) {
      this.fail('employee_id', `${person.employeeId} (${person.name}) is an administrator. Administrators are not screened for this.`);
      return null;
    }
    return person;
  }

  /**
   * A date. Only year-month-day is accepted, on purpose: "3/4/2026" is the 4th of March to one person and the 3rd of April to
   * another, and a migration that guesses wrong swaps the day and month of every row it can read both ways, with no error.
   * Returns undefined for a missing optional value, null for a bad one (already reported).
   */
  day(
    column: string,
    options: { required: boolean; person?: Person | null; notFuture?: boolean; notBefore?: { column: string; value: string | null } },
  ): string | null | undefined {
    const value = this.get(column);
    if (!value) {
      if (options.required) {
        this.fail(column, `The ${column} is empty.`);
        return null;
      }
      return undefined;
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) {
      this.fail(column, `"${value}" is not a date written as year-month-day. Write 15 March 2026 as 2026-03-15.`);
      return null;
    }
    const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const real = new Date(Date.UTC(year, month - 1, date));
    if (real.getUTCFullYear() !== year || real.getUTCMonth() !== month - 1 || real.getUTCDate() !== date) {
      this.fail(column, `"${value}" is not a real date.`);
      return null;
    }
    if (value < '1950-01-01') {
      this.fail(column, `"${value}" is before 1950. Check the year.`);
      return null;
    }
    if (options.notFuture !== false && value > this.ctx.today) {
      this.fail(column, `"${value}" has not happened yet (today is ${this.ctx.today}).`);
      return null;
    }
    if (options.person && value < options.person.birthDate) {
      this.fail(column, `"${value}" is before ${options.person.name} was born (${options.person.birthDate}).`);
      return null;
    }
    if (options.notBefore?.value && value < options.notBefore.value) {
      this.fail(column, `"${value}" is before the ${options.notBefore.column} (${options.notBefore.value}).`);
      return null;
    }
    return value;
  }

  /** Free text: line breaks and runs of spaces become one space, control characters are refused, and it has a length limit. */
  text(column: string, options: { required: boolean; max: number }): string | null | undefined {
    const raw = this.get(column);
    if (!raw) {
      if (options.required) {
        this.fail(column, `The ${column} is empty.`);
        return null;
      }
      return undefined;
    }
    // Tabs and line breaks inside a cell are ordinary in a spreadsheet; any other control character is not text.
    const value = raw.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim();
    if (/[\u0000-\u001f\u007f]/.test(value)) {
      this.fail(column, 'This contains a character that is not text. Retype the value.');
      return null;
    }
    if (value.length > options.max) {
      this.fail(column, `This is ${value.length} characters long. The most allowed is ${options.max}.`);
      return null;
    }
    return value;
  }

  /** A whole number between `min` and `max`. */
  whole(column: string, options: { min: number; max: number }): number | null {
    const value = this.get(column);
    if (!value) {
      this.fail(column, `The ${column} is empty.`);
      return null;
    }
    if (!/^\d{1,4}$/.test(value) || Number(value) < options.min || Number(value) > options.max) {
      this.fail(column, `"${value}" is not a whole number from ${options.min} to ${options.max}.`);
      return null;
    }
    return Number(value);
  }

  /** One of a fixed list. Case, spaces and hyphens are forgiven ("in progress" is IN_PROGRESS); nothing else is guessed. */
  choice<T extends string>(column: string, allowed: readonly T[]): T | null {
    const value = this.get(column);
    if (!value) {
      this.fail(column, `The ${column} is empty. Use one of: ${allowed.join(', ')}.`);
      return null;
    }
    const key = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
    const found = allowed.find((option) => option === key);
    if (!found) {
      this.fail(column, `"${value}" is not one of: ${allowed.join(', ')}.`);
      return null;
    }
    return found;
  }

  /** yes/no (or true/false). */
  yesNo(column: string): boolean | null {
    const value = this.get(column).toLowerCase();
    if (['yes', 'y', 'true'].includes(value)) return true;
    if (['no', 'n', 'false'].includes(value)) return false;
    this.fail(column, value ? `"${this.get(column)}" is not yes or no.` : `The ${column} is empty. Write yes or no.`);
    return null;
  }
}
