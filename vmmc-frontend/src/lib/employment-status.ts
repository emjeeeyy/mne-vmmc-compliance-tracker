/** The only employment statuses the system understands. The backend (`common/employment-status.ts`) holds the same list:
 * every report, the nightly scan and the sign-in check treat exactly "ACTIVE" as an active person, so a free-text status
 * (found in the 3 Dec 2026 review) made someone vanish from the reports while still being texted. "On Leave" is left out
 * until the client says what it should do (open question in docs/HANDOFF.md). */
export const EMPLOYMENT_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
] as const

/** What to print for a value in a change request. An employment status shows its label ("Inactive"), not the stored code;
 * an old request that was typed as free text, and every other field, is shown exactly as it was sent. */
export function displayChangeValue(fieldName: string, value: string | null): string {
  if (value === null || value === '') return '—'
  if (fieldName !== 'employment_status') return value
  const code = value.trim().toUpperCase().replace(/[\s-]+/g, '_')
  return EMPLOYMENT_STATUS_OPTIONS.find((o) => o.value === code)?.label ?? value
}
