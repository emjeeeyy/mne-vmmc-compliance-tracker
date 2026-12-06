/**
 * Who is screened for the annual physical exam (APE).
 *
 * Administrators are HR: they are the people who review and sign everyone else's exam, so nobody could independently review
 * theirs, and the client has said they need no annual exam (5 December 2026). Everything that counts, lists, reminds or
 * escalates for APE screening leaves ADMIN accounts out, and uses this one constant so the places cannot drift apart:
 * the yearly compliance records, the dashboards and charts, the registry's APE tab, the tracker, the screening reports and
 * the nightly scan.
 *
 * Applied to the exam and to pre-employment (a baseline for people assigned to high-risk areas, which HR is not). Deliberately
 * NOT applied to exposure (PEP) logs, which are incidents that can happen to anyone in the building, nor to immunizations,
 * which hospitals usually require of everyone who works there. Admins stay the operators of every module either way: they
 * run the scans, handle escalations and add or edit records for others. Existing compliance records of admins are kept as
 * history; they are simply no longer counted or scanned.
 */
export const SCREENING_EXEMPT_ROLE = 'ADMIN';
