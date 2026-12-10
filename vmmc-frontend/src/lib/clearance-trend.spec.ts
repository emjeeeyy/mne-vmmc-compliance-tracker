import { describe, expect, it } from 'vitest'
import { clearanceTrend, NO_PREVIOUS_CYCLE } from './clearance-trend'

describe('clearanceTrend (the Clearance Rate card, phone and desktop)', () => {
  it('says nothing can be compared when there is no previous cycle', () => {
    expect(clearanceTrend(72, null)).toBeNull()
    expect(NO_PREVIOUS_CYCLE).toBe('No previous cycle on file')
  })

  it('compares this cycle with the previous one, not this month with last month', () => {
    const t = clearanceTrend(72, 66)
    expect(t).toEqual({ delta: 6, up: true, text: '+ 6%', label: 'vs Previous Cycle' })
  })

  it('goes down with a real minus sign and the size of the drop', () => {
    const t = clearanceTrend(60, 66)
    expect(t?.up).toBe(false)
    expect(t?.delta).toBe(-6)
    expect(t?.text).toBe('− 6%')
  })

  it('treats no change as not worse (an up arrow, "+ 0%")', () => {
    const t = clearanceTrend(66, 66)
    expect(t?.up).toBe(true)
    expect(t?.text).toBe('+ 0%')
  })

  it('works from a previous rate of 0', () => {
    expect(clearanceTrend(40, 0)?.text).toBe('+ 40%')
  })
})
