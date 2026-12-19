/** How early or late this year's clearances were: the admin dashboard's "Avg. Lead Time" card (paper p.12, "the lead time
 * between the birth-month due date and the actual clearance submission"). The backend works the numbers out from the day
 * each cleared exam file was uploaded (dashboard/dashboard.service.ts, `summariseLeadTimes`); these are the pure helpers
 * for showing them. Keep the field names equal to the backend's `LeadTimeStats`. */

export interface LeadTimeStats {
  /** Average whole days from the upload to the deadline: positive is early, 0 is the deadline day, negative is late. Null when none could be measured. */
  averageDays: number | null
  /** Cleared exams this year that the average is made of. */
  measured: number
  /** Of those, uploaded on or before the deadline day. */
  onTime: number
  /** Of those, uploaded after the deadline day. */
  late: number
}

/** "12 days early", "1 day early", "On the deadline day", "1 day late", "3 days late". Anything that is not a usable number
 * shows a dash instead of "NaN days early". */
export function formatLeadDays(days: number): string {
  if (!Number.isFinite(days)) return '—'
  const whole = Math.round(days)
  if (whole === 0) return 'On the deadline day'
  const count = Math.abs(whole)
  return `${count} day${count === 1 ? '' : 's'} ${whole > 0 ? 'early' : 'late'}`
}

export interface LeadTimeTile {
  /** The big figure. */
  value: string
  /** What the figure is based on, in one line. */
  basis: string
  /** Shown in an attention colour under the figure; null when nothing was late. */
  late: string | null
}

/** What the card says. The average can look comfortable while some people cleared after the deadline, so the number who did
 * is shown beside it. `undefined`/`null` is an older backend that does not send the figure yet, or one that could not read
 * it: the card says so instead of showing a made-up zero. */
export function leadTimeTile(stats: LeadTimeStats | null | undefined): LeadTimeTile {
  if (!stats) return { value: '—', basis: 'Not available right now', late: null }
  const late = stats.late > 0 ? `${stats.late} uploaded after the deadline` : null
  if (stats.averageDays === null) return { value: '—', basis: 'No clearances to measure yet this year', late }
  const plural = stats.measured === 1 ? '' : 's'
  return {
    value: formatLeadDays(stats.averageDays),
    basis: `Average of ${stats.measured} clearance${plural} this year`,
    late,
  }
}
