import { describe, expect, it } from 'vitest'
import { formatLeadDays, leadTimeTile } from './lead-time'

describe('formatLeadDays', () => {
  it('says how many days early, singular and plural', () => {
    expect(formatLeadDays(1)).toBe('1 day early')
    expect(formatLeadDays(2)).toBe('2 days early')
    expect(formatLeadDays(20)).toBe('20 days early')
  })
  it('says how many days late, singular and plural', () => {
    expect(formatLeadDays(-1)).toBe('1 day late')
    expect(formatLeadDays(-3)).toBe('3 days late')
  })
  it('reads 0 as the deadline day, never "0 days early"', () => {
    expect(formatLeadDays(0)).toBe('On the deadline day')
    expect(formatLeadDays(-0)).toBe('On the deadline day')
  })
  it('rounds a fraction to the nearest whole day, so a tiny one reads as the deadline day', () => {
    expect(formatLeadDays(1.6)).toBe('2 days early')
    expect(formatLeadDays(-1.6)).toBe('2 days late')
    expect(formatLeadDays(0.4)).toBe('On the deadline day')
    expect(formatLeadDays(-0.4)).toBe('On the deadline day')
  })
  it('shows a dash for a value that is not a number', () => {
    expect(formatLeadDays(Number.NaN)).toBe('—')
    expect(formatLeadDays(Number.POSITIVE_INFINITY)).toBe('—')
  })
})

describe('leadTimeTile', () => {
  it('says so when the figure is missing (an older backend) or could not be read, instead of showing a zero', () => {
    const missing = { value: '—', basis: 'Not available right now', late: null }
    expect(leadTimeTile(undefined)).toEqual(missing)
    expect(leadTimeTile(null)).toEqual(missing)
  })
  it('with nothing measured yet it shows a dash and says why, never "On the deadline day"', () => {
    expect(leadTimeTile({ averageDays: null, measured: 0, onTime: 0, late: 0 })).toEqual({
      value: '—',
      basis: 'No clearances to measure yet this year',
      late: null,
    })
  })
  it('shows the average and how many it is made of, with no attention line when nobody was late', () => {
    expect(leadTimeTile({ averageDays: 12, measured: 4, onTime: 4, late: 0 })).toEqual({
      value: '12 days early',
      basis: 'Average of 4 clearances this year',
      late: null,
    })
  })
  it('uses the singular for one clearance', () => {
    expect(leadTimeTile({ averageDays: 1, measured: 1, onTime: 1, late: 0 }).basis).toBe('Average of 1 clearance this year')
  })
  it('names how many were uploaded after the deadline, even when the average is still early', () => {
    expect(leadTimeTile({ averageDays: 6, measured: 3, onTime: 2, late: 1 })).toEqual({
      value: '6 days early',
      basis: 'Average of 3 clearances this year',
      late: '1 uploaded after the deadline',
    })
  })
  it('shows a late average as late', () => {
    expect(leadTimeTile({ averageDays: -2, measured: 2, onTime: 0, late: 2 }).value).toBe('2 days late')
  })
  it('a deadline-day average is worded as such', () => {
    expect(leadTimeTile({ averageDays: 0, measured: 2, onTime: 1, late: 1 }).value).toBe('On the deadline day')
  })
})
