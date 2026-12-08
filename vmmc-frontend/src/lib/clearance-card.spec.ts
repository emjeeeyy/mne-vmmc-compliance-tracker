import { describe, expect, it } from 'vitest'
import { clearanceCard, pendingRequirements, somethingToSend, type ClearanceStatus } from './clearance-card'

const base: ClearanceStatus = {
  state: 'DUE_SOON',
  cycleYear: 2026,
  dueDate: '2026-11-30',
  windowOpenDate: '2026-11-01',
  nextDueDate: null,
  daysLeft: 15,
  submission: 'NONE',
  sentOn: null,
  reason: null,
}
const card = (over: Partial<ClearanceStatus> = {}) => clearanceCard({ ...base, ...over }, null)

describe('clearanceCard', () => {
  it('due soon: yellow, the deadline, the days left and what to send', () => {
    expect(card()).toEqual({
      chip: 'Due soon',
      tone: 'yellow',
      cycleYear: 2026,
      dateLabel: 'Annual Physical Exam Deadline',
      date: '2026-11-30',
      message: '15 days left. Send your chest X-ray result.',
      reason: null,
    })
    expect(card({ daysLeft: 1 }).message).toBe('1 day left. Send your chest X-ray result.')
    expect(card({ daysLeft: 0 }).message).toBe('Due today. Send your chest X-ray result.')
  })

  it('cleared: green, and the big date is the NEXT screening, not the one just met', () => {
    expect(card({ state: 'CLEARED', nextDueDate: '2027-11-30', daysLeft: -8 })).toMatchObject({
      chip: 'Cleared',
      tone: 'green',
      dateLabel: 'Next Screening Due',
      date: '2027-11-30',
      message: 'Cleared for this cycle (Birth-Month November Schedule).',
    })
  })

  it('overdue with nothing sent: red, how late, and what to do', () => {
    expect(card({ state: 'OVERDUE', daysLeft: -8 })).toMatchObject({
      chip: 'Overdue',
      tone: 'red',
      message: 'Overdue by 8 days. Send your chest X-ray result.',
    })
    expect(card({ state: 'OVERDUE', daysLeft: -1 }).message).toBe('Overdue by 1 day. Send your chest X-ray result.')
  })

  it('overdue while the upload waits: says when it was sent and does not ask for it again', () => {
    const message = card({ state: 'OVERDUE', daysLeft: -8, submission: 'PENDING', sentOn: '2026-11-28' }).message
    expect(message).toBe('Overdue by 8 days. You sent your result on November 28, 2026. It is waiting for review.')
  })

  it('overdue after a rejection: send it again, with the reason', () => {
    expect(card({ state: 'OVERDUE', daysLeft: -8, submission: 'REJECTED', reason: 'Blurred.' })).toMatchObject({
      message: 'Overdue by 8 days. Your result was sent back. Please send it again.',
      reason: 'Blurred.',
    })
  })

  it('never says "overdue by" a number that is not late', () => {
    expect(card({ state: 'OVERDUE', daysLeft: 0 }).message).toBe('Overdue. Send your chest X-ray result.')
    expect(card({ state: 'OVERDUE', daysLeft: null }).message).toBe('Overdue. Send your chest X-ray result.')
  })

  it('waiting for review: yellow, nothing to do', () => {
    expect(card({ state: 'WAITING_REVIEW', submission: 'PENDING', sentOn: '2026-11-10' })).toMatchObject({
      chip: 'Waiting for review',
      tone: 'yellow',
      message: 'You sent your result on November 10, 2026. Nothing to do until it is reviewed.',
    })
  })

  it('sent back: yellow, with the reason', () => {
    expect(card({ state: 'SENT_BACK', submission: 'REJECTED', reason: 'Blurred.' })).toMatchObject({
      chip: 'Sent back',
      tone: 'yellow',
      message: 'Your result was sent back. Please send it again.',
      reason: 'Blurred.',
    })
  })

  it('not due yet: grey, never green', () => {
    expect(card({ state: 'NOT_DUE', daysLeft: 200 })).toMatchObject({
      chip: 'Not due yet',
      tone: 'grey',
      message: 'Nothing is due yet. Reminders start on November 1, 2026.',
    })
  })

  it('under clinical review: red, never names the result', () => {
    const shown = card({ state: 'CLINICAL_REVIEW' })
    expect(shown).toMatchObject({ chip: 'Under clinical review', tone: 'red', message: 'Your result is under clinical review. Please contact TB DOTS.' })
    expect(JSON.stringify(shown)).not.toMatch(/positive|infiltrate|detected|critical/i)
  })

  it('no schedule yet: grey, no date, and who to ask', () => {
    expect(card({ state: 'NO_SCHEDULE', dueDate: null, windowOpenDate: null, daysLeft: null })).toMatchObject({
      chip: 'No schedule yet',
      tone: 'grey',
      date: null,
      message: 'Your screening schedule is not set up yet. Please speak with an administrator.',
    })
  })

  it('an older server sends no status: the deadline only, and no claim either way', () => {
    expect(clearanceCard(undefined, '2026-11-30')).toEqual({
      chip: null,
      tone: 'grey',
      cycleYear: 2026,
      dateLabel: 'Annual Physical Exam Deadline',
      date: '2026-11-30',
      message: '',
      reason: null,
    })
  })
})

describe('pendingRequirements', () => {
  const item = (over: Record<string, unknown>) => ({ key: 'APE', label: 'APE Chest X-Ray', status: 'VERIFIED' as const, detail: null, ...over })

  it('is empty only when everything is done', () => {
    expect(pendingRequirements([item({}), item({ key: 'IMMUNIZATION', label: 'Immunization' })])).toEqual([])
  })

  it('lists what is owed with its own words', () => {
    expect(pendingRequirements([item({ status: 'DUE', detail: 'Pending review' }), item({ key: 'IMMUNIZATION', label: 'Immunization', status: 'MISSING', detail: 'None on file' })])).toEqual([
      { key: 'APE', label: 'APE Chest X-Ray', note: 'Pending review' },
      { key: 'IMMUNIZATION', label: 'Immunization', note: 'None on file' },
    ])
  })

  it('keeps a verified item that needs a follow-up, and says who to talk to', () => {
    expect(pendingRequirements([item({ key: 'HEPB_TITER', label: 'Hep B Titers', detail: 'Follow-up needed', followUp: true })])).toEqual([
      { key: 'HEPB_TITER', label: 'Hep B Titers', note: 'Follow-up needed. Speak with an administrator or your physician.' },
    ])
  })
})

describe('somethingToSend (whether "Submit Missing Document" is offered)', () => {
  it('yes when any row can take a document', () => {
    expect(somethingToSend([{ canSubmit: false }, { canSubmit: true }, { canSubmit: false }])).toBe(true)
  })

  it('no when every row is verified, waiting or in the clinicians’ hands', () => {
    expect(somethingToSend([{ canSubmit: false }, { canSubmit: false }, { canSubmit: false }])).toBe(false)
  })

  it('an older server does not say, so the button stays as it was', () => {
    expect(somethingToSend([{}, {}, {}])).toBe(true)
  })
})
