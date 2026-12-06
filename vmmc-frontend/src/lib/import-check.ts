/**
 * The checked file import (administrator, Modules Registry): the shapes the server answers with, and the small pure helpers the
 * window uses. The rules about what a row may contain live on the server (`vmmc-backend/src/imports/`), which checks the file
 * itself; nothing here decides whether a record is valid. The two repos share no code, so the 1 MB limit is kept equal by hand.
 */

export type ImportKind = 'IMMUNIZATION' | 'PEP' | 'PRE_EMPLOYMENT'

/** The registry tab each kind belongs to (the annual physical exam tab has no import: see `kindForTab`). */
export type ImportTab = 'immunization' | 'pep' | 'pre-employment'

export const MAX_IMPORT_BYTES = 1024 * 1024

export interface ImportColumn {
  name: string
  required: boolean
  help: string
  example: string
}

export interface ImportKindInfo {
  kind: ImportKind
  label: string
  columns: ImportColumn[]
}

export interface ImportProblem {
  line: number | null
  column: string | null
  message: string
}

export interface ImportPreviewRow {
  line: number
  person: string
  summary: string
}

export interface ImportCheckReport {
  kind: ImportKind
  label: string
  rowsRead: number
  willAdd: number
  alreadyOnFile: number
  repeatedInFile: number
  errors: ImportProblem[]
  moreErrors: number
  warnings: ImportProblem[]
  moreWarnings: number
  notes: string[]
  preview: ImportPreviewRow[]
  canImport: boolean
}

export interface ImportCommitResult {
  kind: ImportKind
  label: string
  added: number
  alreadyOnFile: number
}

/** The registry tab each kind is opened from, and back. */
const TAB_BY_KIND: Record<ImportKind, ImportTab> = { IMMUNIZATION: 'immunization', PEP: 'pep', PRE_EMPLOYMENT: 'pre-employment' }

export function tabForKind(kind: ImportKind): ImportTab {
  return TAB_BY_KIND[kind]
}

/** The kind to offer first for a registry tab; the annual physical exam tab has none (those records come from verified documents). */
export function kindForTab(tab: string): ImportKind | null {
  return (Object.keys(TAB_BY_KIND) as ImportKind[]).find((kind) => TAB_BY_KIND[kind] === tab) ?? null
}

/** How the kind is written in a web address: the server reads it in any case, with a hyphen or an underscore. */
export function kindPath(kind: ImportKind): string {
  return kind.toLowerCase().replace(/_/g, '-')
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// ---------------------------------------------------------------------------------------------------------------
// The template
// ---------------------------------------------------------------------------------------------------------------

/** One value as a CSV cell: wrapped in quotes (with quotes doubled) only when it holds a comma, a quote or a line break. */
function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** The first row names the columns; the second is one made-up example row to copy the shape from. Lines end CRLF, as Excel writes them. */
export function templateCsv(columns: ImportColumn[]): string {
  return `${columns.map((c) => csvCell(c.name)).join(',')}\r\n${columns.map((c) => csvCell(c.example)).join(',')}\r\n`
}

export function templateFileName(kind: ImportKind): string {
  return `vmmc-import-${kindPath(kind)}-template.csv`
}

// ---------------------------------------------------------------------------------------------------------------
// The chosen file
// ---------------------------------------------------------------------------------------------------------------

const SPREADSHEET_EXTENSION = /\.(xlsx|xlsm|xlsb|xls|ods|numbers)$/i

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** A problem with the chosen file that can be told before anything is sent, or null. The server checks everything again. */
export function fileProblem(file: { name: string; size: number }): string | null {
  if (SPREADSHEET_EXTENSION.test(file.name)) {
    return 'This is a spreadsheet, not a CSV file. In Excel use File, Save As, and choose "CSV UTF-8 (Comma delimited)", then choose that file.'
  }
  if (file.size === 0) return 'This file is empty.'
  if (file.size > MAX_IMPORT_BYTES) {
    return `This file is ${formatFileSize(file.size)}. The largest file that can be imported is 1 MB; split it into smaller files.`
  }
  return null
}

// ---------------------------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------------------------

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])
const asCount = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0)

