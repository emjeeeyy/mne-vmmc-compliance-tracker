import { describe, expect, it } from 'vitest'
import { shouldReloadDashboard, uploadCategoryFrom, uploadPath, upcomingDates } from './dashboard-extras'

describe('upcomingDates (the "Coming Up" lines on the status card)', () => {
  it('names the vaccine and the day', () => {
    expect(upcomingDates({ nextDose: { vaccine: 'Hepatitis B', date: '2027-01-20' }, exposureFollowUp: null })).toEqual([
      { key: 'dose', label: 'Next vaccine dose', text: 'Hepatitis B on January 20, 2027', late: false },
    ])
  })

  it('gives a post-exposure follow-up its date and nothing else', () => {
    expect(upcomingDates({ nextDose: null, exposureFollowUp: { date: '2027-01-12', overdue: false } })).toEqual([
      { key: 'followUp', label: 'Post-exposure follow-up', text: 'January 12, 2027', late: false },
    ])
  })

  it('says what to do once that date has passed, and puts it first', () => {
    const lines = upcomingDates({ nextDose: { vaccine: 'Influenza', date: '2027-03-01' }, exposureFollowUp: { date: '2026-12-01', overdue: true } })
    expect(lines.map((l) => l.key)).toEqual(['followUp', 'dose'])
    expect(lines[0]).toMatchObject({ text: 'Was due December 1, 2026. Please contact TB DOTS.', late: true })
  })

  it('is empty with nothing coming, or from an older server', () => {
    expect(upcomingDates({ nextDose: null, exposureFollowUp: null })).toEqual([])
    expect(upcomingDates(undefined)).toEqual([])
  })
})

describe('opening Upload from a screening row', () => {
  it('carries the row’s category, and Upload reads it back', () => {
    for (const key of ['APE', 'HEPB_TITER', 'IMMUNIZATION'] as const) {
      expect(uploadCategoryFrom(uploadPath(key).slice('/upload'.length))).toBe(key)
    }
  })

  it('ignores anything that is not one of the three categories', () => {
    expect(uploadCategoryFrom('')).toBeNull()
    expect(uploadCategoryFrom('?type=PEP')).toBeNull()
    expect(uploadCategoryFrom('?type=ape')).toBeNull()
  })
})

describe('shouldReloadDashboard (coming back to the tab)', () => {
  it('reloads only after a minute away, so quick tab switches do not fill the activity log', () => {
    expect(shouldReloadDashboard(1_000, 1_000 + 59_999)).toBe(false)
    expect(shouldReloadDashboard(1_000, 1_000 + 60_000)).toBe(true)
  })
})
