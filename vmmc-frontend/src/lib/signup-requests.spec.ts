import { describe, expect, it } from 'vitest'
import { acceptedText, readRequests, requestFacts, waitingText } from './signup-requests'

const REQUEST = {
  id: 'r1',
  email: 'liza@example.test',
  fullName: 'Liza Santos',
  department: 'Pulmonary Medicine',
  jobTitle: null,
  birthDate: '1996-05-14',
  dateHired: '2026-11-02',
  mobileNumber: null,
  employmentType: 'COS' as const,
  createdAt: '2026-12-08T17:00:00.000Z',
  suggestedIds: { PERMANENT: 'VMMC-26-0005', COS: 'VMMC-COS-26-0001' },
  alreadyOnList: null,
}

describe('sign-up requests, for the administrator', () => {
  it('reads the list, and treats anything else as none (an older server)', () => {
    expect(readRequests([REQUEST])).toEqual([REQUEST])
    expect(readRequests({ message: 'Not found' })).toEqual([])
    expect(readRequests(undefined)).toEqual([])
  })

  it('counts people, not requests', () => {
    expect(waitingText(1)).toBe('1 person is waiting to be added.')
    expect(waitingText(3)).toBe('3 people are waiting to be added.')
  })

  it('lists what they sent, leaving out what they left empty, with dates in words', () => {
    expect(requestFacts(REQUEST)).toEqual([
      ['Department', 'Pulmonary Medicine'],
      ['Born', 'May 14, 1996'],
      ['Hired', 'November 2, 2026'],
      ['Asked on', 'December 9, 2026'], // the day in Manila: 17:00 UTC on the 8th is the 9th there
    ])
    expect(requestFacts({ ...REQUEST, jobTitle: 'Staff Nurse', mobileNumber: '09171234567' }).map(([label]) => label)).toEqual([
      'Department', 'Job title', 'Born', 'Hired', 'Mobile', 'Asked on',
    ])
  })

  it('says what accepting did', () => {
    expect(acceptedText('Liza Santos', 'VMMC-COS-26-0001')).toBe('Liza Santos is now on the staff list as VMMC-COS-26-0001. We emailed them how to finish.')
  })
})
