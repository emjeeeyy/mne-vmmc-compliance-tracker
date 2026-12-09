import { phoneChange } from './phone'

/** True when the address in the box is not the one on the account. Case and stray spaces do not count: the server stores
 * it trimmed and lower-case, so "PIO@Example.Test " is the same address and must not start a confirmation. */
export function emailChanged(typed: string, saved: string): boolean {
  return typed.trim().toLowerCase() !== saved.trim().toLowerCase()
}

/** A quick shape check, so an obvious slip is caught before a code is emailed. The code sent to the address is the real proof. */
export function isPlausibleEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim())
}

/**
 * What still has to be saved once a new email address has been confirmed: only the name and the number the person actually
 * changed, in the shape PATCH /me/profile takes. Empty when there is nothing else to save.
 * (The email is never part of that request any more: it changes only through the code.)
 */
export function otherChanges(form: { name: string; phone: string }, saved: { name: string; phone: string }): { fullName?: string; phone?: string | null } {
  const name = form.name.trim()
  return { ...(name !== saved.name.trim() ? { fullName: name } : {}), ...phoneChange(form.phone, saved.phone) }
}