/**
 * Reads a report from the server's answer, with a safe default for anything missing (the frontend and backend deploy
 * separately, so a field added later must not crash the window while the other side catches up). Null when it is not a report.
 */
export function readReport(raw: unknown): ImportCheckReport | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.kind !== 'string') return null
  return {
    kind: r.kind as ImportKind,
    label: typeof r.label === 'string' ? r.label : '',
    rowsRead: asCount(r.rowsRead),
    willAdd: asCount(r.willAdd),
    alreadyOnFile: asCount(r.alreadyOnFile),
    repeatedInFile: asCount(r.repeatedInFile),
    errors: asArray<ImportProblem>(r.errors),
    moreErrors: asCount(r.moreErrors),
    warnings: asArray<ImportProblem>(r.warnings),
    moreWarnings: asCount(r.moreWarnings),
    notes: asArray<string>(r.notes),
    preview: asArray<ImportPreviewRow>(r.preview),
    canImport: r.canImport === true,
  }
}

/** The report a refused import carries: the server answers 400 with `{ message, report }`. */
export function reportFromError(body: unknown): ImportCheckReport | null {
  return body && typeof body === 'object' ? readReport((body as { report?: unknown }).report) : null
}

/** How many problems the file has in all, counting the ones the list does not show. */
export function problemCount(report: Pick<ImportCheckReport, 'errors' | 'moreErrors'>): number {
  return report.errors.length + report.moreErrors
}

/** Where a problem is, as the person would look for it in the sheet. */
export function problemLocation(problem: Pick<ImportProblem, 'line' | 'column'>): string {
  if (problem.line != null && problem.column) return `Line ${problem.line} · ${problem.column}`
  if (problem.line != null) return `Line ${problem.line}`
  if (problem.column) return problem.column
  return 'The file'
}

/** The one sentence that says what the check found. */
export function reportHeadline(report: ImportCheckReport): string {
  const problems = problemCount(report)
  if (problems > 0) {
    return `${plural(problems, 'problem')} found. Nothing has been imported. Correct the file and check it again.`
  }
  if (report.canImport) {
    return `The file is ready: ${plural(report.willAdd, 'new record')} will be added.`
  }
  return 'There is nothing new to import: every row is already in the registry.'
}

export function importButtonLabel(willAdd: number): string {
  return `Import ${plural(willAdd, 'record')}`
}

/** What a finished import says. */
export function importedMessage(result: Pick<ImportCommitResult, 'added' | 'alreadyOnFile' | 'label'>): string {
  const n = result.alreadyOnFile
  const skipped = n > 0 ? (n === 1 ? ' 1 row was already on file and was left as it was.' : ` ${n} rows were already on file and were left as they were.`) : ''
  return `${plural(result.added, 'record')} added to ${result.label}.${skipped}`
}

/**
 * The counts shown above the problems, in the order a person reads them. Zero counts of the two skip-kinds are left out. While the
 * file has a problem nothing will be added at all (a file is saved whole or not at all), so the new rows are not said to "be added".
 */
export function reportCounts(report: ImportCheckReport): { label: string; value: number }[] {
  const counts = [
    { label: 'Rows read', value: report.rowsRead },
    { label: problemCount(report) > 0 ? 'New rows with no problem' : 'Will be added', value: report.willAdd },
  ]
  if (report.alreadyOnFile > 0) counts.push({ label: 'Already on file', value: report.alreadyOnFile })
  if (report.repeatedInFile > 0) counts.push({ label: 'Repeated in the file', value: report.repeatedInFile })
  return counts
}

/** A line under a list that is cut short ("12 more problems are not shown"), or null when nothing was cut. */
export function moreText(more: number, noun: 'problem' | 'warning'): string | null {
  if (more <= 0) return null
  const count = plural(more, `more ${noun}`, `more ${noun}s`)
  return noun === 'problem' ? `${count} not shown. Correct the ones above, then check the file again to see the rest.` : `${count} not shown.`
}
