/** How quickly escalation alerts are acknowledged: the admin dashboard's "Avg. Time to Acknowledge" figure (paper p.12,
 * "the elapsed time between an Exception Event's detection and the Department Head's confirmed acknowledgment").
 * The backend works the numbers out (dashboard/dashboard.service.ts, `summariseAcknowledgments`); these are the pure
 * helpers for showing them. Keep the field names equal to the backend's `AcknowledgmentStats`. */

export interface AcknowledgmentStats {
  /** Average whole minutes from an escalation opening to its acknowledgment; null when none has been acknowledged yet. */
  averageMinutes: number | null
  /** Escalations raised this year that someone has acknowledged. */
  acknowledged: number
  /** Escalations of any year that nobody has acknowledged yet. */
  waiting: number
}

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR

/** "< 1 min", "45 min", "2 h", "2 h 5 min", "1 day", "3 days 4 h". Whole minutes in; anything that is not a usable number
 * shows a dash instead of "NaN min", and a negative number (a clock that ran backwards) reads as "< 1 min". */
export function formatAckDuration(minutes: number): string {
  if (!Number.isFinite(minutes)) return '—'
  const total = Math.round(minutes)
  if (total < 1) return '< 1 min'
  if (total < MINUTES_PER_HOUR) return `${total} min`
  if (total < MINUTES_PER_DAY) {
    const hours = Math.floor(total / MINUTES_PER_HOUR)
    const rest = total % MINUTES_PER_HOUR
    return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`
  }
  const days = Math.floor(total / MINUTES_PER_DAY)
  const hours = Math.floor((total % MINUTES_PER_DAY) / MINUTES_PER_HOUR)
  const dayText = `${days} day${days === 1 ? '' : 's'}`
  return hours > 0 ? `${dayText} ${hours} h` : dayText
}

export interface AcknowledgmentTile {
  /** The big figure. */
  value: string
  /** What the figure is based on, in one line. */
  basis: string
  /** Shown in an attention colour under the figure; null when nothing is waiting. */
  waiting: string | null
}

/** What the card says. The average counts only escalations that WERE acknowledged, so it can look healthy while some sit
 * unanswered; the "waiting" line is there so it cannot. `undefined`/`null` is an older backend that does not send the
 * figure yet, or one that could not read it: the card says so instead of showing a made-up zero. */
export function acknowledgmentTile(stats: AcknowledgmentStats | null | undefined): AcknowledgmentTile {
  if (!stats) return { value: '—', basis: 'Not available right now', waiting: null }
  const waiting = stats.waiting > 0 ? `${stats.waiting} waiting for acknowledgment` : null
  if (stats.averageMinutes === null) {
    return { value: '—', basis: 'No escalations acknowledged yet this year', waiting }
  }
  const plural = stats.acknowledged === 1 ? '' : 's'
  return {
    value: formatAckDuration(stats.averageMinutes),
    basis: `Average of ${stats.acknowledged} acknowledged escalation${plural} this year`,
    waiting,
  }
}
