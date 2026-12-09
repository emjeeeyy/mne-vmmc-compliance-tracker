import { describe, expect, it } from 'vitest'
import { bucketOf, cardTag, CLEARANCE_VIEWS, DEFAULT_CLEARANCE_VIEW, dueLine, filterSection, parseSectionFilter, registryPath, sectionCounts, SECTION_FILTERS, SECTION_SEARCH_PLACEHOLDER, stripColor, viewButtonLabel, type SectionEntry } from './section-registry'

/** A row of GET /compliance/tracker, as the unit head's section registry reads it. */
const entry = (over: Partial<SectionEntry> = {}): SectionEntry => ({
  employeeId: 'VMMC-25-0007',
  fullName: 'Nina Cruz',
  status: 'NON_COMPLIANT',
  clinicalStatus: 'PENDING',
  dueDate: '2026-06-30',
  examDate: null,
  bucket: 'DUE_SOON',
  ...over,
})
const cleared = (over: Partial<SectionEntry> = {}) => entry({ status: 'COMPLIANT', clinicalStatus: 'COMPLIANT', bucket: 'UP_TO_DATE', examDate: '2026-05-04', ...over })
const overdue = (over: Partial<SectionEntry> = {}) => entry({ status: 'OVERDUE', bucket: 'OVERDUE', dueDate: '2026-05-31', ...over })
const critical = (over: Partial<SectionEntry> = {}) => cleared({ clinicalStatus: 'CRITICAL', bucket: 'OVERDUE', ...over })

describe('bucketOf - the one word for where a person stands', () => {
  it('uses the word the server worked out', () => {
    expect(bucketOf(entry({ bucket: 'OVERDUE' }))).toBe('OVERDUE')
    expect(bucketOf(cleared())).toBe('UP_TO_DATE')
  })

  // A new frontend can meet an old backend for a while after a deploy; it does not send the word yet.
  it('works it out from the status when an older backend does not send it', () => {
    expect(bucketOf(entry({ bucket: undefined, status: 'COMPLIANT', clinicalStatus: 'COMPLIANT' }))).toBe('UP_TO_DATE')
    expect(bucketOf(entry({ bucket: undefined, status: 'OVERDUE' }))).toBe('OVERDUE')
    expect(bucketOf(entry({ bucket: undefined, status: 'NON_COMPLIANT' }))).toBe('DUE_SOON')
    expect(bucketOf(entry({ bucket: undefined, status: 'PENDING' }))).toBe('DUE_SOON')
    expect(bucketOf(entry({ bucket: undefined, status: 'COMPLIANT', clinicalStatus: 'CRITICAL' }))).toBe('OVERDUE')
  })
})

describe('cardTag - every card says where the person stands, not only the bad cases', () => {
  it('Cleared, Due Soon and Overdue', () => {
    expect(cardTag(cleared())).toEqual({ label: 'Cleared', tone: 'green' })
    expect(cardTag(entry())).toEqual({ label: 'Due Soon', tone: 'amber' })
    expect(cardTag(overdue())).toEqual({ label: 'Overdue', tone: 'red' })
  })

  it('a Critical case is called Critical, even when the paperwork came in on time', () => {
    expect(cardTag(critical())).toEqual({ label: 'Critical', tone: 'red' })
  })
})

describe('stripColor - the colour of the card edge follows the tag, not only the clinical result', () => {
  it('red for Overdue and Critical, amber for Due Soon, green only for Cleared', () => {
    expect(stripColor(overdue())).toBe('#e53e3e')
    expect(stripColor(critical())).toBe('#e53e3e')
    expect(stripColor(entry())).toBe('#dd8b3a')
    expect(stripColor(cleared())).toBe('#38a169')
  })
})

describe('dueLine - the deadline, for the people it matters for', () => {
  it('says when a Due Soon person is due, and when an Overdue one was due', () => {
    expect(dueLine(entry())).toBe('Due June 30, 2026')
    expect(dueLine(overdue())).toBe('Was due May 31, 2026')
  })

  it('says nothing for a cleared person or a Critical case, whose tag already says it', () => {
    expect(dueLine(cleared())).toBeNull()
    expect(dueLine(critical({ dueDate: '2099-01-31' }))).toBeNull()
  })
})

describe('viewButtonLabel - everyone has a button, the paper\'s own words where there is an exam', () => {
  it('is the paper\'s label for a person with an exam on file', () => {
    expect(viewButtonLabel(cleared())).toBe('View Official X-Ray PDF')
  })

  it('opens the record of a person with no exam on file too', () => {
    expect(viewButtonLabel(overdue())).toBe('View Record')
  })
})

describe('sectionCounts', () => {
  it('counts each word and everyone', () => {
    const rows = [cleared(), cleared({ employeeId: 'B' }), entry({ employeeId: 'C' }), overdue({ employeeId: 'D' }), critical({ employeeId: 'E' })]

    expect(sectionCounts(rows)).toEqual({ ALL: 5, UP_TO_DATE: 2, DUE_SOON: 1, OVERDUE: 2 })
  })

  it('is all zero for an empty section', () => {
    expect(sectionCounts([])).toEqual({ ALL: 0, UP_TO_DATE: 0, DUE_SOON: 0, OVERDUE: 0 })
  })
})

