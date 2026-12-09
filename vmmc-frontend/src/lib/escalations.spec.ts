import { describe, expect, it } from 'vitest'
import { ApiConnectionError, ApiError } from './api'
import { acknowledgeFailure, escalationsBody, ESCALATIONS_FAILED, openEscalations, type Escalation } from './escalations'

const esc = (id: string, status: Escalation['status']): Escalation => ({
  id,
  status,
  createdAt: '2026-12-01T02:00:00.000Z',
  event: { type: 'EXCEPTION', subtype: 'SLA_BREACH', severity: 3, message: 'Ana Reyes is overdue for the annual physical exam.' },
  employee: { id: `emp-${id}`, employeeId: 'VMMC-26-0001', fullName: 'Ana Reyes' },
})

describe('openEscalations - what still needs the unit head', () => {
  it('keeps the open ones and the acknowledged ones (an administrator still has to close those), and drops the resolved', () => {
    const list = [esc('a', 'OPEN'), esc('b', 'RESOLVED'), esc('c', 'ACKNOWLEDGED')]
    expect(openEscalations(list).map((e) => e.id)).toEqual(['a', 'c'])
  })

  it('keeps the order it was given', () => {
    const list = [esc('z', 'OPEN'), esc('m', 'ACKNOWLEDGED'), esc('a', 'OPEN')]
    expect(openEscalations(list).map((e) => e.id)).toEqual(['z', 'm', 'a'])
  })

  it('is empty for nothing, or for only resolved ones', () => {
    expect(openEscalations([])).toEqual([])
    expect(openEscalations([esc('a', 'RESOLVED')])).toEqual([])
  })
})

describe('escalationsBody - what the dashboard shows in the escalations slot', () => {
  it('a list when something is open', () => {
    expect(escalationsBody([esc('a', 'OPEN')], false)).toBe('list')
    expect(escalationsBody([esc('a', 'ACKNOWLEDGED')], false)).toBe('list')
  })

  it('nothing when nothing is open: not a card that says "none"', () => {
    expect(escalationsBody([], false)).toBe('none')
    expect(escalationsBody([esc('a', 'RESOLVED')], false)).toBe('none')
    expect(escalationsBody(null, false)).toBe('none')
  })

  it('says so when they could not be read: a failed read must never look like "no escalations"', () => {
    expect(escalationsBody([], true)).toBe('failed')
    expect(escalationsBody(null, true)).toBe('failed')
    expect(escalationsBody([esc('a', 'RESOLVED')], true)).toBe('failed')
  })

  it('keeps showing what it already has, even if a later read failed', () => {
    expect(escalationsBody([esc('a', 'OPEN')], true)).toBe('list')
  })
})

describe('ESCALATIONS_FAILED', () => {
  it('is a plain sentence that does not blame the unit head', () => {
    expect(ESCALATIONS_FAILED).toBe('Your escalations could not be checked just now.')
  })
})

describe('acknowledgeFailure - what to say when Acknowledge did not work', () => {
  it('a slow or missing connection says so and asks for another try', () => {
    expect(acknowledgeFailure(new ApiConnectionError())).toBe('Could not acknowledge. The connection is slow or unavailable. Please check your signal and try again.')
  })

  it("a refusal or a missing escalation shows the server's own plain sentence", () => {
    expect(acknowledgeFailure(new ApiError(404, 'Escalation not found.'))).toBe('Could not acknowledge. Escalation not found.')
    expect(acknowledgeFailure(new ApiError(403, 'Only the department head can acknowledge this.'))).toBe('Could not acknowledge. Only the department head can acknowledge this.')
  })

  it('a server fault never shows the raw status text', () => {
    const text = acknowledgeFailure(new ApiError(500, 'Internal Server Error'))
    expect(text).toBe('Could not acknowledge. Something went wrong on our side. Please try again in a moment.')
    expect(text).not.toMatch(/Internal Server Error|500/)
  })

  it('anything else gets the same neutral line', () => {
    expect(acknowledgeFailure(new Error('boom'))).toBe('Could not acknowledge. Something went wrong on our side. Please try again in a moment.')
    expect(acknowledgeFailure(undefined)).toBe('Could not acknowledge. Something went wrong on our side. Please try again in a moment.')
  })
})
