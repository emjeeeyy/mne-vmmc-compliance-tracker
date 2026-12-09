/** The code the server puts on a 401 that means "this sign-in no longer works" (no token, an expired or unknown session, an account
 * made inactive). A 401 without it is about something the person typed (a wrong current password) and must NOT sign them out.
 * An older server never sends it, so on an older server this simply never fires. */
export const SESSION_ENDED_CODE = 'SESSION_ENDED'

/** What the sign-in page says to someone who was sent back to it because their session ended. */
export const SESSION_ENDED_NOTICE = 'Your session ended. Please sign in again to continue.'

export function isSessionEnded(status: number, body: unknown): boolean {
  return status === 401 && typeof body === 'object' && body !== null && (body as { code?: unknown }).code === SESSION_ENDED_CODE
}
