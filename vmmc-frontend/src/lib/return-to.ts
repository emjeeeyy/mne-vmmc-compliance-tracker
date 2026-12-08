/**
 * An email button names a page ("Resubmit Your Results" opens /upload). It opens a new tab, which is not signed in, so
 * the page is remembered here and opened after signing in.
 *
 * Only the app's own signed-in pages are accepted, so nothing put into a link or into the browser can send a person
 * anywhere else.
 */
const KEY = 'vmmc_after_login'
const PAGES = ['/dashboard', '/upload', '/compliance', '/notifications', '/profile']

export function rememberPage(path: string) {
  if (PAGES.includes(path)) sessionStorage.setItem(KEY, path)
}

export function forgetPage() {
  sessionStorage.removeItem(KEY)
}

/** Where to go once signed in: the remembered page, used once, otherwise the dashboard. */
export function pageAfterLogin(): string {
  const page = sessionStorage.getItem(KEY)
  forgetPage()
  return page !== null && PAGES.includes(page) ? page : '/dashboard'
}
