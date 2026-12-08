import { describe, expect, it } from 'vitest'
import {
  examsToCheckText,
  fileProblem,
  formatFileSize,
  importButtonLabel,
  importedMessage,
  kindForTab,
  kindPath,
  MAX_IMPORT_BYTES,
  moreText,
  problemCount,
  problemLocation,
  readReport,
  reportCounts,
  reportFromError,
  reportHeadline,
  tabForKind,
  templateCsv,
  templateFileName,
  windowText,
  type ImportCheckReport,
  type ImportColumn,
} from './import-check'

const report = (over: Partial<ImportCheckReport> = {}): ImportCheckReport => ({
  kind: 'IMMUNIZATION',
  label: 'Quarterly immunizations',
  rowsRead: 5,
  willAdd: 4,
  willUpdate: 0,
  corrections: [],
  moreCorrections: 0,
  alreadyOnFile: 0,
  repeatedInFile: 0,
  errors: [],
  moreErrors: 0,
  warnings: [],
  moreWarnings: 0,
  notes: [],
  preview: [],
  canImport: true,
  ...over,
})

describe('which kind belongs to which registry tab', () => {
  it('offers the staff list on the first tab, and each logbook on its own tab', () => {
    expect(kindForTab('immunization')).toBe('IMMUNIZATION')
    expect(kindForTab('pep')).toBe('PEP')
    expect(kindForTab('pre-employment')).toBe('PRE_EMPLOYMENT')
    expect(kindForTab('ape')).toBe('STAFF')
    expect(kindForTab('')).toBeNull()
  })

  it('maps back, so a finished import refreshes the tab it belongs to', () => {
    expect(tabForKind('STAFF')).toBe('ape')
    expect(tabForKind('IMMUNIZATION')).toBe('immunization')
    expect(tabForKind('PEP')).toBe('pep')
    expect(tabForKind('PRE_EMPLOYMENT')).toBe('pre-employment')
  })

  it('writes the kind the way the web address takes it', () => {
    expect(kindPath('IMMUNIZATION')).toBe('immunization')
    expect(kindPath('PEP')).toBe('pep')
    expect(kindPath('PRE_EMPLOYMENT')).toBe('pre-employment')
  })
})

describe('templateCsv', () => {
  const columns: ImportColumn[] = [
    { name: 'employee_id', required: true, help: '', example: 'VMMC-00-0000' },
    { name: 'notes', required: false, help: '', example: 'Left hand, "needle"' },
    { name: 'dose', required: true, help: '', example: '1' },
  ]

  it('is the column names, then one example row, with the lines ended the way Excel ends them', () => {
    expect(templateCsv(columns)).toBe('employee_id,notes,dose\r\nVMMC-00-0000,"Left hand, ""needle""",1\r\n')
  })

  it('quotes a value with only a comma in it, so it stays one cell', () => {
    expect(templateCsv([{ name: 'a', required: true, help: '', example: 'Dela Cruz, Ana' }])).toBe('a\r\n"Dela Cruz, Ana"\r\n')
  })

  it('leaves a plain value unquoted and quotes one with a line break', () => {
    expect(templateCsv([{ name: 'a', required: true, help: '', example: 'x y' }])).toBe('a\r\nx y\r\n')
    expect(templateCsv([{ name: 'a', required: true, help: '', example: 'x\ny' }])).toBe('a\r\n"x\ny"\r\n')
  })

  it('names the file after the kind', () => {
    expect(templateFileName('PRE_EMPLOYMENT')).toBe('vmmc-import-pre-employment-template.csv')
    expect(templateFileName('PEP')).toBe('vmmc-import-pep-template.csv')
  })
})

describe('fileProblem', () => {
  it('accepts a normal CSV, and a file of exactly 1 MB', () => {
    expect(fileProblem({ name: 'doses.csv', size: 2048 })).toBeNull()
    expect(fileProblem({ name: 'DOSES.CSV', size: 1 })).toBeNull()
    expect(fileProblem({ name: 'doses.csv', size: MAX_IMPORT_BYTES })).toBeNull()
    expect(fileProblem({ name: 'doses.txt', size: 100 })).toBeNull()
  })

  it('refuses an empty file, and one byte over 1 MB, saying how big it is', () => {
    expect(fileProblem({ name: 'doses.csv', size: 0 })).toBe('This file is empty.')
    const message = fileProblem({ name: 'doses.csv', size: MAX_IMPORT_BYTES + 1 })
    expect(message).toContain('The largest file that can be imported is 1 MB')
    expect(message).toContain('1.0 MB')
  })

  it.each(['book.xlsx', 'book.XLS', 'book.xlsm', 'book.ods', 'book.numbers'])('turns a spreadsheet (%s) away with the way to save a CSV', (name) => {
    expect(fileProblem({ name, size: 100 })).toContain('CSV UTF-8 (Comma delimited)')
  })

  it('does not take a file for a spreadsheet only because the word appears in its name', () => {
    expect(fileProblem({ name: 'xlsx-export.csv', size: 100 })).toBeNull()
  })
})

