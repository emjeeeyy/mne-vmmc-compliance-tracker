import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logout } from './auth'
import { pageAfterLogin, rememberPage } from './return-to'

beforeEach(() => {
  const stored = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('the page an email button asked for', () => {
  it.each(['/upload', '/compliance', '/notifications', '/profile', '/dashboard'])('is opened after signing in: %s', (page) => {
    rememberPage(page)

    expect(pageAfterLogin()).toBe(page)
  })

  it('is used once, so the next sign-in goes to the dashboard', () => {
    rememberPage('/upload')
    pageAfterLogin()

    expect(pageAfterLogin()).toBe('/dashboard')
  })

  it('is the dashboard when no page was asked for', () => {
    expect(pageAfterLogin()).toBe('/dashboard')
  })

  it('is not replaced by a visit to a page that is not remembered', () => {
    rememberPage('/upload')
    rememberPage('/login')

    expect(pageAfterLogin()).toBe('/upload')
  })

  it.each(['/', '/login', '/first-login', '//elsewhere.example', 'https://elsewhere.example/upload', '/upload/../login'])(
    'is never anything but the app’s own pages: %s',
    (path) => {
      rememberPage(path)

      expect(pageAfterLogin()).toBe('/dashboard')
    },
  )

  it('ignores a value put into the browser by hand', () => {
    sessionStorage.setItem('vmmc_after_login', 'https://elsewhere.example')

    expect(pageAfterLogin()).toBe('/dashboard')
  })

  it('is forgotten on log-out, so the next person does not land on it', () => {
    rememberPage('/upload')
    logout()

    expect(pageAfterLogin()).toBe('/dashboard')
  })
})
