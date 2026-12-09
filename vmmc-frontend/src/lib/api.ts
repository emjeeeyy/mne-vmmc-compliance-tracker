import { endSession, getToken } from './auth'
import { isSessionEnded } from './session-ended'

// .trim() matters here, not just tidiness — pasting into a host's env-var textarea (Vercel,
// Railway, etc.) commonly leaves a trailing newline in the value, which silently breaks every
// request URL built from this constant. See the matching CORS_ORIGIN fix in the backend's main.ts
// for where this exact failure mode actually took the whole API down.
const API_URL = process.env.NEXT_PUBLIC_API_URL?.trim() ?? 'http://localhost:8443/api'

const REQUEST_TIMEOUT_MS = 10_000
const MAX_RETRIES = 2
const RETRY_BACKOFF_MS = [500, 1500]
/** A write that is never repeated waits this long for its ONE answer instead of giving up at 10 seconds: a slow line can
 * take 12 seconds or more for the several database calls a sign-in (or an approval) makes. */
const SINGLE_ATTEMPT_TIMEOUT_MS = 30_000

export class ApiError extends Error {
  status: number
  body: unknown

  constructor(status: number, message: string, body?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

/** Thrown when a request never completed (timeout / network drop) after all retries. */
export class ApiConnectionError extends Error {
  constructor(message = 'Connection is slow or unavailable. Please try again.') {
    super(message)
    this.name = 'ApiConnectionError'
  }
}

type ApiRequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown
  /** Idempotency key for unsafe writes (POST/PATCH) so a client retry never duplicates a record. */
  idempotencyKey?: string
  /** Called with 'retrying' before each retry attempt, so the UI can show a "retrying…" state. */
  onRetry?: (attempt: number) => void
  timeoutMs?: number
  /** How many times to repeat a request that timed out or failed with a 5xx. Defaults to 2 for a read and for a write that
   * carries an idempotencyKey, and to 0 for every other write and for anything under /auth/. */
  maxRetries?: number
}

function isRetryableStatus(status: number) {
  return status === 408 || status === 429 || status >= 500
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { body, idempotencyKey, onRetry, timeoutMs: timeoutOption, maxRetries: retriesOption, headers, ...rest } = options

  // A request that CHANGES something is repeated by the client only when the server can recognise the repeat, which today
  // means a write that carries an idempotencyKey (the document upload). Every other write is sent once and waits for the one
  // answer: repeating "send this reminder", "approve this exam", "submit this change request" after a slow line is what
  // produces a second text message, a second pending request or a baffling "already reviewed" error for something that
  // actually worked (the 3 December 2026 review). A read is always safe to repeat, so it keeps its retries.
  //
  // Everything under /auth/ is stricter still, and stays single-attempt even if a key is ever added: "log in" creates and
  // emails a new code each time it reaches the server, and "check this code" uses the code up (and counts a wrong try). On a
  // slow line the browser used to give up at 10 seconds and send it again, twice: one click produced three code emails, only
  // the newest worked, one wrong code cost three of the five tries, and a correct code that the server had already accepted
  // came back as "Invalid or expired code" on the repeat (found on 4 December 2026).
  const isWrite = !['GET', 'HEAD'].includes((rest.method ?? 'GET').toUpperCase())
  const singleAttempt = isWrite && (path.startsWith('/auth/') || !idempotencyKey)
  const timeoutMs = timeoutOption ?? (singleAttempt ? SINGLE_ATTEMPT_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
  const maxRetries = retriesOption ?? (singleAttempt ? 0 : MAX_RETRIES)

  const finalHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(headers as Record<string, string> | undefined),
  }

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  if (body !== undefined && !isFormData) {
    finalHeaders['Content-Type'] = 'application/json'
  }

  const token = getToken()
  if (token) {
    finalHeaders.Authorization = `Bearer ${token}`
  }
  if (idempotencyKey) {
    finalHeaders['Idempotency-Key'] = idempotencyKey
  }

  let lastError: unknown

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      onRetry?.(attempt)
      await sleep(RETRY_BACKOFF_MS[attempt - 1] ?? RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1])
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const res = await fetch(`${API_URL}${path}`, {
        ...rest,
        credentials: 'include',
        headers: finalHeaders,
        body: isFormData ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      })
      clearTimeout(timeout)

      if (!res.ok) {
        let parsedBody: unknown
        try {
          parsedBody = await res.json()
        } catch {
          parsedBody = undefined
        }

        if (isRetryableStatus(res.status) && attempt < maxRetries) {
          lastError = new ApiError(res.status, res.statusText, parsedBody)
          continue
        }

        // The server no longer accepts this sign-in (it timed out, or the account was made inactive): leave for the sign-in
        // page now, with a notice, instead of showing every screen's own vague "could not load" for the rest of the visit.
        if (isSessionEnded(res.status, parsedBody)) endSession()

        const message =
          (parsedBody as { message?: string } | undefined)?.message ?? res.statusText ?? 'Request failed'
        throw new ApiError(res.status, message, parsedBody)
      }

      if (res.status === 204) return undefined as T
      // A 200 with no body is how the API answers "nothing there" (a handler that returns null, e.g. an
      // admin with no signature yet, or a person with no pre-employment record). Parsing it as JSON threw,
      // which the catch below treated as a dropped connection: retried twice, then reported as a network error.
      const text = await res.text()
      return (text ? JSON.parse(text) : null) as T
    } catch (err) {
      clearTimeout(timeout)

      if (err instanceof ApiError) throw err

      // Network drop or abort (timeout) — retry, since this is exactly the "weak signal" case.
      lastError = err
      if (attempt < maxRetries) continue
    }
  }

  if (lastError instanceof ApiError) throw lastError
  throw new ApiConnectionError()
}

export const api = {
  get: <T>(path: string, options?: ApiRequestOptions) => request<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    request<T>(path, { ...options, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    request<T>(path, { ...options, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    request<T>(path, { ...options, method: 'PATCH', body }),
  delete: <T>(path: string, options?: ApiRequestOptions) => request<T>(path, { ...options, method: 'DELETE' }),
}