describe('formatFileSize', () => {
  it('uses bytes, KB and MB', () => {
    expect(formatFileSize(10)).toBe('10 bytes')
    expect(formatFileSize(1023)).toBe('1023 bytes')
    expect(formatFileSize(2048)).toBe('2 KB')
    expect(formatFileSize(1024 * 1024)).toBe('1.0 MB')
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe('1.5 MB')
  })
})

describe('readReport', () => {
  it('reads a full report as it is', () => {
    const full = report({ errors: [{ line: 3, column: 'dose', message: 'bad' }], moreErrors: 2, notes: ['n'], preview: [{ line: 2, person: 'Ana', summary: 'x' }], canImport: false })
    expect(readReport(full)).toEqual(full)
  })

  it('gives a safe default to anything missing, so a newer or older server cannot crash the window', () => {
    expect(readReport({ kind: 'PEP' })).toEqual({
      kind: 'PEP', label: '', rowsRead: 0, willAdd: 0, willUpdate: 0, corrections: [], moreCorrections: 0, alreadyOnFile: 0, repeatedInFile: 0,
      errors: [], moreErrors: 0, warnings: [], moreWarnings: 0, notes: [], preview: [], canImport: false,
    })
    expect(readReport({ kind: 'PEP', errors: null, notes: 'x', willAdd: 'many', moreErrors: -4 })).toMatchObject({ errors: [], notes: [], willAdd: 0, moreErrors: 0 })
  })

  it('is only true for canImport when the server said exactly true', () => {
    expect(readReport({ kind: 'PEP', canImport: 'yes' })?.canImport).toBe(false)
    expect(readReport({ kind: 'PEP', canImport: true })?.canImport).toBe(true)
  })

  it('is not a report when it has no kind', () => {
    expect(readReport(null)).toBeNull()
    expect(readReport('text')).toBeNull()
    expect(readReport({ willAdd: 3 })).toBeNull()
  })

  it('finds the report in a refused import’s answer', () => {
    expect(reportFromError({ message: 'x', report: report({ willAdd: 0, canImport: false }) })?.canImport).toBe(false)
    expect(reportFromError({ message: 'x' })).toBeNull()
    expect(reportFromError(undefined)).toBeNull()
    expect(reportFromError('x')).toBeNull()
  })
})

describe('problems', () => {
  it('counts the ones shown and the ones not shown', () => {
    expect(problemCount({ errors: [{ line: 2, column: null, message: 'a' }], moreErrors: 5 })).toBe(6)
    expect(problemCount({ errors: [], moreErrors: 0 })).toBe(0)
  })

  it('says where each is, the way the sheet is read', () => {
    expect(problemLocation({ line: 4, column: 'dose' })).toBe('Line 4 · dose')
    expect(problemLocation({ line: 4, column: null })).toBe('Line 4')
    expect(problemLocation({ line: null, column: 'dose' })).toBe('dose')
    expect(problemLocation({ line: null, column: null })).toBe('The file')
    expect(problemLocation({ line: 0, column: null })).toBe('Line 0')
  })

  it('tells a reader how many were cut off, for problems and for warnings, and nothing when none were', () => {
    expect(moreText(0, 'problem')).toBeNull()
    expect(moreText(-1, 'warning')).toBeNull()
    expect(moreText(1, 'problem')).toBe('1 more problem not shown. Correct the ones above, then check the file again to see the rest.')
    expect(moreText(12, 'problem')).toContain('12 more problems not shown')
    expect(moreText(3, 'warning')).toBe('3 more warnings not shown.')
  })
})

describe('reportHeadline', () => {
  it('counts the problems, including ones not shown, and says nothing was imported', () => {
    const h = reportHeadline(report({ canImport: false, errors: [{ line: 2, column: null, message: 'a' }], moreErrors: 1 }))
    expect(h).toBe('2 problems found. Nothing has been imported. Correct the file and check it again.')
    expect(reportHeadline(report({ canImport: false, errors: [{ line: 2, column: null, message: 'a' }] }))).toContain('1 problem found.')
  })

  it('says how many records will be added when it is ready', () => {
    expect(reportHeadline(report({ willAdd: 4 }))).toBe('The file is ready: 4 new records will be added.')
    expect(reportHeadline(report({ willAdd: 1 }))).toBe('The file is ready: 1 new record will be added.')
  })

  it('says there is nothing new when there are no problems and nothing to add', () => {
    expect(reportHeadline(report({ willAdd: 0, alreadyOnFile: 3, canImport: false }))).toBe('There is nothing new to import: every row is already in the registry.')
  })

  it('puts the problems first even when the server said it could import', () => {
    expect(reportHeadline(report({ canImport: true, moreErrors: 3 }))).toContain('3 problems found')
  })
})

