import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiConnectionError, ApiError } from './api'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const stubFetch = (response: Response) => {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('api client responses', () => {
  it('parses a JSON body', async () => {
    stubFetch(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await expect(api.get('/x')).resolves.toEqual({ ok: true })
  })

  // Real bug: a handler that returns null (no signature yet, no pre-employment record) sends a 200 with an
  // empty body. res.json() threw, the catch treated that as a dropped connection, and the request was
  // retried twice and then surfaced as "connection is slow" even though the server had answered correctly.
  it('treats an empty 200 body as "nothing there" (null) and does not retry it', async () => {
    const fetchMock = stubFetch(new Response('', { status: 200 }))
    await expect(api.get('/me/signature')).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a 4xx is surfaced with the server message and not retried', async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ message: 'Nope' }), { status: 409, statusText: 'Conflict' }))
    await expect(api.post('/x', {})).rejects.toMatchObject({ name: 'ApiError', status: 409, message: 'Nope' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('put sends a PUT with a JSON body', async () => {
    const fetchMock = stubFetch(new Response('{}', { status: 200 }))
    await api.put('/pre-employment/e1', { fitForDuty: true })
    const [, init] = fetchMock.mock.calls[0]
    expect(init.method).toBe('PUT')
    expect(init.body).toBe(JSON.stringify({ fitForDuty: true }))
    expect(init.headers['Content-Type']).toBe('application/json')
  })

  it('ApiError is exported for callers to branch on', () => {
    expect(new ApiError(500, 'x')).toBeInstanceOf(Error)
  })
})

// Real bug (4 Dec 2026, slow connection): the client gave up on a slow sign-in after 10 seconds and sent it again, twice.
// "Log in" creates and emails a code on every copy that reaches the server (one click, three emails, only the newest
// worked), and "check this code" uses the code up (a correct code that was already accepted came back as "Invalid or expired
// code" on the repeat, and one wrong code cost three of the five tries). Sign-in requests must be sent exactly once.
describe('api client and sign-in requests', () => {
  it('never repeats a sign-in request that fails with a 5xx, and shows the server message', async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ message: 'The service is temporarily unavailable.' }), { status: 503 }))

    await expect(api.post('/auth/login', { employeeId: 'X' })).rejects.toMatchObject({ name: 'ApiError', status: 503, message: 'The service is temporarily unavailable.' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('never repeats a code check that cannot connect: it fails after exactly one attempt', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(api.post('/auth/verify-login-otp', { otp: '123456' })).rejects.toBeInstanceOf(ApiConnectionError)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('applies to every POST under /auth/, so a new sign-in call cannot forget it', async () => {
    for (const path of ['/auth/forgot-password', '/auth/verify-otp', '/auth/signup', '/auth/first-login/change-password']) {
      const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
      vi.stubGlobal('fetch', fetchMock)
      await expect(api.post(path, {})).rejects.toBeInstanceOf(ApiConnectionError)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('waits 30 seconds for the one answer, not the usual 10', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout')
    stubFetch(new Response('{}', { status: 200 }))
    await api.post('/auth/login', {})
    expect(timers.mock.calls.map(([, ms]) => ms)).toContain(30_000)
    expect(timers.mock.calls.map(([, ms]) => ms)).not.toContain(10_000)

    timers.mockClear()
    stubFetch(new Response('{}', { status: 200 }))
    await api.get('/x')
    expect(timers.mock.calls.map(([, ms]) => ms)).toContain(10_000)
  })

  it('still retries a failed (5xx) read, which is safe to repeat', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = api.get('/x')
    await vi.advanceTimersByTimeAsync(600)

    await expect(result).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // Found in the 3 Dec 2026 review: every request was repeated up to twice on a timeout or 5xx, including writes. A slow line
  // could turn one tap on "Send reminder" or "Approve" into two, or show a baffling error for something that had worked.
  it('never repeats a write that has no idempotency key (POST, PUT, PATCH, DELETE), on a dropped connection', async () => {
    for (const call of [
      () => api.post('/change-requests', {}),
      () => api.put('/pre-employment/p1', {}),
      () => api.patch('/documents/d1/review', {}),
      () => api.delete('/me/signature'),
    ]) {
      const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
      vi.stubGlobal('fetch', fetchMock)
      await expect(call()).rejects.toBeInstanceOf(ApiConnectionError)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('never repeats a write that has no idempotency key after a 5xx either, and shows the server message', async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ message: 'Something went wrong.' }), { status: 500 }))

    await expect(api.patch('/documents/d1/review', {})).rejects.toMatchObject({ status: 500, message: 'Something went wrong.' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('gives a write that is never repeated 30 seconds for its one answer', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout')
    stubFetch(new Response('{}', { status: 200 }))
    await api.patch('/documents/d1/review', {})
    expect(timers.mock.calls.map(([, ms]) => ms)).toContain(30_000)
    expect(timers.mock.calls.map(([, ms]) => ms)).not.toContain(10_000)
  })

  it('still repeats a write that carries an idempotency key, because the server can recognise the repeat', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = api.post('/documents', {}, { idempotencyKey: 'key-1' })
    await vi.advanceTimersByTimeAsync(600)

    await expect(result).resolves.toEqual({})
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((fetchMock.mock.calls[1][1] as { headers: Record<string, string> }).headers['Idempotency-Key']).toBe('key-1')
  })

  it('a sign-in request stays single-attempt even if someone adds a key to it', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(api.post('/auth/login', {}, { idempotencyKey: 'key-1' })).rejects.toBeInstanceOf(ApiConnectionError)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
