import { formatFullDate } from './format'

/** The person's own dates still ahead, as the server sends them (`vmmc-backend/src/dashboard/upcoming.ts`). */
export interface Upcoming {
  nextDose: { vaccine: string; date: string } | null
  exposureFollowUp: { date: string; overdue: boolean } | null
}

export interface UpcomingLine {
  key: 'dose' | 'followUp'
  label: string
  text: string
  late: boolean
}

/** The "Coming Up" lines of the status card. An exposure is never described: only that there is a follow-up, and when. */
export function upcomingDates(upcoming: Upcoming | undefined): UpcomingLine[] {
  const lines: UpcomingLine[] = []
  const followUp = upcoming?.exposureFollowUp
  const dose = upcoming?.nextDose
  if (followUp) {
    const day = formatFullDate(followUp.date)
    lines.push({ key: 'followUp', label: 'Post-exposure follow-up', text: followUp.overdue ? `Was due ${day}. Please contact TB DOTS.` : day, late: followUp.overdue })
  }
  if (dose) lines.push({ key: 'dose', label: 'Next vaccine dose', text: `${dose.vaccine} on ${formatFullDate(dose.date)}`, late: false })
  return lines
}

export const UPLOAD_CATEGORIES = ['APE', 'HEPB_TITER', 'IMMUNIZATION'] as const
export type UploadCategory = (typeof UPLOAD_CATEGORIES)[number]

/** The upload page with a category already chosen. */
export const uploadPath = (category: UploadCategory) => `/upload?type=${category}`

export function uploadCategoryFrom(search: string): UploadCategory | null {
  const asked = new URLSearchParams(search).get('type')
  return UPLOAD_CATEGORIES.find((category) => category === asked) ?? null
}

/** Coming back to the tab reloads the dashboard only after this long: every load is a line in the activity log. */
const DASHBOARD_RELOAD_AFTER_MS = 60_000
export const shouldReloadDashboard = (loadedAt: number, now: number) => now - loadedAt >= DASHBOARD_RELOAD_AFTER_MS
