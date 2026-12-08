import { describe, expect, it } from 'vitest'
import { ringProgress } from './progress-ring'

describe('ringProgress (what a screen reader hears for the progress ring)', () => {
  it('says how many of the items are verified', () => {
    expect(ringProgress(2, 3)).toEqual({ role: 'progressbar', 'aria-label': 'My screening progress', 'aria-valuemin': 0, 'aria-valuemax': 3, 'aria-valuenow': 2, 'aria-valuetext': '2 of 3 verified' })
  })
  it('keeps zero as a real value, not a missing one', () => {
    expect(ringProgress(0, 3)['aria-valuenow']).toBe(0)
    expect(ringProgress(0, 3)['aria-valuetext']).toBe('0 of 3 verified')
  })
  it('never reports a value outside the bar', () => {
    expect(ringProgress(5, 3)['aria-valuenow']).toBe(3)
    expect(ringProgress(-1, 3)['aria-valuenow']).toBe(0)
  })
})
