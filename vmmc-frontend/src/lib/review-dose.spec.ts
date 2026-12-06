import { describe, expect, it } from 'vitest'
import { doseError, dosePayload, initialDose, MAX_DOSE_NUMBER, type DoseForm } from './review-dose'

const TODAY = '2026-12-05'
const form = (over: Partial<DoseForm> = {}): DoseForm => ({ vaccine: 'Influenza', dose: '1', given: '2026-11-20', nextDue: '', quarter: '', ...over })

describe('initialDose', () => {
  it('starts with no vaccine, dose 1, and the day the staff member said the dose was given, to confirm or correct', () => {
    expect(initialDose({ examDate: '2026-11-20' })).toEqual({ vaccine: '', dose: '1', given: '2026-11-20', nextDue: '', quarter: '' })
  })
  it('keeps only the day of a full timestamp, and starts the date empty when the staff member gave none', () => {
    expect(initialDose({ examDate: '2026-11-20T00:00:00.000Z' }).given).toBe('2026-11-20')
    expect(initialDose({ examDate: null }).given).toBe('')
  })
})

describe('doseError: what must be filled in before the reviewer can approve', () => {
  it('a complete dose has no error, and the optional fields may stay empty', () => {
    expect(doseError(form(), TODAY)).toBeNull()
    expect(doseError(form({ nextDue: '2027-11-20', quarter: 'Q4' }), TODAY)).toBeNull()
  })

  it.each([
    ['no vaccine', { vaccine: '' }, /Record the vaccine/],
    ['a blank vaccine', { vaccine: '   ' }, /Record the vaccine/],
    ['no dose number', { dose: '' }, /dose number/],
    ['a blank dose number', { dose: '  ' }, /dose number/],
    ['dose number 0', { dose: '0' }, /dose number/],
    ['a fractional dose number', { dose: '1.5' }, /dose number/],
    ['a dose number that is not a number', { dose: 'two' }, /dose number/],
    [`dose number ${MAX_DOSE_NUMBER + 1}`, { dose: String(MAX_DOSE_NUMBER + 1) }, /dose number/],
    ['no date', { given: '' }, /date the dose was given/],
    ['a date that has not happened yet', { given: '2026-12-06' }, /cannot be in the future/],
    ['a next dose due before this one was given', { nextDue: '2026-11-19' }, /cannot be due before/],
  ])('refuses %s', (_name, over, message) => {
    expect(doseError(form(over), TODAY)).toMatch(message)
  })

  it('accepts a dose given today, and a next dose due on the very day it was given', () => {
    expect(doseError(form({ given: TODAY, nextDue: TODAY }), TODAY)).toBeNull()
  })

  it('accepts the highest dose number allowed', () => {
    expect(doseError(form({ dose: String(MAX_DOSE_NUMBER) }), TODAY)).toBeNull()
  })
})

describe('dosePayload: what the approve request carries for the dose', () => {
  it('trims the vaccine, sends the dose as a number, and leaves out what was not filled in', () => {
    expect(dosePayload(form({ vaccine: '  Hepatitis B ', dose: ' 2 ' }))).toEqual({ vaccineType: 'Hepatitis B', dose: 2, administeredDate: '2026-11-20' })
  })

  it('includes the next dose and the quarter when they were filled in', () => {
    expect(dosePayload(form({ nextDue: '2027-11-20', quarter: 'Q4' }))).toEqual({
      vaccineType: 'Influenza',
      dose: 1,
      administeredDate: '2026-11-20',
      nextDueDate: '2027-11-20',
      quarter: 'Q4',
    })
  })
})
