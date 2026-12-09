import { describe, expect, it } from 'vitest'
import { clearedLine, EMPTY_NEEDS_ACTION, listNote, personDue, personTag, sectionTiles, seeAllLink, type SectionOverview, type SectionPerson } from './section-panel'

const person = (o: Partial<SectionPerson> = {}): SectionPerson => ({ employeeId: 'VMMC-26-0001', fullName: 'Ana Reyes', jobTitle: 'Nurse', status: 'OVERDUE', dueDate: '2026-11-01', ...o })
const section = (o: Partial<SectionOverview> = {}): SectionOverview => ({ total: 20, counts: { upToDate: 12, dueSoon: 5, overdue: 3 }, needsAction: [person()], ...o })

describe('sectionTiles - three counts, each one a way into the registry already filtered', () => {
  it('Cleared, Due Soon and Overdue, in that order, with the counts and the registry link for each', () => {
    expect(sectionTiles(section())).toEqual([
      { filter: 'UP_TO_DATE', label: 'Cleared', count: 12, href: '/compliance?status=UP_TO_DATE', tone: 'green' },
      { filter: 'DUE_SOON', label: 'Due Soon', count: 5, href: '/compliance?status=DUE_SOON', tone: 'amber' },
      { filter: 'OVERDUE', label: 'Overdue', count: 3, href: '/compliance?status=OVERDUE', tone: 'red' },
    ])
  })
})

describe('clearedLine - one plain sentence about the whole section', () => {
  it('says how many are cleared, of how many, and the percent', () => {
    expect(clearedLine(section())).toBe('12 of 20 staff cleared (60%)')
    expect(clearedLine(section({ total: 3, counts: { upToDate: 1, dueSoon: 1, overdue: 1 } }))).toBe('1 of 3 staff cleared (33%)')
  })

  it('rounds the percent to the nearest whole number, not down', () => {
    // 2 of 3 is 66.7: rounding gives 67, cutting the decimals off would say 66.
    expect(clearedLine(section({ total: 3, counts: { upToDate: 2, dueSoon: 1, overdue: 0 } }))).toBe('2 of 3 staff cleared (67%)')
  })

  it('does not divide by zero for an empty section', () => {
    expect(clearedLine(section({ total: 0, counts: { upToDate: 0, dueSoon: 0, overdue: 0 }, needsAction: [] }))).toBe('No staff are on file for your section yet.')
  })
})

describe('the overdue list', () => {
  it('tags a Critical case Critical and the rest Overdue', () => {
    expect(personTag(person({ status: 'CRITICAL' }))).toEqual({ label: 'Critical', tone: 'red' })
    expect(personTag(person({ status: 'OVERDUE' }))).toEqual({ label: 'Overdue', tone: 'red' })
  })

  it('says when the person was due, in words', () => {
    expect(personDue(person({ dueDate: '2026-11-01' }))).toBe('Was due November 1, 2026')
  })

  it('says how many of the overdue people are shown only when the list is cut short', () => {
    const ten = Array.from({ length: 10 }, (_, i) => person({ employeeId: `p${i}` }))
    expect(listNote(section({ counts: { upToDate: 0, dueSoon: 0, overdue: 14 }, needsAction: ten }))).toBe('Showing 10 of 14 overdue')
    expect(listNote(section({ counts: { upToDate: 0, dueSoon: 0, overdue: 10 }, needsAction: ten }))).toBeNull()
    expect(listNote(section({ counts: { upToDate: 20, dueSoon: 0, overdue: 0 }, needsAction: [] }))).toBeNull()
  })

  it('has a plain sentence for a section with nobody overdue', () => {
    expect(EMPTY_NEEDS_ACTION).toBe('No one in your section is overdue.')
  })
})

describe('seeAllLink - the way on to the registry', () => {
  it('goes to the Overdue view and says how many, when there are overdue people', () => {
    expect(seeAllLink(section())).toEqual({ label: 'See all 3 overdue in the registry', href: '/compliance?status=OVERDUE' })
  })

  it('opens the whole registry when nobody is overdue', () => {
    expect(seeAllLink(section({ counts: { upToDate: 20, dueSoon: 0, overdue: 0 }, needsAction: [] }))).toEqual({ label: 'Open the registry', href: '/compliance' })
  })
})
