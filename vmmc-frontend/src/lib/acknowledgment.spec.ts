import { describe, expect, it } from 'vitest'
import { acknowledgmentTile, formatAckDuration } from './acknowledgment'

describe('formatAckDuration', () => {
  it('shows minutes under an hour, and "< 1 min" for less than a minute', () => {
    expect(formatAckDuration(0)).toBe('< 1 min')
    expect(formatAckDuration(1)).toBe('1 min')
    expect(formatAckDuration(45)).toBe('45 min')
    expect(formatAckDuration(59)).toBe('59 min')
  })
  it('shows hours and the minutes left over from one hour up, leaving out a zero part', () => {
    expect(formatAckDuration(60)).toBe('1 h')
    expect(formatAckDuration(61)).toBe('1 h 1 min')
    expect(formatAckDuration(125)).toBe('2 h 5 min')
    expect(formatAckDuration(23 * 60 + 59)).toBe('23 h 59 min')
  })
  it('shows days and the hours left over from one day up, singular and plural, leaving out a zero part', () => {
    expect(formatAckDuration(1440)).toBe('1 day')
    expect(formatAckDuration(1440 + 59)).toBe('1 day') // the leftover minutes are dropped, not rounded up into an hour
    expect(formatAckDuration(1440 + 60)).toBe('1 day 1 h')
    expect(formatAckDuration(2 * 1440)).toBe('2 days')
    expect(formatAckDuration(3 * 1440 + 4 * 60)).toBe('3 days 4 h')
  })
  it('rounds a fraction to the nearest whole minute', () => {
    expect(formatAckDuration(44.6)).toBe('45 min')
    expect(formatAckDuration(0.4)).toBe('< 1 min')
  })
  it('shows a dash for a value that is not a number, and 0 for a negative one', () => {
    expect(formatAckDuration(Number.NaN)).toBe('—')
    expect(formatAckDuration(Number.POSITIVE_INFINITY)).toBe('—')
    expect(formatAckDuration(-30)).toBe('< 1 min')
  })
})

describe('acknowledgmentTile', () => {
  it('says so when the figure is missing (an older backend) or could not be read, instead of showing a zero', () => {
    const missing = { value: '—', basis: 'Not available right now', waiting: null }
    expect(acknowledgmentTile(undefined)).toEqual(missing)
    expect(acknowledgmentTile(null)).toEqual(missing)
  })
  it('shows the average, what it is based on, and nothing waiting', () => {
    expect(acknowledgmentTile({ averageMinutes: 125, acknowledged: 4, waiting: 0 })).toEqual({
      value: '2 h 5 min',
      basis: 'Average of 4 acknowledged escalations this year',
      waiting: null,
    })
  })
  it('uses the singular for one escalation', () => {
    expect(acknowledgmentTile({ averageMinutes: 10, acknowledged: 1, waiting: 0 }).basis).toBe('Average of 1 acknowledged escalation this year')
  })
  it('keeps an average of 0 minutes as a figure, not as "no data"', () => {
    expect(acknowledgmentTile({ averageMinutes: 0, acknowledged: 2, waiting: 0 }).value).toBe('< 1 min')
  })
  it('shows how many are still waiting beside the average, so a quick average cannot hide unanswered ones', () => {
    expect(acknowledgmentTile({ averageMinutes: 30, acknowledged: 3, waiting: 2 }).waiting).toBe('2 waiting for acknowledgment')
  })
  it('with nothing acknowledged yet there is no average; it says so and still shows what is waiting', () => {
    expect(acknowledgmentTile({ averageMinutes: null, acknowledged: 0, waiting: 0 })).toEqual({
      value: '—',
      basis: 'No escalations acknowledged yet this year',
      waiting: null,
    })
    expect(acknowledgmentTile({ averageMinutes: null, acknowledged: 0, waiting: 3 }).waiting).toBe('3 waiting for acknowledgment')
  })
})