describe('filterSection - search, filter and put the people who need action first', () => {
  const rows = [
    cleared({ employeeId: 'VMMC-25-0001', fullName: 'Ana Reyes' }),
    entry({ employeeId: 'VMMC-25-0002', fullName: 'Ben Cruz' }),
    overdue({ employeeId: 'VMMC-25-0003', fullName: 'Carla Diaz' }),
    critical({ employeeId: 'VMMC-25-0004', fullName: 'Dan Lopez' }),
    overdue({ employeeId: 'VMMC-25-0005', fullName: 'Abel Tan' }),
  ]
  const ids = (list: SectionEntry[]) => list.map((e) => e.employeeId)

  it('puts Critical first, then Overdue, then Due Soon, then Cleared, and each group by name', () => {
    expect(ids(filterSection(rows, '', 'ALL'))).toEqual(['VMMC-25-0004', 'VMMC-25-0005', 'VMMC-25-0003', 'VMMC-25-0002', 'VMMC-25-0001'])
  })

  it('shows only the chosen word', () => {
    expect(ids(filterSection(rows, '', 'OVERDUE'))).toEqual(['VMMC-25-0004', 'VMMC-25-0005', 'VMMC-25-0003'])
    expect(ids(filterSection(rows, '', 'UP_TO_DATE'))).toEqual(['VMMC-25-0001'])
  })

  it('searches the name and the Employee ID, ignoring capitals and spaces around it', () => {
    expect(ids(filterSection(rows, '  CRUZ ', 'ALL'))).toEqual(['VMMC-25-0002'])
    expect(ids(filterSection(rows, '25-0003', 'ALL'))).toEqual(['VMMC-25-0003'])
  })

  it('searches and filters together', () => {
    expect(ids(filterSection(rows, 'a', 'OVERDUE'))).toEqual(['VMMC-25-0004', 'VMMC-25-0005', 'VMMC-25-0003'])
    expect(ids(filterSection(rows, 'carla', 'UP_TO_DATE'))).toEqual([])
  })

  it('does not change the list it was given', () => {
    // A fresh copy, in an order that is not the sorted one: the shared `rows` above may already have been put in order by a test that ran before.
    const given = [...rows].reverse()
    const before = ids(given)
    expect(before).not.toEqual(ids(filterSection(given, '', 'ALL')))
    expect(ids(given)).toEqual(before)
  })
})

describe('what the screen promises', () => {
  it('the search box promises only what the search does', () => {
    expect(SECTION_SEARCH_PLACEHOLDER).toBe('Search by name or Employee ID')
  })

  it('the filter chips are All, Cleared, Due Soon and Overdue, in that order', () => {
    expect(SECTION_FILTERS).toEqual([
      { value: 'ALL', label: 'All' },
      { value: 'UP_TO_DATE', label: 'Cleared' },
      { value: 'DUE_SOON', label: 'Due Soon' },
      { value: 'OVERDUE', label: 'Overdue' },
    ])
  })
})

describe('the registry opened already filtered, from the dashboard', () => {
  it('registryPath is the plain registry for All and carries the word for the others', () => {
    expect(registryPath('ALL')).toBe('/compliance')
    expect(registryPath('OVERDUE')).toBe('/compliance?status=OVERDUE')
    expect(registryPath('DUE_SOON')).toBe('/compliance?status=DUE_SOON')
    expect(registryPath('UP_TO_DATE')).toBe('/compliance?status=UP_TO_DATE')
  })

  it('parseSectionFilter reads the word back, in any capitals', () => {
    expect(parseSectionFilter('OVERDUE')).toBe('OVERDUE')
    expect(parseSectionFilter('due_soon')).toBe('DUE_SOON')
    expect(parseSectionFilter('Up_To_Date')).toBe('UP_TO_DATE')
  })

  it('anything it does not know, or nothing, is All, so a mistyped address still shows the whole section', () => {
    expect(parseSectionFilter(null)).toBe('ALL')
    expect(parseSectionFilter(undefined)).toBe('ALL')
    expect(parseSectionFilter('')).toBe('ALL')
    expect(parseSectionFilter('CLEARED')).toBe('ALL')
    expect(parseSectionFilter('overdue; drop table')).toBe('ALL')
  })

  it('what registryPath writes, parseSectionFilter reads', () => {
    for (const { value } of SECTION_FILTERS) {
      expect(parseSectionFilter(new URLSearchParams(registryPath(value).split('?')[1] ?? '').get('status'))).toBe(value)
    }
  })
})

describe("the unit head's two views on My Clearance & Logs", () => {
  it("are the section registry and the unit head's own clearance, in that order", () => {
    expect(CLEARANCE_VIEWS).toEqual([
      { value: 'registry', label: 'Staff Registry' },
      { value: 'mine', label: 'My Clearance' },
    ])
  })

  it("open on the registry: it is the unit head's main job, and the dashboard's links (?status=) land on it", () => {
    expect(DEFAULT_CLEARANCE_VIEW).toBe('registry')
    expect(CLEARANCE_VIEWS[0].value).toBe(DEFAULT_CLEARANCE_VIEW)
  })

  it('give each view its own word, so the switch never shows two buttons with one name', () => {
    const labels = CLEARANCE_VIEWS.map(v => v.label)
    expect(new Set(labels).size).toBe(labels.length)
    expect(new Set(CLEARANCE_VIEWS.map(v => v.value)).size).toBe(CLEARANCE_VIEWS.length)
  })
})
