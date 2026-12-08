import { describe, expect, it } from 'vitest'
import { EMPTY_REQUEST, nextStep, passwordProblem, requestBody, requestProblem, typeMismatchNotice } from './signup'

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

describe('after the code', () => {
  const proof = { signupToken: 't', employeeId: 'VMMC-25-0007', recordType: 'PERMANENT' as const, typeMatches: true }

  it('goes to the password for someone on the staff list, also with a server that says nothing else', () => {
    expect(nextStep(proof)).toBe('password')
  })

  it('goes to the request form for someone who is not, or to "waiting"', () => {
    expect(nextStep({ notOnList: true, requestToken: 'r', departments: [] })).toBe('request')
    expect(nextStep({ waiting: true })).toBe('waiting')
  })
})

describe('asking to be added', () => {
  const form = { ...EMPTY_REQUEST, fullName: 'Liza Santos', departmentId: 'd1', birthDate: '1996-05-14', dateHired: '2026-11-02' }

  it('says the first thing that is missing, in the order of the form', () => {
    expect(requestProblem(EMPTY_REQUEST)).toBe('Please type your full name.')
    expect(requestProblem({ ...form, fullName: '  ' })).toBe('Please type your full name.')
    expect(requestProblem({ ...form, departmentId: '' })).toBe('Please choose your department.')
    expect(requestProblem({ ...form, birthDate: '' })).toBe('Please give your birth date.')
    expect(requestProblem({ ...form, dateHired: '' })).toBe('Please give the date you were hired.')
    expect(requestProblem({ ...form, dateHired: '1990-01-01' })).toBe('The date you were hired is before your birth date.')
    expect(requestProblem(form)).toBe('')
  })

  it('leaves out the job title and mobile number when they are empty', () => {
    expect(requestBody('pass', form)).toEqual({
      requestToken: 'pass',
      fullName: 'Liza Santos',
      departmentId: 'd1',
      birthDate: '1996-05-14',
      dateHired: '2026-11-02',
    })
    expect(requestBody('pass', { ...form, jobTitle: ' Nurse ', mobileNumber: ' 09171234567 ' })).toMatchObject({
      jobTitle: 'Nurse',
      mobileNumber: '09171234567',
    })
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