describe('the import button and the finished message', () => {
  it('names the number of records on the button', () => {
    expect(importButtonLabel(report({ willAdd: 1 }))).toBe('Import 1 record')
    expect(importButtonLabel(report({ willAdd: 240 }))).toBe('Import 240 records')
  })

  it('says what was added, and mentions rows that were already on file', () => {
    expect(importedMessage({ kind: 'IMMUNIZATION', added: 3, alreadyOnFile: 0, label: 'Quarterly immunizations' })).toBe('3 records added to Quarterly immunizations.')
    expect(importedMessage({ kind: 'PEP', added: 1, alreadyOnFile: 1, label: 'Exposure (PEP) logs' })).toBe('1 record added to Exposure (PEP) logs. 1 row was already on file and was left as it was.')
    expect(importedMessage({ kind: 'PRE_EMPLOYMENT', added: 2, alreadyOnFile: 4, label: 'Pre-employment clearances' })).toContain('4 rows were already on file and were left as they were.')
  })
})

describe('reportCounts', () => {
  it('always shows rows read and will be added, and the two skip counts only when they are above zero', () => {
    expect(reportCounts(report())).toEqual([{ label: 'Rows read', value: 5 }, { label: 'Will be added', value: 4 }])
    expect(reportCounts(report({ alreadyOnFile: 2, repeatedInFile: 1 }))).toEqual([
      { label: 'Rows read', value: 5 },
      { label: 'Will be added', value: 4 },
      { label: 'Already on file', value: 2 },
      { label: 'Repeated in the file', value: 1 },
    ])
  })

  it('does not say rows "will be added" while the file has a problem, because nothing is added until it is corrected', () => {
    const withProblem = report({ canImport: false, willAdd: 2, errors: [{ line: 3, column: null, message: 'x' }] })
    expect(reportCounts(withProblem)[1]).toEqual({ label: 'New rows with no problem', value: 2 })
    expect(reportCounts(report({ canImport: false, willAdd: 2, moreErrors: 1 }))[1].label).toBe('New rows with no problem')
  })
})

describe('the staff list', () => {
  const staff = (over: Partial<ImportCheckReport> = {}) => report({ kind: 'STAFF', label: 'Staff list', willAdd: 3, ...over })
  const done = (over: { added?: number; updated?: number; alreadyOnFile?: number }) =>
    importedMessage({ kind: 'STAFF', label: 'Staff list', added: 0, updated: 0, alreadyOnFile: 0, ...over })

  it('says how many people will be added and corrected', () => {
    expect(reportHeadline(staff())).toBe('The file is ready: 3 people will be added.')
    expect(reportHeadline(staff({ willAdd: 1, willUpdate: 2 }))).toBe('The file is ready: 1 person will be added and 2 will be corrected.')
    expect(reportHeadline(staff({ willAdd: 0, willUpdate: 1 }))).toBe('The file is ready: 1 person will be corrected.')
    expect(reportHeadline(staff({ willAdd: 0, canImport: false }))).toBe('There is nothing to import: this file adds nobody and corrects nobody.')
  })

  it('counts the corrections beside the additions, and does not promise them while there is a problem', () => {
    expect(reportCounts(staff({ willUpdate: 2 })).map((c) => c.label)).toEqual(['Rows read', 'Will be added', 'Will be corrected'])
    expect(reportCounts(staff({ willUpdate: 2, moreErrors: 1 })).map((c) => c.label)).toEqual(['Rows read', 'New rows with no problem', 'Corrections with no problem'])
  })

  it('names the number of people on the button, new and corrected together', () => {
    expect(importButtonLabel(staff({ willAdd: 1 }))).toBe('Import 1 person')
    expect(importButtonLabel(staff({ willAdd: 3, willUpdate: 2 }))).toBe('Import 5 people')
  })

  it('says what was done', () => {
    expect(done({ added: 3 })).toBe('3 people added.')
    expect(done({ added: 1, updated: 2 })).toBe('1 person added and 2 corrected.')
    expect(done({ updated: 1, alreadyOnFile: 1 })).toBe('1 person corrected. 1 person was already up to date.')
    expect(done({ added: 2, alreadyOnFile: 4 })).toBe('2 people added. 4 people were already up to date.')
  })

  it('asks for a look at exam records that could not be replaced, and says nothing when there are none', () => {
    expect(examsToCheckText(0)).toBeNull()
    expect(examsToCheckText(undefined)).toBeNull()
    expect(examsToCheckText(1)).toBe('Check the exam record of 1 person in the registry. Their dates were corrected, but an old record could not be replaced.')
    expect(examsToCheckText(3)).toContain('exam records of 3 people')
  })

  it('explains itself differently from a logbook', () => {
    expect(windowText('STAFF').intro).toContain('Anyone who has signed up is never changed')
    expect(windowText('STAFF').intro).toContain('Exam results are not imported')
    expect(windowText('STAFF').columns).toContain('a wrong ID cannot be corrected')
    expect(windowText('STAFF').afterImport).toContain('creates their own account')
    expect(windowText('PEP').intro).toContain('only added')
    expect(windowText('PEP').columns).toContain('must already be on the staff list')
  })

  it('reads the corrections from a report', () => {
    const corrections = [{ line: 2, person: 'Ana (VMMC-26-0001)', summary: 'email: a → b' }]
    expect(readReport({ kind: 'STAFF', willUpdate: 1, corrections, moreCorrections: 3 })).toMatchObject({ willUpdate: 1, corrections, moreCorrections: 3 })
    expect(moreText(3, 'correction')).toBe('3 more corrections not shown.')
  })
})
