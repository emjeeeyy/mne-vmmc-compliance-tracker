import { describe, expect, it } from 'vitest'
import { FOLLOW_UP_LABEL, screeningRowLook } from './screening-row'

describe('screeningRowLook', () => {
  it('a verified row is done and says Verified', () => {
    expect(screeningRowLook({ status: 'VERIFIED', detail: null })).toEqual({ done: true, label: 'Verified' })
  })
  it('a verified row marked for follow-up is NOT drawn as done, and says what the backend sent', () => {
    expect(screeningRowLook({ status: 'VERIFIED', detail: 'Follow-up needed', followUp: true })).toEqual({ done: false, label: 'Follow-up needed' })
  })
  it('falls back to the standard words if a follow-up arrives with no (or blank) wording', () => {
    expect(screeningRowLook({ status: 'VERIFIED', detail: null, followUp: true }).label).toBe(FOLLOW_UP_LABEL)
    expect(screeningRowLook({ status: 'VERIFIED', detail: '   ', followUp: true }).label).toBe(FOLLOW_UP_LABEL)
    expect(FOLLOW_UP_LABEL).toBe('Follow-up needed')
  })
  it('a row from an older backend (no followUp field) is drawn exactly as before', () => {
    expect(screeningRowLook({ status: 'VERIFIED', detail: null })).toEqual({ done: true, label: 'Verified' })
    expect(screeningRowLook({ status: 'VERIFIED', detail: null, followUp: false })).toEqual({ done: true, label: 'Verified' })
  })
  it('rows that are not verified show their own wording and are never done, whatever followUp says', () => {
    expect(screeningRowLook({ status: 'DUE', detail: 'Pending review' })).toEqual({ done: false, label: 'Pending review' })
    expect(screeningRowLook({ status: 'MISSING', detail: 'Not yet submitted' })).toEqual({ done: false, label: 'Not yet submitted' })
    expect(screeningRowLook({ status: 'DUE', detail: 'Rejected, resubmit', followUp: true })).toEqual({ done: false, label: 'Rejected, resubmit' })
    expect(screeningRowLook({ status: 'DUE', detail: null })).toEqual({ done: false, label: null })
  })
})
