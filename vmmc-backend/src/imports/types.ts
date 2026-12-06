/** The logbook data a file can carry. One file holds one kind, because each logbook has its own columns. */
export const IMPORT_KINDS = ['IMMUNIZATION', 'PEP', 'PRE_EMPLOYMENT'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const IMPORT_KIND_LABELS: Record<ImportKind, string> = {
  IMMUNIZATION: 'Quarterly immunizations',
  PEP: 'Exposure (PEP) logs',
  PRE_EMPLOYMENT: 'Pre-employment clearances',
};

/** One thing wrong (or worth a look) in the file. `line` is the line of the file, as Excel or Notepad numbers it. */
export interface ImportProblem {
  line: number | null;
  column: string | null;
  message: string;
}

/** A row that would be saved, in the words a person recognises, so they can compare it with the logbook. */
export interface ImportPreviewRow {
  line: number;
  person: string;
  summary: string;
}

/** What checking a file found. Nothing has been saved when this is returned. */
export interface ImportCheckReport {
  kind: ImportKind;
  label: string;
  rowsRead: number;
  /** New records the import would save. */
  willAdd: number;
  /** Rows that match a record already in the registry exactly, so they are skipped (re-importing a file is safe). */
  alreadyOnFile: number;
  /** Rows that repeat an earlier row of the same file, counted once. */
  repeatedInFile: number;
  /** Anything here stops the import: the file has to be corrected and checked again. */
  errors: ImportProblem[];
  moreErrors: number;
  /** Worth a look, but they do not stop the import. */
  warnings: ImportProblem[];
  moreWarnings: number;
  /** What the import will set off (for example "4 doses are already overdue, so the nightly scan will notify those people"). */
  notes: string[];
  preview: ImportPreviewRow[];
  canImport: boolean;
}

export interface ImportCommitResult {
  kind: ImportKind;
  label: string;
  added: number;
  alreadyOnFile: number;
}

export const MAX_IMPORT_BYTES = 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;
export const MAX_PROBLEMS_SHOWN = 200;
export const PREVIEW_ROWS = 8;
