import { describe, expect, it } from 'vitest'
import { clampPage, clinicalClearanceText, closeCaseText, cxrText, exposureDay, filterRows, genexpertText, longDate, matchesSearch, monthYear, registryTitle, staffRecordFacts, type RegistryBucket, type RegistryPerson, type StaffRecordSheet } from './registry'

const person = (over: Partial<RegistryPerson> & { bucket?: RegistryBucket } = {}) => ({
  id: 'e1',
  employeeId: 'VMMC-21-0012',
  fullName: 'Dr. Roberto Santos',
  jobTitle: 'Consultant Pulmonologist',
  department: { name: 'Pulmonology / TB DOTS', code: 'PULM' },
  bucket: 'UP_TO_DATE' as RegistryBucket,
  ...over,
})

describe('matchesSearch — name, Employee ID or department, case-insensitive', () => {
  const row = person()
  it.each(['roberto', 'ROBERTO', 'vmmc-21', '0012', 'pulmonology', 'pulm'])('matches "%s"', (q) => expect(matchesSearch(row, q)).toBe(true))
  it('an empty or blank search matches everyone', () => {
    expect(matchesSearch(row, '')).toBe(true)
    expect(matchesSearch(row, '   ')).toBe(true)
  })
  it('does not match unrelated text, and does not search the job title', () => {
    expect(matchesSearch(row, 'radiology')).toBe(false)
    expect(matchesSearch(row, 'consultant')).toBe(false)
  })
})

describe('filterRows', () => {
  const rows = [
    person({ id: '1', fullName: 'Ana Reyes', bucket: 'OVERDUE' }),
    person({ id: '2', fullName: 'Ben Cruz', bucket: 'UP_TO_DATE', department: { name: 'Radiology', code: 'RAD' } }),
    person({ id: '3', fullName: 'Carla Diaz', bucket: 'NO_RECORD' }),
  ]
  it('ALL keeps every status', () => expect(filterRows(rows, '', 'ALL')).toHaveLength(3))
  it('narrows to one status', () => expect(filterRows(rows, '', 'OVERDUE').map((r) => r.id)).toEqual(['1']))
  it('NO_RECORD is its own status, not folded into overdue', () => expect(filterRows(rows, '', 'NO_RECORD').map((r) => r.id)).toEqual(['3']))
  it('combines search and status', () => {
    expect(filterRows(rows, 'radiology', 'ALL').map((r) => r.id)).toEqual(['2'])
    expect(filterRows(rows, 'radiology', 'OVERDUE')).toEqual([])
  })
})

describe('result wording — never claims a result that was not reported', () => {
  it('chest x-ray', () => {
    expect(cxrText('CLEARED', true)).toBe('Cleared')
    expect(cxrText('INFILTRATE', true)).toBe('Infiltrate noted')
    expect(cxrText('PENDING', true)).toBe('Result pending')
    expect(cxrText('NOT_APPLICABLE', true)).toBe('Not reported')
    expect(cxrText('NOT_APPLICABLE', false)).toBe('No exam on file')
  })
  it('GeneXpert', () => {
    expect(genexpertText('NOT_DETECTED', true)).toBe('MTB Not Detected')
    expect(genexpertText('DETECTED', true)).toBe('MTB Detected')
    expect(genexpertText('NOT_APPLICABLE', true)).toBe('N/A')
    expect(genexpertText('NOT_APPLICABLE', false)).toBe('—')
  })
})

describe('exposureDay', () => {
  const today = new Date(2026, 5, 15) // 15 Jun 2026, local
  it('counts the exposure day as Day 1', () => {
    expect(exposureDay('2026-06-15', today)).toBe(1)
    expect(exposureDay('2026-06-13', today)).toBe(3)
  })
  it('never goes below Day 1 for a future-dated entry', () => expect(exposureDay('2026-07-01', today)).toBe(1))
})

describe('date formatting is timezone-stable', () => {
  it('monthYear reads a month-end date in that month, not the next', () => expect(monthYear('2026-08-31')).toBe('Aug 2026'))
  it('longDate formats a plain date and a timestamp', () => {
    expect(longDate('2026-09-05')).toBe('September 5, 2026')
    expect(longDate('2026-09-05T08:30:00Z')).toBe('September 5, 2026')
  })
})

