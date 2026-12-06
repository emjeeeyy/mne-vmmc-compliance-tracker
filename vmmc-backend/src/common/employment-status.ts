/**
 * The one definition of who is "active" (Phase 1 item 5, 5 December 2026).
 *
 * `employees.employment_status` used to be free text. Every list, dashboard and report asked for `= 'ACTIVE'` (and was
 * case-sensitive), but the sign-in guard, the nightly scan and the overdue-exposure and overdue-dose queries did not ask at
 * all, so someone set to "Inactive" vanished from every report and still received texts, emails and escalations and could
 * still sign in. Everything now reads its answer from here.
 *
 * Active means exactly `ACTIVE`: the person is screened, reminded, counted and may sign in. Any other value does none of
 * those. The two values a person can be moved to are listed below; "On Leave" is deliberately not one of them, because the
 * client has not yet said what it should do (still counted? reminded? allowed to sign in?). Add it here, with its behaviour,
 * once they answer (HANDOFF §6, the client decisions).
 */
export const ACTIVE_STATUS = 'ACTIVE';

export const EMPLOYMENT_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

/** How each status reads on a screen or in a notice. */
export const EMPLOYMENT_STATUS_LABELS: Record<EmploymentStatus, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
};

/** What someone who is not active is told when they try to sign in, or when an open session is refused. */
export const INACTIVE_ACCOUNT_MESSAGE = 'This account is not active. Please contact the administrator.';

export function isActiveEmployee(status: string | null | undefined): boolean {
  return status === ACTIVE_STATUS;
}

/** A typed or old free-text value ("inactive", " Inactive ", "In active") as one of the allowed statuses, or null if it is
 * not one. Case, surrounding spaces and a space or hyphen between words are forgiven; nothing else is guessed. */
export function normalizeEmploymentStatus(input: string | null | undefined): EmploymentStatus | null {
  if (typeof input !== 'string') return null;
  const key = input.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return (EMPLOYMENT_STATUSES as readonly string[]).includes(key) ? (key as EmploymentStatus) : null;
}
