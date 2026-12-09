import { ApiConnectionError, ApiError } from './api'

/**
 * The escalations a unit head sees on the dashboard (GET /escalations). An escalation is an Exception Event that needs the
 * Department Head's confirmed acknowledgment; the paper measures how long that takes (p.12), so the card sits at the top of the page.
 * Kept out of the screen so the words and the rules are tested, not trusted by eye.
 */
export interface Escalation {
  id: string
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'
  createdAt: string
  event: { type: string; subtype: string; severity: number; message: string }
  employee: { id: string; employeeId: string; fullName: string }
}

/** How long the dashboard waits for the escalations before it draws without them. A card that pops in later pushes the page down
 * under a reader's eyes, so the page normally waits for it; a slow answer must not hold the whole page, though. */
export const ESCALATIONS_WAIT_MS = 3000

/** Still the unit head's concern: open ones, and acknowledged ones (only an administrator can close those). */
export function openEscalations<T extends Pick<Escalation, 'status'>>(escalations: T[]): T[] {
  return escalations.filter((e) => e.status !== 'RESOLVED')
}

export const ESCALATIONS_FAILED = 'Your escalations could not be checked just now.'

/** What the escalations slot shows. `escalations` is null until the first answer. A failed read must never look like "none":
 * nothing is shown for an empty list, but a read that failed says so (and offers another try). */
export function escalationsBody(escalations: Pick<Escalation, 'status'>[] | null, failed: boolean): 'list' | 'failed' | 'none' {
  if (escalations && openEscalations(escalations).length > 0) return 'list'
  return failed ? 'failed' : 'none'
}

/** What to say when Acknowledge did not work. The server's own sentence is shown only for a refusal or a missing escalation,
 * where it is a plain statement; anything else gets a neutral line, never a raw status text. */
export function acknowledgeFailure(err: unknown): string {
  if (err instanceof ApiConnectionError) return 'Could not acknowledge. The connection is slow or unavailable. Please check your signal and try again.'
  if (err instanceof ApiError && (err.status === 403 || err.status === 404) && err.message) return `Could not acknowledge. ${err.message}`
  return 'Could not acknowledge. Something went wrong on our side. Please try again in a moment.'
}
