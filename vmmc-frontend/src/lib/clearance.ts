import { hasForbiddenCharacter, MAX_NAME_LENGTH } from './name'

/**
 * Closing a Critical case: the administrator records that a physician cleared the person. The same rules the server
 * enforces (`vmmc-backend/src/monitoring/dto/close-critical-case.dto.ts`); the two repos share no code, so keep them
 * equal by hand. Checking here only lets the form say so before anything is sent: the server still decides, and it also
 * checks what only it knows (that the person has an open case, and that the date is not before their exam).
 */
export const MAX_CLEARANCE_NOTE_LENGTH = 500

export interface ClearanceForm {
  physicianName: string
  /** YYYY-MM-DD, as a date input gives it. */
  clearanceDate: string
  note: string
}

/** A note may have line breaks and tabs; any other control character (C0, DEL, C1) is refused. */
function noteHasControlCharacter(note: string): boolean {
  for (const ch of note) {
    if (ch === '\n' || ch === '\r' || ch === '\t') continue
    const code = ch.codePointAt(0) ?? 0
    if (code < 32 || (code >= 127 && code <= 159)) return true
  }
  return false
}

function isRealDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  // A month like 13 gives an invalid date, whose toISOString() throws, so check it first. A day like 02-30 rolls into March, so
  // the round trip must give the same text back.
  const parsed = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day
}

/** The first problem with the form, in words for the person, or null when it can be sent. `todayIso` is the Manila day. */
export function clearanceFormError(form: ClearanceForm, todayIso: string): string | null {
  const name = form.physicianName.trim()
  if (name.length === 0) return "Enter the physician's name."
  if (name.length > MAX_NAME_LENGTH) return `The physician's name can be at most ${MAX_NAME_LENGTH} characters.`
  if (hasForbiddenCharacter(name)) return "The physician's name cannot contain < or > or line breaks."

  if (form.clearanceDate.length === 0) return 'Enter the day the physician cleared the person.'
  if (!isRealDay(form.clearanceDate)) return 'Enter a real calendar date for the clearance.'
  if (form.clearanceDate > todayIso) return 'The clearance date cannot be in the future. Enter the day the physician cleared the person.'

  const note = form.note.trim()
  if (note.length > MAX_CLEARANCE_NOTE_LENGTH) return `The note can be at most ${MAX_CLEARANCE_NOTE_LENGTH} characters.`
  if (noteHasControlCharacter(note)) return 'The note cannot contain control characters.'
  return null
}

/** The body for `POST /clinical-cases/:employeeId/close`: trimmed, and no note at all when it is blank. */
export function clearanceRequest(form: ClearanceForm): { physicianName: string; clearanceDate: string; note?: string } {
  const note = form.note.trim()
  return { physicianName: form.physicianName.trim(), clearanceDate: form.clearanceDate, ...(note ? { note } : {}) }
}
