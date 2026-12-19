import { describe, expect, it } from 'vitest'
import { performanceTiles } from './performance-tiles'

describe('performanceTiles', () => {
  it('shows the three totals with their colours when they are known', () => {
    expect(performanceTiles({ reviews: 12, approvals: 9, approvalRate: 75 })).toEqual([
      { label: 'Reviews', value: '12', color: '#1f3151' },
      { label: 'Approvals', value: '9', color: '#047857' },
      { label: 'Approval Rate', value: '75%', color: '#047857' },
    ])
  })

  it('shows real zeros as zeros: nothing reviewed yet is an answer, not a failure', () => {
    const tiles = performanceTiles({ reviews: 0, approvals: 0, approvalRate: 0 })
    expect(tiles.map((t) => t.value)).toEqual(['0', '0', '0%'])
  })

  it('shows a dash, never a zero, when the totals could not be read', () => {
    const tiles = performanceTiles(null)
    expect(tiles.map((t) => t.label)).toEqual(['Reviews', 'Approvals', 'Approval Rate'])
    expect(tiles.map((t) => t.value)).toEqual(['—', '—', '—'])
  })

  it('shows a dash while the totals have not arrived yet', () => {
    expect(performanceTiles(undefined).map((t) => t.value)).toEqual(['—', '—', '—'])
  })

  it('does not print "NaN" or "undefined" for a damaged answer', () => {
    const tiles = performanceTiles({ reviews: Number.NaN, approvals: undefined as unknown as number, approvalRate: Number.NaN })
    for (const t of tiles) expect(t.value).not.toMatch(/NaN|undefined/)
    expect(tiles.map((t) => t.value)).toEqual(['—', '—', '—'])
  })
})
