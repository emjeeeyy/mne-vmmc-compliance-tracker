import { describe, expect, it } from 'vitest'
import { clearanceFormError, clearanceRequest, MAX_CLEARANCE_NOTE_LENGTH, type ClearanceForm } from './clearance'

const TODAY = '2026-06-20'
const valid: ClearanceForm = { physicianName: 'Dr. Elena Cruz', clearanceDate: '2026-06-19', note: 'Ref 2026-0412' }
const error = (over: Partial<ClearanceForm>) => clearanceFormError({ ...valid, ...over }, TODAY)

describe('clearanceFormError', () => {
  it('accepts a full form, and a blank note', () => {
    expect(clearanceFormError(valid, TODAY)).toBeNull()
    expect(error({ note: '' })).toBeNull()
    expect(error({ note: '   ' })).toBeNull()
  })

  describe('the physician name', () => {
    it.each(["Dr. Maria O'Brien-Santos", 'Dr. Dela Cruz, Jr.', 'Dr. Muñoz', '李醫生'])('accepts a real name: %s', (physicianName) => {
      expect(error({ physicianName })).toBeNull()
    })

    it('is required, and stray spaces do not count', () => {
      expect(error({ physicianName: '' })).toBe("Enter the physician's name.")
      expect(error({ physicianName: '     ' })).toBe("Enter the physician's name.")
    })

    it('allows exactly 100 characters (after trimming) and refuses 101', () => {
      expect(error({ physicianName: `  ${'a'.repeat(100)}  ` })).toBeNull()
      expect(error({ physicianName: 'a'.repeat(101) })).toBe("The physician's name can be at most 100 characters.")
    })

    it.each([
      ['a tag', '<b>Dr. Cruz</b>'],
      ['a lone >', 'Dr > Cruz'],
      ['a line break', 'Dr.\nCruz'],
      ['a NUL', 'Dr.\u0000Cruz'],
    ])('refuses %s', (_label, physicianName) => {
      expect(error({ physicianName })).toBe("The physician's name cannot contain < or > or line breaks.")
    })
  })

  describe('the clearance date', () => {
    it('is required', () => {
      expect(error({ clearanceDate: '' })).toBe('Enter the day the physician cleared the person.')
    })

    it.each(['19/06/2026', '2026-6-19', 'yesterday', '2026-06-19T08:00:00Z'])('must be a day written YYYY-MM-DD: %s', (clearanceDate) => {
      expect(error({ clearanceDate })).toBe('Enter a real calendar date for the clearance.')
    })

    it.each(['2026-02-30', '2026-13-01', '2026-00-10'])('must be a real calendar day: %s', (clearanceDate) => {
      expect(error({ clearanceDate })).toBe('Enter a real calendar date for the clearance.')
    })

    it('may be today but not tomorrow', () => {
      expect(error({ clearanceDate: TODAY })).toBeNull()
      expect(error({ clearanceDate: '2026-06-21' })).toBe('The clearance date cannot be in the future. Enter the day the physician cleared the person.')
    })

    it('accepts a leap day in a leap year only', () => {
      expect(clearanceFormError({ ...valid, clearanceDate: '2028-02-29' }, '2028-03-01')).toBeNull()
      expect(clearanceFormError({ ...valid, clearanceDate: '2027-02-29' }, '2028-03-01')).toBe('Enter a real calendar date for the clearance.')
    })
  })

  describe('the note', () => {
    it('may run to several lines', () => {
      expect(error({ note: 'Seen on ward round.\nRef 0412\tOK' })).toBeNull()
    })

    it('allows exactly 500 characters and refuses 501', () => {
      expect(error({ note: 'n'.repeat(MAX_CLEARANCE_NOTE_LENGTH) })).toBeNull()
      expect(error({ note: 'n'.repeat(MAX_CLEARANCE_NOTE_LENGTH + 1) })).toBe('The note can be at most 500 characters.')
    })

    it.each(['a\u0000b', 'a\u007fb', 'a\u0085b'])('refuses another control character', (note) => {
      expect(error({ note })).toBe('The note cannot contain control characters.')
    })
  })

  it('reports the physician before the date and the date before the note', () => {
    expect(error({ physicianName: '', clearanceDate: '', note: 'a\u0000b' })).toBe("Enter the physician's name.")
    expect(error({ clearanceDate: '', note: 'a\u0000b' })).toBe('Enter the day the physician cleared the person.')
  })
})

describe('clearanceRequest', () => {
  it('trims, and sends no note when it is blank', () => {
    expect(clearanceRequest({ physicianName: '  Dr. Cruz ', clearanceDate: '2026-06-19', note: '  ' })).toEqual({ physicianName: 'Dr. Cruz', clearanceDate: '2026-06-19' })
    expect(clearanceRequest({ physicianName: 'Dr. Cruz', clearanceDate: '2026-06-19', note: ' Ref 1 ' })).toEqual({ physicianName: 'Dr. Cruz', clearanceDate: '2026-06-19', note: 'Ref 1' })
  })
})
