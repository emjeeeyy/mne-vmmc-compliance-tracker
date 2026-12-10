/** What the reviewer types for a vaccine dose when approving an uploaded immunization certificate. The staff member does not enter
 * it (the reviewer reads the certificate, as with an exam result), and it is the same four facts the registry asks for when an
 * administrator enters a dose directly. The checks mirror the backend's (`review-dose.ts`), so a mistake is caught in the window
 * before anything is sent; the backend still enforces them. */

export type Quarter = '' | 'Q1' | 'Q2' | 'Q3' | 'Q4'

export interface DoseForm {
  vaccine: string
  /** Kept as typed (a text field's value); turned into a number only when sent. */
  dose: string
  /** The day the dose was given, YYYY-MM-DD. */
  given: string
  /** When the next dose is due, YYYY-MM-DD, or empty. */
  nextDue: string
  quarter: Quarter
}

export const MAX_DOSE_NUMBER = 20
export const QUARTERS: readonly Exclude<Quarter, ''>[] = ['Q1', 'Q2', 'Q3', 'Q4']
/** The usual answers in the vaccine dropdown (the field still accepts any vaccine, through "Other…"): the same four the registry's own dose form offers. */
export const COMMON_VACCINES = ['Influenza', 'Hepatitis B', 'BCG', 'COVID-19'] as const

/** Starting values for the window: no vaccine yet, dose 1, and the day the staff member said the dose was given (the date they
 * entered on the upload form) to confirm or correct. */
export function initialDose(item: { examDate: string | null }): DoseForm {
  return { vaccine: '', dose: '1', given: item.examDate?.slice(0, 10) ?? '', nextDue: '', quarter: '' }
}

/** What must be filled in before the reviewer can approve an immunization certificate, or null when it is complete.
 * `today` is today's date in Manila (YYYY-MM-DD). */
export function doseError(form: DoseForm, today: string): string | null {
  if (!form.vaccine.trim()) return 'Record the vaccine before approving.'
  const dose = Number(form.dose)
  if (form.dose.trim() === '' || !Number.isInteger(dose) || dose < 1 || dose > MAX_DOSE_NUMBER) {
    return `Record the dose number (a whole number from 1 to ${MAX_DOSE_NUMBER}) before approving.`
  }
  if (!form.given) return 'Record the date the dose was given before approving.'
  if (form.given > today) return 'The date the dose was given cannot be in the future.'
  if (form.nextDue && form.nextDue < form.given) return 'The next dose cannot be due before the date this dose was given.'
  return null
}

/** The fields the approve request carries for a dose; the optional ones only when filled in (the backend refuses empty strings
 * for a quarter and has nothing to do with an empty date). */
export function dosePayload(form: DoseForm): {
  vaccineType: string
  dose: number
  administeredDate: string
  nextDueDate?: string
  quarter?: string
} {
  return {
    vaccineType: form.vaccine.trim(),
    dose: Number(form.dose),
    administeredDate: form.given,
    ...(form.nextDue ? { nextDueDate: form.nextDue } : {}),
    ...(form.quarter ? { quarter: form.quarter } : {}),
  }
}
