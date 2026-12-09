/**
 * "Remember my ID": the Employee ID, and nothing else, kept on this device so the sign-in page can fill it in next time.
 *
 * It is not a saved login. The password is never stored, a sign-in still needs the emailed code, and the session still ends on
 * its own. The paper says "Remember Me" persists the session; on a hospital's shared computers that would leave health records
 * open for the next person, so only the ID is kept (a team decision, recorded in PAPER_REQUIREMENTS.md §8).
 */
export const REMEMBERED_ID_KEY = 'vmmc_remembered_id'

/** Letters, digits and dashes only (VMMC-25-0024). Anything else is not an ID and is never put into the form. */
const ID_SHAPE = /^[A-Za-z0-9-]{1,32}$/

export function readRememberedId(): string {
  try {
    const value = localStorage.getItem(REMEMBERED_ID_KEY)
    return value && ID_SHAPE.test(value) ? value : ''
  } catch {
    return ''
  }
}

export function rememberId(id: string) {
  const clean = id.trim()
  if (!ID_SHAPE.test(clean)) return
  try {
    localStorage.setItem(REMEMBERED_ID_KEY, clean)
  } catch {
    // Storage refused (private mode): the sign-in page simply will not be pre-filled next time.
  }
}

export function forgetId() {
  try {
    localStorage.removeItem(REMEMBERED_ID_KEY)
  } catch {
    // Nothing to forget if the browser will not let us look.
  }
}

/** Run after a successful sign-in: a ticked box keeps the ID, an unticked one clears any ID kept before. */
export function saveOrForgetId(remember: boolean, id: string) {
  if (remember) rememberId(id)
  else forgetId()
}
