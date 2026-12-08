import { ImportContext } from './import-fields';
import { ColumnSpec, TableRow } from './import-table';
import { ImportPreviewRow, ImportProblem } from './types';

/** What one kind of file turned out to hold. Nothing is saved yet: `inserts` is what would be. */
export interface Analysis {
  errors: ImportProblem[];
  warnings: ImportProblem[];
  inserts: Record<string, unknown>[];
  alreadyOnFile: number;
  repeatedInFile: number;
  notes: string[];
  preview: ImportPreviewRow[];
  /** Only the staff list changes records that exist: whole corrected rows, how each reads (old → new), and whose exam
   * records have to be made again because their birth or hire date moved. Empty for every other kind. */
  updates: Record<string, unknown>[];
  corrections: ImportPreviewRow[];
  redoExamsFor: string[];
}

export const emptyAnalysis = (): Analysis => ({
  errors: [],
  warnings: [],
  inserts: [],
  alreadyOnFile: 0,
  repeatedInFile: 0,
  notes: [],
  preview: [],
  updates: [],
  corrections: [],
  redoExamsFor: [],
});

/** One kind of import: its columns, the table it fills, and the rules that check a file against the registry. */
export interface ImportKindSpec<Existing> {
  columns: ColumnSpec[];
  table: string;
  /** The columns of `table` the checker needs from the rows already there. */
  existingColumns: string;
  analyse(rows: TableRow[], ctx: ImportContext, existing: Existing[]): Analysis;
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
