import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { normalizeEmployeeId } from '../common/assert-access';
import { isActiveEmployee } from '../common/employment-status';
import { todayInManila } from '../documents/exam-date';
import { SupabaseService } from '../supabase/supabase.service';
import { Analysis, ImportKindSpec } from './analysis';
import { parseCsv } from './csv';
import { ImportContext, Person } from './import-fields';
import { ColumnSpec, readTable } from './import-table';
import { immunizationImport } from './immunization-import';
import { pepImport } from './pep-import';
import { preEmploymentImport } from './pre-employment-import';
import {
  IMPORT_KIND_LABELS,
  ImportCheckReport,
  ImportCommitResult,
  ImportKind,
  ImportProblem,
  MAX_IMPORT_BYTES,
  MAX_PROBLEMS_SHOWN,
} from './types';

/** The table is read a page at a time: the database answers at most 1000 rows per request, and a check that silently saw only
 * the first 1000 existing records would miss duplicates. */
const PAGE_SIZE = 1000;

interface PersonRow {
  id: string;
  employee_id: string;
  full_name: string;
  role: string;
  birth_date: string;
  employment_status: string | null;
}

interface Checked {
  report: ImportCheckReport;
  table: string;
  inserts: Record<string, unknown>[];
}

const SPEC_COLUMNS: Record<ImportKind, ColumnSpec[]> = {
  IMMUNIZATION: immunizationImport.columns,
  PEP: pepImport.columns,
  PRE_EMPLOYMENT: preEmploymentImport.columns,
};

/**
 * Loads logbook data into the registry from a CSV file, in two steps the administrator sees separately: CHECK reads the file and
 * reports every problem and what would be saved, writing nothing; IMPORT does the check again on the same file (the server
 * never trusts that a check happened) and saves only if the file has no errors, in one statement, so a file is saved whole or
 * not at all. The paper's deployment plan (section 3.7) asks for the logbook data to be migrated and verified before the
 * automatic alerts go live; this is the verification step as much as the loading step.
 *
 * What it does not do: it never sends a notice, never overwrites or deletes an existing record, and only adds records to
 * people already in the registry (accounts are created from the HR list, not here).
 */
