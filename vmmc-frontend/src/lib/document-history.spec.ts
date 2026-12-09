import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NOT_YET_REVIEWED, afterNewSubmission, categoryOf, isOpenRejection, resendPathFor, reviewedByLabel, submittedOn, type HistoryDoc } from './document-history'

describe('submittedOn', () => {
  // The tests run on a computer whose own clock is NOT Manila's (UTC here), so a version that used the computer's day instead of
  // Manila's would give a different answer. Without this the check passes on a Manila machine whichever day it used.
  const savedZone = process.env.TZ
  beforeAll(() => { process.env.TZ = 'UTC' })
  afterAll(() => { if (savedZone === undefined) delete process.env.TZ; else process.env.TZ = savedZone })

  it('reads like the rest of the app, not as a year-first code', () => {
    expect(submittedOn('2026-12-03T02:10:00Z')).toBe('Dec 3, 2026')
    expect(submittedOn('2026-12-03T02:10:00Z')).not.toMatch(/^\d{4}-/)
  })

  it('uses the hospital\'s day (Manila), whatever the computer\'s own clock says', () => {
    // 17:30 UTC on 2 December is 01:30 on 3 December in Manila.
    expect(submittedOn('2026-12-02T17:30:00Z')).toBe('Dec 3, 2026')
    // 15:59 UTC on 2 December is still 23:59 on 2 December there.
    expect(submittedOn('2026-12-02T15:59:00Z')).toBe('Dec 2, 2026')
  })

  it('has no zero padding on the day', () => {
    expect(submittedOn('2026-01-05T02:00:00Z')).toBe('Jan 5, 2026')
  })
})

describe('reviewedByLabel', () => {
  it('says nobody has looked at a pending upload yet, rather than naming a reviewer', () => {
    expect(reviewedByLabel({ reviewStatus: 'PENDING', reviewedBy: null })).toBe(NOT_YET_REVIEWED)
    expect(NOT_YET_REVIEWED).toBe('Not yet reviewed')
  })

  it('stays "not yet reviewed" for a pending upload even if a name is somehow present', () => {
    expect(reviewedByLabel({ reviewStatus: 'PENDING', reviewedBy: 'Test Admin' })).toBe(NOT_YET_REVIEWED)
  })

  it('names the reviewer of an approved or rejected upload', () => {
    expect(reviewedByLabel({ reviewStatus: 'APPROVED', reviewedBy: 'Test Admin' })).toBe('Test Admin')
    expect(reviewedByLabel({ reviewStatus: 'REJECTED', reviewedBy: 'Test Admin' })).toBe('Test Admin')
  })

  it('falls back to a generic reviewer when a finished review has no name', () => {
    expect(reviewedByLabel({ reviewStatus: 'APPROVED', reviewedBy: null })).toBe('TB DOTS Reviewer')
    expect(reviewedByLabel({ reviewStatus: 'REJECTED' })).toBe('TB DOTS Reviewer')
  })
})

const doc = (id: string, docType: string, reviewStatus: HistoryDoc['reviewStatus'], sendAgain?: boolean): HistoryDoc => ({
  id,
  docType,
  reviewStatus,
  ...(sendAgain === undefined ? {} : { sendAgain }),
})

describe('isOpenRejection', () => {
  it('is true for a rejection the server says is still owed', () => {
    expect(isOpenRejection(doc('a', 'APE', 'REJECTED', true))).toBe(true)
  })

  it('is false for an older rejection the server calls history', () => {
    expect(isOpenRejection(doc('a', 'APE', 'REJECTED', false))).toBe(false)
  })

  it('treats a rejection from an older server (no flag) as still owed, as it was before the flag existed', () => {
    expect(isOpenRejection(doc('a', 'APE', 'REJECTED'))).toBe(true)
  })

  it('is never true for an upload that was not rejected, whatever the flag says', () => {
    expect(isOpenRejection(doc('a', 'APE', 'PENDING', true))).toBe(false)
    expect(isOpenRejection(doc('a', 'APE', 'APPROVED', true))).toBe(false)
  })
})

describe('categoryOf', () => {
  it('knows the three categories the Submit form offers', () => {
    expect(categoryOf('APE')).toBe('APE')
    expect(categoryOf('HEPB_TITER')).toBe('HEPB_TITER')
    expect(categoryOf('IMMUNIZATION')).toBe('IMMUNIZATION')
  })

  it('is null for anything else, so a stray value never lands in the category box', () => {
    expect(categoryOf('SOMETHING_NEW')).toBeNull()
    expect(categoryOf('')).toBeNull()
    expect(categoryOf('ape')).toBeNull()
  })
})

describe('resendPathFor', () => {
  it('opens the Submit page with the same category chosen', () => {
    expect(resendPathFor('APE')).toBe('/upload?type=APE')
    expect(resendPathFor('HEPB_TITER')).toBe('/upload?type=HEPB_TITER')
    expect(resendPathFor('IMMUNIZATION')).toBe('/upload?type=IMMUNIZATION')
  })

  it('falls back to the plain Submit page for a category it does not know', () => {
    expect(resendPathFor('SOMETHING_NEW')).toBe('/upload')
  })
})

describe('afterNewSubmission', () => {
  it('puts the new upload first', () => {
    const next = afterNewSubmission([doc('old', 'APE', 'APPROVED', false)], doc('new', 'HEPB_TITER', 'PENDING'))
    expect(next.map((d) => d.id)).toEqual(['new', 'old'])
  })

  it('closes the open rejection in the same category: it was just sent again', () => {
    const next = afterNewSubmission([doc('rejected', 'HEPB_TITER', 'REJECTED', true)], doc('new', 'HEPB_TITER', 'PENDING'))
    expect(next.find((d) => d.id === 'rejected')?.sendAgain).toBe(false)
    expect(isOpenRejection(next.find((d) => d.id === 'rejected')!)).toBe(false)
  })

  it('leaves an open rejection in another category alone', () => {
    const next = afterNewSubmission([doc('rejected', 'IMMUNIZATION', 'REJECTED', true)], doc('new', 'HEPB_TITER', 'PENDING'))
    expect(isOpenRejection(next.find((d) => d.id === 'rejected')!)).toBe(true)
  })

  it('closes a rejection from an older server too (no flag) once something is sent again in its category', () => {
    const next = afterNewSubmission([doc('rejected', 'APE', 'REJECTED')], doc('new', 'APE', 'PENDING'))
    expect(isOpenRejection(next.find((d) => d.id === 'rejected')!)).toBe(false)
  })

  it('does not change the list it was given', () => {
    const before = [doc('rejected', 'APE', 'REJECTED', true)]
    afterNewSubmission(before, doc('new', 'APE', 'PENDING'))
    expect(before[0].sendAgain).toBe(true)
    expect(before).toHaveLength(1)
  })

  it('the new upload itself is waiting, so it is never offered for sending again', () => {
    const next = afterNewSubmission([], doc('new', 'APE', 'PENDING'))
    expect(isOpenRejection(next[0])).toBe(false)
  })
})
