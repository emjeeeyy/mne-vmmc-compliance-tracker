import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endSession, isAuthenticated, login, logout, takeSessionEndedNotice, type AuthSession } from './auth'
import { api } from './api'
import { isSessionEnded, SESSION_ENDED_CODE } from './session-ended'
import { pageAfterLogin } from './return-to'

describe('isSessionEnded', () => {
  it('is true for a 401 that carries the session-ended code', () => {
    expect(isSessionEnded(401, { statusCode: 401, message: 'Invalid or expired session.', code: SESSION_ENDED_CODE })).toBe(true)
  })

  it('is false for a 401 about something the person typed (no code), so a wrong password never signs them out', () => {
    expect(isSessionEnded(401, { statusCode: 401, message: 'Current password is incorrect.' })).toBe(false)
  })

  it('is false for any other status, even with the code', () => {
    for (const status of [400, 403, 404, 500]) expect(isSessionEnded(status, { code: SESSION_ENDED_CODE })).toBe(false)
  })

  it('is false for a body that is missing, not an object, or carries a different code', () => {
    expect(isSessionEnded(401, undefined)).toBe(false)
    expect(isSessionEnded(401, null)).toBe(false)
    expect(isSessionEnded(401, 'SESSION_ENDED')).toBe(false)
    expect(isSessionEnded(401, { code: 'SOMETHING_ELSE' })).toBe(false)
  })
})

/** A tab: sessionStorage, a location, and the fetch that reaches the server. */
function openTab(pathname: string) {
  const stored = new Map<string, string>()
  const replace = vi.fn()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  })
  vi.stubGlobal('window', { location: { pathname, hostname: 'localhost', replace }, dispatchEvent: vi.fn() })
  return { stored, replace }
}

const session = (expiresInSeconds = 3600): AuthSession => ({
  accessToken: 'tok',
  expiresAt: Math.floor(Date.now() / 1000) + expiresInSeconds,
  user: { id: 'u1', employeeId: 'VMMC-25-0024', fullName: 'Pio', jobTitle: null, email: 'p@example.test', role: 'STAFF', departmentId: 'd1' },
})

const answerWith = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })))

afterEach(() => vi.unstubAllGlobals())

describe('a session that ended while the person was using the site', () => {
  let tab: ReturnType<typeof openTab>
  beforeEach(() => {
    tab = openTab('/upload')
    login(session())
  })

  it('signs them out and sends them to the sign-in page when the server says the session ended', async () => {
    answerWith(401, { statusCode: 401, message: 'Invalid or expired session.', code: SESSION_ENDED_CODE })

    await expect(api.get('/me/profile')).rejects.toMatchObject({ status: 401 })

    expect(tab.replace).toHaveBeenCalledWith('/login')
    expect(tab.stored.has('vmmc_session')).toBe(false)
  })

  it('remembers the page they were on, so signing in again brings them back to it', async () => {
    answerWith(401, { code: SESSION_ENDED_CODE })

    await expect(api.get('/me/documents')).rejects.toBeDefined()

    expect(pageAfterLogin()).toBe('/upload')
  })

  it('leaves a notice for the sign-in page, shown once', async () => {
    answerWith(401, { code: SESSION_ENDED_CODE })
    await expect(api.get('/me/documents')).rejects.toBeDefined()

    expect(takeSessionEndedNotice()).toBe(true)
    expect(takeSessionEndedNotice()).toBe(false)
  })

  it('does NOT sign them out for a 401 that is only a wrong value they typed (the current password)', async () => {
    answerWith(401, { statusCode: 401, message: 'Current password is incorrect.' })

    await expect(api.post('/me/security/password', { currentPassword: 'x', newPassword: 'y' })).rejects.toMatchObject({ message: 'Current password is incorrect.' })

    expect(tab.replace).not.toHaveBeenCalled()
    expect(tab.stored.has('vmmc_session')).toBe(true)
    expect(takeSessionEndedNotice()).toBe(false)
  })

  it('does NOT sign them out for another status that carries the code by mistake', async () => {
    answerWith(403, { code: SESSION_ENDED_CODE })

    await expect(api.get('/x')).rejects.toBeDefined()

    expect(tab.replace).not.toHaveBeenCalled()
  })

  it('several requests failing at once send them to the sign-in page once', async () => {
    answerWith(401, { code: SESSION_ENDED_CODE })

    await Promise.allSettled([api.get('/me/profile'), api.get('/me/documents'), api.get('/me/notifications')])

    expect(tab.replace).toHaveBeenCalledTimes(1)
  })

  it('does nothing in a tab that is not signed in (the sign-in page itself)', () => {
    const fresh = openTab('/login')

    endSession()

    expect(fresh.replace).not.toHaveBeenCalled()
    expect(takeSessionEndedNotice()).toBe(false)
  })
})

describe('the notice is only for a session that really ended', () => {
  it('an expired session found on the next page is reported once', () => {
    const tab = openTab('/compliance')
    login(session(-10))

    // reading the session (any guard or helper does) finds it expired and clears it
    expect(isAuthenticated()).toBe(false)

    expect(takeSessionEndedNotice()).toBe(true)
    expect(takeSessionEndedNotice()).toBe(false)
    expect(tab.stored.has('vmmc_session')).toBe(false)
  })

  it('signing out on purpose leaves no notice, even if an old one was waiting', () => {
    const tab = openTab('/profile')
    login(session())
    tab.stored.set('vmmc_session_ended', '1')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')))

    logout()

    expect(takeSessionEndedNotice()).toBe(false)
  })

  it('signing in again clears an old notice', () => {
    const tab = openTab('/login')
    tab.stored.set('vmmc_session_ended', '1')

    login(session())

    expect(takeSessionEndedNotice()).toBe(false)
  })
})