@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);
  /** Files being imported right now, so a double-click or two administrators with the same file cannot both save it. */
  private readonly importing = new Set<string>();

  constructor(private readonly supabaseService: SupabaseService) {}

  kinds() {
    return (Object.keys(SPEC_COLUMNS) as ImportKind[]).map((kind) => ({
      kind,
      label: IMPORT_KIND_LABELS[kind],
      columns: SPEC_COLUMNS[kind].map(({ name, required, help, example }) => ({ name, required, help, example })),
    }));
  }

  async check(kind: ImportKind, file: Express.Multer.File | undefined): Promise<ImportCheckReport> {
    return (await this.analyse(kind, file)).report;
  }

  async commit(actor: EmployeeContext, kind: ImportKind, file: Express.Multer.File | undefined): Promise<ImportCommitResult> {
    if (!file) throw new BadRequestException('Choose a CSV file to import.');
    const lock = `${kind}:${createHash('sha256').update(file.buffer).digest('hex')}`;
    if (this.importing.has(lock)) throw new ConflictException('This file is already being imported. Wait for it to finish.');
    this.importing.add(lock);
    try {
      const { report, table, inserts } = await this.analyse(kind, file);
      if (report.errors.length > 0 || report.moreErrors > 0) {
        throw new BadRequestException({ message: 'The file still has problems, so nothing was imported. Correct them and check the file again.', report });
      }
      if (inserts.length === 0) {
        throw new BadRequestException({ message: 'There is nothing new to import: every row is already in the registry.', report });
      }

      // One insert statement is one transaction: all of the rows are saved, or none are.
      const { error } = await this.supabaseService.getClient().from(table).insert(inserts);
      if (error) {
        this.logger.error(`Import of ${kind} by ${actor.employeeId} failed and saved nothing: ${error.message}`);
        throw new InternalServerErrorException('The import could not be saved, and nothing was added. Please try again.');
      }
      this.logger.log(`Import of ${kind} by ${actor.employeeId}: ${inserts.length} added, ${report.alreadyOnFile} already on file.`);
      return { kind, label: report.label, added: inserts.length, alreadyOnFile: report.alreadyOnFile };
    } finally {
      this.importing.delete(lock);
    }
  }

  private async analyse(kind: ImportKind, file: Express.Multer.File | undefined): Promise<Checked> {
    const label = IMPORT_KIND_LABELS[kind];
    const fileProblem = this.fileProblem(file);
    const empty = (errors: ImportProblem[], rowsRead = 0): Checked => ({
      report: this.report(kind, label, { rowsRead, errors, analysis: null }),
      table: '',
      inserts: [],
    });
    if (fileProblem || !file) return empty([{ line: null, column: null, message: fileProblem ?? 'Choose a CSV file to check.' }]);

    const parsed = parseCsv(file.buffer.toString('utf8'));
    if (parsed.error) return empty([{ line: null, column: null, message: parsed.error }]);

    const table = readTable(parsed.records, SPEC_COLUMNS[kind], `the "${label}" import`);
    if (table.rows.length === 0 && table.errors.length > 0) return empty(table.errors, table.rowsRead);
    if (table.rowsRead === 0) return empty([{ line: null, column: null, message: 'The file has a first row naming the columns but no records below it.' }]);

    const ctx = await this.context();
    let analysis: Analysis;
    let tableName: string;
    switch (kind) {
      case 'IMMUNIZATION':
        tableName = immunizationImport.table;
        analysis = await this.run(immunizationImport, table.rows, ctx);
        break;
      case 'PEP':
        tableName = pepImport.table;
        analysis = await this.run(pepImport, table.rows, ctx);
        break;
      case 'PRE_EMPLOYMENT':
        tableName = preEmploymentImport.table;
        analysis = await this.run(preEmploymentImport, table.rows, ctx);
        break;
    }
    return {
      report: this.report(kind, label, { rowsRead: table.rowsRead, errors: table.errors, analysis }),
      table: tableName,
      inserts: analysis.inserts,
    };
  }

  private async run<E>(spec: ImportKindSpec<E>, rows: Parameters<ImportKindSpec<E>['analyse']>[0], ctx: ImportContext): Promise<Analysis> {
    const existing = await this.loadAll<E>(spec.table, spec.existingColumns);
    return spec.analyse(rows, ctx, existing);
  }

  private report(
    kind: ImportKind,
    label: string,
    found: { rowsRead: number; errors: ImportProblem[]; analysis: Analysis | null },
  ): ImportCheckReport {
    const { analysis } = found;
    const errors = [...found.errors, ...(analysis?.errors ?? [])].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    const warnings = analysis?.warnings ?? [];
    const willAdd = analysis?.inserts.length ?? 0;
    const notes = [...(analysis?.notes ?? [])];
    if (analysis && errors.length === 0 && willAdd === 0 && analysis.alreadyOnFile > 0) {
      notes.unshift('Everything in this file is already in the registry, so there is nothing new to import.');
    }
    return {
      kind,
      label,
      rowsRead: found.rowsRead,
      willAdd,
      alreadyOnFile: analysis?.alreadyOnFile ?? 0,
      repeatedInFile: analysis?.repeatedInFile ?? 0,
      errors: errors.slice(0, MAX_PROBLEMS_SHOWN),
      moreErrors: Math.max(0, errors.length - MAX_PROBLEMS_SHOWN),
      warnings: warnings.slice(0, MAX_PROBLEMS_SHOWN),
      moreWarnings: Math.max(0, warnings.length - MAX_PROBLEMS_SHOWN),
      notes,
      preview: analysis?.preview ?? [],
      canImport: errors.length === 0 && willAdd > 0,
    };
  }

  /** Something wrong with the file as a whole, before any row is read. */
  private fileProblem(file: Express.Multer.File | undefined): string | null {
    if (!file || !file.buffer) return 'Choose a CSV file to check.';
    if (file.size > MAX_IMPORT_BYTES || file.buffer.length > MAX_IMPORT_BYTES) return `The file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB. Split it into smaller files.`;
    const head = file.buffer.subarray(0, 4);
    if (head[0] === 0x50 && head[1] === 0x4b) {
      return 'This is an Excel workbook, not a CSV file. In Excel use File, Save As, and choose "CSV UTF-8 (Comma delimited)".';
    }
    if (file.buffer.includes(0)) return 'This does not look like a text file. Save the sheet as "CSV UTF-8 (Comma delimited)".';
    if (file.buffer.toString('utf8').includes('�')) {
      return 'This file is not saved as UTF-8, so some characters cannot be read. In Excel choose "CSV UTF-8 (Comma delimited)" when saving.';
    }
    return null;
  }

  private async context(): Promise<ImportContext> {
    const rows = await this.loadAll<PersonRow>('employees', 'id, employee_id, full_name, role, birth_date, employment_status');
    const people = new Map<string, Person>();
    for (const row of rows) {
      people.set(normalizeEmployeeId(row.employee_id), {
        id: row.id,
        employeeId: row.employee_id,
        name: row.full_name,
        role: row.role,
        birthDate: row.birth_date,
        active: isActiveEmployee(row.employment_status),
      });
    }
    return { today: todayInManila(), people };
  }

  /** Every row of a table, a page at a time, in a stable order. */
  private async loadAll<T>(table: string, columns: string): Promise<T[]> {
    const client = this.supabaseService.getClient();
    const all: T[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await client
        .from(table)
        .select(columns)
        .order('id')
        .range(from, from + PAGE_SIZE - 1)
        .returns<T[]>();
      if (error) throw new InternalServerErrorException('The registry could not be read, so the file cannot be checked right now. Please try again.');
      all.push(...(data ?? []));
      if (!data || data.length < PAGE_SIZE) return all;
    }
  }
}
