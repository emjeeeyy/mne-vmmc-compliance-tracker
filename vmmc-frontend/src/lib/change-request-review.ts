import { ApiConnectionError, ApiError } from './api'

/**
 * What a failed Approve or Reject says. Before, a failed decision said nothing at all: the click did nothing and the row just stayed.
 * The server's own sentence is used when it refused the request and said why ("This request has already been reviewed."); for anything
 * else, a server fault above all, it is the plain sentence passed in, so nobody reads "Internal Server Error" or a database message.
 */
export function reviewFailedMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiConnectionError) return 'Connection is slow — please try again.'
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
    const reason = (err.body as { message?: unknown } | undefined)?.message
    if (typeof reason === 'string' && reason.trim() !== '') return reason
  }
  return fallback
}
