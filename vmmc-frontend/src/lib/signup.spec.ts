import { describe, expect, it } from 'vitest'
import { passwordProblem, typeMismatchNotice } from './signup'

describe('the password chosen at sign-up', () => {
  it('needs at least 8 characters, typed the same twice', () => {
    expect(passwordProblem('', '')).toBe('Please type your new password twice.')
    expect(passwordProblem('longenough', '')).toBe('Please type your new password twice.')
    expect(passwordProblem('short', 'short')).toBe('Your password needs at least 8 characters.')
    expect(passwordProblem('longenough', 'different1')).toBe('The two passwords do not match.')
    expect(passwordProblem('longenough', 'longenough')).toBe('')
  })

  it('accepts exactly 8', () => {
    expect(passwordProblem('12345678', '12345678')).toBe('')
  })
})

describe('when the staff type chosen is not the one on record', () => {
  it('says which one the record has and that the ID stays', () => {
    expect(typeMismatchNotice('COS', { typeMatches: false, recordType: 'PERMANENT', employeeId: 'VMMC-25-0007' })).toBe(
      'You chose COS Staff, but your record says Permanent Staff. Your Employee ID stays VMMC-25-0007. If your record is wrong, tell the administrator.',
    )
    expect(typeMismatchNotice('PERMANENT', { typeMatches: false, recordType: 'COS', employeeId: 'VMMC-COS-25-0007' })).toContain(
      'You chose Permanent Staff, but your record says COS Staff.',
    )
  })

  it('says nothing when they match', () => {
    expect(typeMismatchNotice('PERMANENT', { typeMatches: true, recordType: 'PERMANENT', employeeId: 'VMMC-25-0007' })).toBe('')
    expect(typeMismatchNotice('COS', { typeMatches: true, recordType: null, employeeId: null })).toBe('')
  })
})
