import { describe, expect, it } from 'vitest'
import { canShowLess, showLess } from './paged-list'

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 'r' + i }))

describe('canShowLess (a list that grows with "Load more")', () => {
  it('is false before the first page is known', () => {
    expect(canShowLess(30, null)).toBe(false)
  })

  it('is false while only the first page is showing', () => {
    expect(canShowLess(25, { count: 25, cursor: 'c1' })).toBe(false)
    expect(canShowLess(10, { count: 25, cursor: null })).toBe(false)
  })

  it('is true once more than the first page is loaded', () => {
    expect(canShowLess(26, { count: 25, cursor: 'c1' })).toBe(true)
    expect(canShowLess(75, { count: 25, cursor: 'c1' })).toBe(true)
  })
})

describe('showLess', () => {
  it('goes back to the first page and to the cursor that follows it, so "Load more" carries on from there', () => {
    const out = showLess(rows(75), { count: 25, cursor: 'after-25' })
    expect(out.items).toHaveLength(25)
    expect(out.items[0].id).toBe('r0')
    expect(out.items[24].id).toBe('r24')
    expect(out.cursor).toBe('after-25')
  })

  it('does not change the list it was given', () => {
    const all = rows(60)
    showLess(all, { count: 25, cursor: 'x' })
    expect(all).toHaveLength(60)
  })

  it('keeps everything when the list is no longer than the first page', () => {
    const out = showLess(rows(10), { count: 25, cursor: null })
    expect(out.items).toHaveLength(10)
    expect(out.cursor).toBeNull()
  })
})
