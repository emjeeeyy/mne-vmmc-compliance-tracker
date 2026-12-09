/**
 * Who is monitored.
 *
 * Administrators are HR: they review and sign everyone else's records, so nobody could independently review theirs. The
 * client has said they need no annual exam (5 December 2026), and the project owner then took them out of the rest too
 * (9 December 2026): no exam, no pre-employment baseline, no exposure log, no vaccine record and no uploading of their own
 * documents. Everything that counts, lists, reminds, escalates or accepts a record leaves ADMIN accounts out, and uses this
 * one constant so the places cannot drift apart. Admins stay the operators of every module: they run the scans, handle
 * escalations and add or edit records for staff and unit heads. Records an admin already had are kept as history; they are
 * simply no longer counted, listed or scanned.
 */
export const SCREENING_EXEMPT_ROLE = 'ADMIN';

/** Said wherever someone tries to add a health record for an administrator. */
export const NOT_MONITORED_MESSAGE = 'Administrators are not monitored, so no health record is kept for them.';
