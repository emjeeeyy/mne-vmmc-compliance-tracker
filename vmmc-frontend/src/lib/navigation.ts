/**
 * Is `path` the page being shown, or a page inside it? Pure, so the rule is tested directly.
 *
 * The header marks the current page with aria-current. An exact match alone would lose the mark the day a page gets a
 * sub-page (`/compliance/…`), and a plain "starts with" would wrongly mark `/profile` while on `/profile-photo`, so a
 * sub-page only counts when the next character is a slash.
 */
export function isActivePath(pathname: string | null | undefined, path: string): boolean {
  if (!pathname) return false
  return pathname === path || pathname.startsWith(`${path}/`)
}
