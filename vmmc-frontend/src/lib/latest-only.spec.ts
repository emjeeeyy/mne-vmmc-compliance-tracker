import { describe, expect, it } from 'vitest'
import { createLatestOnly } from './latest-only'

describe('createLatestOnly (only the newest read may be applied)', () => {
  it('a read is current until a newer one starts', () => {
    const reads = createLatestOnly()
    const first = reads.start()
    expect(reads.isLatest(first)).toBe(true)
    const second = reads.start()
    expect(reads.isLatest(first)).toBe(false)
    expect(reads.isLatest(second)).toBe(true)
  })

  it('an answer that arrives late, after a newer read began, is not the latest', () => {
    // The Profile page reads the profile on load. A second read (the dev server runs effects twice, a retry button starts
    // another) must win: the older answer, even if it lands last, must not overwrite what the person has typed since.
    const reads = createLatestOnly()
    const older = reads.start()
    const newer = reads.start()
    const applied: number[] = []
    for (const id of [newer, older]) if (reads.isLatest(id)) applied.push(id)
    expect(applied).toEqual([newer])
  })

  it('gives every read its own number', () => {
    const reads = createLatestOnly()
    expect(new Set([reads.start(), reads.start(), reads.start()]).size).toBe(3)
  })

  it('a number that was never handed out is not current', () => {
    const reads = createLatestOnly()
    expect(reads.isLatest(1)).toBe(false)
    reads.start()
    expect(reads.isLatest(0)).toBe(false)
  })

  it('two trackers do not affect each other', () => {
    const a = createLatestOnly()
    const b = createLatestOnly()
    const fromA = a.start()
    b.start()
    b.start()
    expect(a.isLatest(fromA)).toBe(true)
  })
})
