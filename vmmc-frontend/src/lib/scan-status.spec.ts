import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { describeLastScan, describeScanResult, readLastScan, readScanPaused, SCAN_CHECK_FAILED_TEXT, SCAN_PAUSED_TEXT, type LastScan } from './scan-status'

const scan = (over: Partial<LastScan> = {}): LastScan => ({ finishedAt: '2026-12-08T00:00:09Z', trigger: 'nightly', completed: true, recordsProcessed: 23, failed: 0, skipped: [], ...over })
const SAME_DAY = new Date('2026-12-08T10:00:00+08:00')

describe('describeLastScan', () => {
  it('says when it ran, in Manila time, how it was started and how many records it checked', () => {
    expect(describeLastScan(scan(), SAME_DAY)).toEqual({ text: 'Last scan: Dec 8, 2026, 8:00 AM (daily). 23 records checked.', tone: 'ok' })
  })

  it('names the other ways a scan is started', () => {
    expect(describeLastScan(scan({ trigger: 'manual', recordsProcessed: 1 }), SAME_DAY).text).toContain('(started by an administrator). 1 record checked.')
    expect(describeLastScan(scan({ trigger: 'catch-up' }), SAME_DAY).text).toContain('(run after a restart)')
  })

  it('warns about anything that could not be checked', () => {
    const line = describeLastScan(scan({ recordsProcessed: 22, failed: 1, skipped: ['exposure follow-ups'] }), SAME_DAY)
    expect(line.tone).toBe('warning')
    expect(line.text).toContain('22 records checked. 1 item could not be checked and will be tried again. Not checked: exposure follow-ups.')
  })

  it('warns when the last scan did not finish', () => {
    expect(describeLastScan(scan({ completed: false, recordsProcessed: 0 }), SAME_DAY)).toEqual({ text: 'The last scan (Dec 8, 2026, 8:00 AM) did not finish. Run it again.', tone: 'warning' })
  })

  it('warns when no scan has run today in Manila, once the 8 a.m. check is behind us', () => {
    const line = describeLastScan(scan(), new Date('2026-12-09T08:30:00+08:00'))
    expect(line.tone).toBe('warning')
    expect(line.text).toContain('No scan has run today.')
  })

  // The server checks at 8 a.m.: from midnight until then, yesterday's check is the latest there can be.
  it('does not warn in the night or early morning that today has no scan yet', () => {
    for (const time of ['00:30', '07:59']) {
      expect(describeLastScan(scan(), new Date(`2026-12-09T${time}:00+08:00`)).tone).toBe('ok')
    }
  })

  it('does warn before 8 a.m. when yesterday had no scan either', () => {
    expect(describeLastScan(scan(), new Date('2026-12-10T07:00:00+08:00')).text).toContain('No scan has run today.')
  })

  it('says so when nothing has ever been recorded', () => {
    expect(describeLastScan(null, SAME_DAY)).toEqual({ text: 'No scan has been recorded yet.', tone: 'ok' })
  })
})

describe('readLastScan', () => {
  it('reads the answer, and tells "never" apart from "this server cannot say"', () => {
    expect(readLastScan({ lastScan: scan() })).toEqual(scan())
    expect(readLastScan({ lastScan: null })).toBeNull()
    // The website and the server are deployed separately: an older server has no such answer, and the line is left out.
    for (const odd of [undefined, null, [], {}, { lastScan: {} }, 'x']) expect(readLastScan(odd)).toBeUndefined()
  })
})

describe('describeScanResult: what the button says after a scan', () => {
  it('counts the records and the new events', () => {
    expect(describeScanResult({ recordsProcessed: 23, eventsEmitted: { FIRST_REMINDER: 1 } })).toEqual({ text: 'Scanned 23 records — 1 new event.', ok: true })
  })

  it('does not call it a success when part of it failed', () => {
    expect(describeScanResult({ recordsProcessed: 22, eventsEmitted: {}, failed: 1, skipped: ['vaccine doses'] })).toEqual({
      text: 'Scanned 22 records — 0 new events. 1 item could not be checked and will be tried again. Not checked: vaccine doses.',
      ok: false,
    })
  })
})

// `toISOString()` gives the UTC day, which is still "yesterday" until 8 a.m. in Manila: today's date could not be entered.
describe('no screen works out "today" from the UTC clock', () => {
  const src = join(__dirname, '..')
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return files(path)
      return /\.tsx?$/.test(path) && !path.endsWith('.spec.ts') ? [path] : []
    })

  it('finds none', () => {
    const found = files(src).filter((file) => /new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/.test(readFileSync(file, 'utf8'))).map((file) => relative(src, file))
    expect(found).toEqual([])
  })
})

describe('the daily check switched off', () => {
  it('is read from the server, and only when it says so plainly', () => {
    expect(readScanPaused({ lastScan: null, paused: true })).toBe(true)
    for (const raw of [{ lastScan: null, paused: false }, { lastScan: null }, { paused: 'true' }, null, undefined]) {
      expect(readScanPaused(raw)).toBe(false)
    }
  })

  it('is said as a warning, with the last scan if there was one', () => {
    expect(describeLastScan(null, SAME_DAY, true)).toEqual({ text: SCAN_PAUSED_TEXT, tone: 'warning' })
    expect(describeLastScan(scan(), SAME_DAY, true)).toEqual({ text: `${SCAN_PAUSED_TEXT} Last scan: Dec 8, 2026, 8:00 AM.`, tone: 'warning' })
    expect(SCAN_PAUSED_TEXT).toContain('switched off')
  })
})

describe('SCAN_CHECK_FAILED_TEXT', () => {
  it('says the check could not be made and that the page cannot say whether the reminders are going out', () => {
    expect(SCAN_CHECK_FAILED_TEXT).toMatch(/could not check/i)
    expect(SCAN_CHECK_FAILED_TEXT).toMatch(/cannot say whether/i)
    expect(SCAN_CHECK_FAILED_TEXT).not.toBe(SCAN_PAUSED_TEXT)
  })
})