describe('staffRecordFacts — the unit head\'s printable staff record', () => {
  const record = (over: Partial<StaffRecordSheet> = {}): StaffRecordSheet => ({
    fullName: 'Pio Ramirez',
    employeeId: 'VMMC-25-0024',
    jobTitle: 'Pulmonary Medicine Staff',
    department: { name: 'Pulmonary Medicine' },
    status: 'COMPLIANT',
    clinicalStatus: 'COMPLIANT',
    dueDate: '2026-12-31',
    cxrResult: 'CLEARED',
    genexpertResult: 'NOT_DETECTED',
    examDate: '2026-11-01',
    ...over,
  })
  const byLabel = (r: StaffRecordSheet) => Object.fromEntries(staffRecordFacts(r).map((f) => [f.label, f]))

  it('a cleared person reads cleared and compliant, with the exam and due dates in words', () => {
    const f = byLabel(record())
    expect(f['Chest Radiograph Status']).toMatchObject({ value: 'Cleared', danger: false, plain: false })
    expect(f['GeneXpert Status']).toMatchObject({ value: 'MTB Not Detected', danger: false, plain: false })
    expect(f['Annual Physical Exam Date'].value).toBe('November 1, 2026')
    expect(f['Annual Exam Due By'].value).toBe('December 31, 2026')
    expect(f['Compliance Status']).toMatchObject({ value: 'Compliant', danger: false })
    expect(f['Clinical Status']).toMatchObject({ value: 'Cleared', danger: false })
  })

  it('a positive finding is flagged red and the clinical status says it needs follow-up', () => {
    const f = byLabel(record({ cxrResult: 'INFILTRATE', genexpertResult: 'DETECTED', clinicalStatus: 'CRITICAL' }))
    expect(f['Chest Radiograph Status']).toMatchObject({ value: 'Infiltrate noted', danger: true })
    expect(f['GeneXpert Status']).toMatchObject({ value: 'MTB Detected', danger: true })
    expect(f['Clinical Status']).toMatchObject({ value: 'Critical, needs clinical follow-up', danger: true })
  })

  it('someone with no exam on file gets no GeneXpert line and no invented dates or results', () => {
    const f = byLabel(record({ examDate: null, cxrResult: 'NOT_APPLICABLE', genexpertResult: 'NOT_APPLICABLE', status: 'PENDING', clinicalStatus: 'PENDING' }))
    expect(f['GeneXpert Status']).toBeUndefined()
    expect(f['Chest Radiograph Status']).toMatchObject({ value: 'No exam on file', danger: false, plain: true }) // never green: nothing was cleared
    expect(f['Annual Physical Exam Date']).toMatchObject({ value: 'No exam on file', plain: true })
    expect(f['Compliance Status']).toMatchObject({ value: 'Pending', danger: false, plain: true })
    expect(f['Clinical Status']).toMatchObject({ value: 'No result yet', plain: true })
  })

  it('keeps the two statuses separate: overdue yet free of findings, and on time yet critical', () => {
    const overdue = byLabel(record({ status: 'OVERDUE', clinicalStatus: 'COMPLIANT' }))
    expect(overdue['Compliance Status']).toMatchObject({ value: 'Overdue', danger: true })
    expect(overdue['Clinical Status'].danger).toBe(false)
    const onTimeCritical = byLabel(record({ status: 'COMPLIANT', clinicalStatus: 'CRITICAL' }))
    expect(onTimeCritical['Compliance Status'].danger).toBe(false)
    expect(onTimeCritical['Clinical Status'].danger).toBe(true)
    expect(byLabel(record({ status: 'NON_COMPLIANT' }))['Compliance Status']).toMatchObject({ value: 'Non-Compliant', danger: true })
  })
})

describe('registryTitle — the unit head\'s tracker heading names their own section', () => {
  it.each(['Oncology', 'Heart Institute', 'Neurology', 'Gastroenterology', 'Nephrology', 'Pulmonary Medicine'])(
    'puts "%s" after the dot, never another section\'s name',
    (name) => expect(registryTitle(name)).toBe(`Staff Registry · ${name}`),
  )
  it('falls back to the plain title while the department is unknown, never "Pulmonary" or "undefined"', () => {
    for (const unknown of [undefined, null, '', '   ']) expect(registryTitle(unknown)).toBe('Staff Registry')
  })
  it('trims stray spaces around the name', () => expect(registryTitle('  Oncology ')).toBe('Staff Registry · Oncology'))
})

describe('clinicalClearanceText', () => {
  it('names the physician and the day', () => {
    expect(clinicalClearanceText({ physicianName: 'Dr. Elena Cruz', clearanceDate: '2026-06-19' })).toBe('Cleared by Dr. Elena Cruz on June 19, 2026')
  })
  it('still reads sensibly when the closure on file cannot be found', () => {
    expect(clinicalClearanceText({ physicianName: null, clearanceDate: null })).toBe('Cleared by a physician')
    expect(clinicalClearanceText({ physicianName: '  ', clearanceDate: '2026-06-19' })).toBe('Cleared by a physician on June 19, 2026')
    expect(clinicalClearanceText({ physicianName: 'Dr. Cruz', clearanceDate: null })).toBe('Cleared by Dr. Cruz')
  })
})

describe('closeCaseText: what closing a Critical case will do', () => {
  it("this year's case clears the person for the year", () => {
    for (const none of [null, undefined]) {
      expect(closeCaseText('Ana Reyes', none)).toEqual({
        found: 'An approved result for this person was positive.',
        effect: 'They will count as cleared for this year and will be told in the app.',
        done: 'Ana Reyes now counts as cleared and has been told in the app. Their clinical alert is resolved.',
      })
    }
  })

  it("an earlier year's case never claims to clear this year", () => {
    expect(closeCaseText('Ana Reyes', 2026)).toEqual({
      found: 'An approved result for this person in 2026 was positive, and the case is still open.',
      effect: 'This closes the case from 2026 and they will be told in the app. It does not change this year’s exam.',
      done: 'The case from 2026 for Ana Reyes is closed and they have been told in the app. Their clinical alert is resolved.',
    })
  })
})

describe('clampPage', () => {
  it('stays put when the page still exists', () => expect(clampPage(1, 25, 10)).toBe(1))
  it('falls back to the last page when a new search leaves fewer rows', () => expect(clampPage(4, 12, 10)).toBe(1))
  it('is page 0 when there are no rows', () => expect(clampPage(3, 0, 10)).toBe(0))
})
