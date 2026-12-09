/** Philippine mobile numbers: the field shows a fixed "+63" and the person types only the 10 digits after it
 * (9XXXXXXXXX). A leading 0 (09171234567) or a pasted country code (+63 917..., 63917...) is dropped, so the
 * stored value is always the international form +639XXXXXXXXX, which is what the backend's @IsPhoneNumber()
 * requires (it rejects a bare 09... number). */

export const PH_COUNTRY_CODE = '+63'
export const PH_NATIONAL_LENGTH = 10

/** Whatever was typed, pasted or loaded from the server, reduced to the digits after +63 (at most 10).
 * A national mobile number never starts with 0 or 63 (they start with 9), so both are safe to strip. */
export function toNationalDigits(raw: string): string {
  const trimmed = raw.trim()
  let digits = trimmed.replace(/\D/g, '')
  // "63" only counts as a country code when it is clearly one: typed with a "+", or too long to be a national number.
  if (digits.startsWith('63') && (trimmed.startsWith('+') || digits.length > PH_NATIONAL_LENGTH)) digits = digits.slice(2)
  if (digits.startsWith('0')) digits = digits.slice(1)
  return digits.slice(0, PH_NATIONAL_LENGTH)
}

/** The value to keep and send: "+63" + the national digits, or '' when nothing has been typed. */
export function toE164(raw: string): string {
  const national = toNationalDigits(raw)
  return national ? `${PH_COUNTRY_CODE}${national}` : ''
}

/**
 * What to put in the save request for the mobile number, given what the person left in the box and what is saved.
 *
 * - Unchanged (the same number, however it is written): nothing, so the server keeps the saved number untouched. This
 *   matters because a save sends the whole form: if "blank" always meant "remove", any save made while the saved number
 *   had not loaded would wipe it.
 * - Emptied: `{ phone: null }`, which removes it. Before 9 Dec 2026 a blank was simply left out of the request, so a
 *   number could be changed but never taken off the account, and reminders kept going to it.
 * - Changed or added: the number in +63 form.
 */
export function phoneChange(typed: string, saved: string): { phone?: string | null } {
  const next = toE164(typed)
  if (next === toE164(saved)) return {}
  return { phone: next || null }
}

/** Reminders go out by text only when a mobile number is saved. Without one the person still gets the in-app notice and the email,
 * but never a text, and nothing used to say so. */
export const NO_NUMBER_PROMPT = 'No mobile number saved. Add one to get text reminders.'

/** Whether Profile should ask this person to add a mobile number: only once the saved profile has loaded (or the prompt would
 * flash for everyone), only if no number is saved, and not for an administrator, who has no screening reminders to text. */
export function needsMobilePrompt(role: 'staff' | 'admin', savedPhone: string, profileLoaded: boolean): boolean {
  return profileLoaded && role !== 'admin' && toNationalDigits(savedPhone) === ''
}

/** Complete and plausible: exactly 10 digits, starting with 9 (every PH mobile number does). */
export function isValidPhMobile(raw: string): boolean {
  return /^9\d{9}$/.test(toNationalDigits(raw))
}
