/** What a file can carry: the hospital's staff list, or one of the logbooks. One file holds one kind, because each has its own
 * columns. The staff list comes first: the logbook rows are for people who are already on it. */
export const IMPORT_KINDS = ['STAFF', 'IMMUNIZATION', 'PEP', 'PRE_EMPLOYMENT'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const IMPORT_KIND_LABELS: Record<ImportKind, string> = {
  STAFF: 'Staff list',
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
  /** People whose details the import would correct. Only the staff list corrects anything. */
  willUpdate: number;
  /** Each correction as old → new, to be read before it is saved. */
  corrections: ImportPreviewRow[];
  moreCorrections: number;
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
  updated: number;
  alreadyOnFile: number;
  /** People whose old exam record could not be replaced after their dates were corrected, to be looked at in the registry. */
  examsToCheck: number;
}

export const MAX_IMPORT_BYTES = 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;
export const MAX_PROBLEMS_SHOWN = 200;
export const PREVIEW_ROWS = 8;
