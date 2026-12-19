import { todayInManila } from './format'

/** The latest compliance scan, as the server records it (`GET /monitoring/last-scan`). */
export interface LastScan {
  finishedAt: string
  trigger: 'nightly' | 'manual' | 'catch-up'
  completed: boolean
  recordsProcessed: number
  failed: number
  skipped: string[]
}

/** The server checks every day at this hour, Manila time, and stores that run as "nightly" (it used to be at midnight). */
const DAILY_SCAN_HOUR = 8

const STARTED = { nightly: 'daily', manual: 'started by an administrator', 'catch-up': 'run after a restart' } as const

/** `undefined` means the server could not say (an older server, or an unexpected answer); `null` means no scan yet. */
export function readLastScan(raw: unknown): LastScan | null | undefined {
  const body = raw as { lastScan?: Partial<LastScan> | null } | null | undefined
  if (!body || typeof body !== 'object' || !('lastScan' in body)) return undefined
  const scan = body.lastScan
  if (scan === null) return null
  if (!scan || typeof scan.finishedAt !== 'string') return undefined
  return {
    finishedAt: scan.finishedAt,
    trigger: scan.trigger ?? 'nightly',
    completed: scan.completed !== false,
    recordsProcessed: scan.recordsProcessed ?? 0,
    failed: scan.failed ?? 0,
    skipped: scan.skipped ?? [],
  }
}

/** True only when the server says the daily check is switched off (its SCAN_PAUSED setting); an older server says nothing. */
export const readScanPaused = (raw: unknown): boolean => (raw as { paused?: unknown } | null | undefined)?.paused === true

/** Shown instead of nothing when the server could not be asked: silence would read as "the reminders are on". */
export const SCAN_CHECK_FAILED_TEXT = 'Could not check whether the daily check is switched on, so this page cannot say whether automatic reminders are going out.'

export const SCAN_PAUSED_TEXT = 'The daily check is switched off on this server: no automatic reminders or alerts are going out.'

const manilaTime = (iso: string) =>
  new Date(iso)
    .toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    .replace(/ /g, ' ')

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The sentences for whatever a scan could not check; empty when it checked everything. */
const problems = (failed = 0, skipped: string[] = []) =>
  (failed > 0 ? ` ${counted(failed, 'item')} could not be checked and will be tried again.` : '') +
  (skipped.length > 0 ? ` Not checked: ${skipped.join(', ')}.` : '')

/** The line under "Run Compliance Scan". */
export function describeLastScan(scan: LastScan | null, now: Date = new Date(), paused = false): { text: string; tone: 'ok' | 'warning' } {
  if (paused) return { text: SCAN_PAUSED_TEXT + (scan ? ` Last scan: ${manilaTime(scan.finishedAt)}.` : ''), tone: 'warning' }
  if (!scan) return { text: 'No scan has been recorded yet.', tone: 'ok' }
  const when = manilaTime(scan.finishedAt)
  if (!scan.completed) return { text: `The last scan (${when}) did not finish. Run it again.`, tone: 'warning' }

  const missed = problems(scan.failed, scan.skipped)
  // Before the daily hour, the latest check there can be is yesterday's.
  const expected = todayInManila(new Date(now.getTime() - DAILY_SCAN_HOUR * 60 * 60 * 1000))
  const stale = todayInManila(new Date(scan.finishedAt)) < expected ? ' No scan has run today.' : ''
  return {
    text: `Last scan: ${when} (${STARTED[scan.trigger] ?? scan.trigger}). ${counted(scan.recordsProcessed, 'record')} checked.${missed}${stale}`,
    tone: missed || stale ? 'warning' : 'ok',
  }
}

/** What the button reports right after a scan. */
export function describeScanResult(result: { recordsProcessed: number; eventsEmitted: Record<string, number>; failed?: number; skipped?: string[] }): { text: string; ok: boolean } {
  const events = Object.values(result.eventsEmitted).reduce((a, b) => a + b, 0)
  const missed = problems(result.failed, result.skipped)
  return { text: `Scanned ${counted(result.recordsProcessed, 'record')} — ${counted(events, 'new event')}.${missed}`, ok: !missed }
}
