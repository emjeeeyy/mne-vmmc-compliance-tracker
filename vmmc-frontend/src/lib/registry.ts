/** Types and pure helpers for the admin Modules Registry (GET /registry/*). Kept out of the screen so the
 * wording and filtering rules are unit-tested rather than trusted by eye. */

export type RegistryBucket = 'UP_TO_DATE' | 'DUE_SOON' | 'OVERDUE' | 'NO_RECORD'
export type StatusFilter = 'ALL' | RegistryBucket

export interface RegistryPerson {
  id: string
  employeeId: string
  fullName: string
  jobTitle: string | null
  department: { name: string; code: string }
}

export type CxrResult = 'CLEARED' | 'INFILTRATE' | 'PENDING' | 'NOT_APPLICABLE'
export type GeneXpertResult = 'NOT_DETECTED' | 'DETECTED' | 'PENDING' | 'NOT_APPLICABLE'

/** Set on a row cleared only because a physician cleared the person after a positive result (their Critical case was
 * closed). The name and day come from the closure on file and are null if it cannot be found. */
export interface ClinicalClearance {
  physicianName: string | null
  clearanceDate: string | null
}

export interface ApeRow extends RegistryPerson {
  bucket: RegistryBucket
  status: 'COMPLIANT' | 'PENDING' | 'NON_COMPLIANT' | 'OVERDUE'
  clinicalStatus: 'COMPLIANT' | 'CRITICAL' | 'PENDING'
  lastExamDate: string | null
  cxrResult: CxrResult
  genexpertResult: GeneXpertResult
  nextDueDate: string
  certificateAvailable: boolean
  /** Optional on purpose: a new frontend can meet an old backend for a while after a deploy, which does not send it. */
  clinicalClearance?: ClinicalClearance | null
  /** Set when the person is Critical only because a case from that earlier year is still open. Optional for the same reason. */
  earlierCaseYear?: number | null
}

export interface PreEmploymentRow extends RegistryPerson {
  bucket: RegistryBucket
  screeningResult: string | null
  fitForDuty: boolean
  clearedAt: string | null
  hasRecord: boolean
}

export interface PepEntry {
  id: string
  exposureDate: string
  exposureType: string
  prophylaxisStatus: string
  followUpDate: string | null
}

export interface PepRow extends RegistryPerson {
  bucket: RegistryBucket
  activeCount: number
  latest: PepEntry | null
}

export interface DoseEntry {
  vaccineType: string
  dose: number
  administeredDate: string
  nextDueDate: string | null
}

export interface ImmunizationRow extends RegistryPerson {
  bucket: RegistryBucket
  latest: DoseEntry | null
  attention: DoseEntry | null
  bcgDate: string | null
}

export interface ClearanceCertificate {
  employee: { fullName: string; employeeId: string; jobTitle: string | null; department: string }
  cxrResult: CxrResult
  genexpertResult: GeneXpertResult
  examDate: string | null
  issuedAt: string
  validUntil: string
  signatory: { fullName: string; jobTitle: string | null; signatureUrl: string | null }
}

export const BUCKET_LABEL: Record<RegistryBucket, string> = {
  UP_TO_DATE: 'Up to Date / Cleared',
  DUE_SOON: 'Upcoming / Due Soon',
  OVERDUE: 'Action Required / Overdue',
  NO_RECORD: 'No Record',
}

/** Shorter wording for the passport card pills, which are narrower than the table's. */
export const BUCKET_SHORT: Record<RegistryBucket, string> = {
  UP_TO_DATE: 'Up to Date',
  DUE_SOON: 'Due Soon',
  OVERDUE: 'Action Required',
  NO_RECORD: 'No Record',
}

export const STATUS_FILTER_LABEL: Record<StatusFilter, string> = { ALL: 'All Statuses', ...BUCKET_LABEL }

/** Name, Employee ID and department (name or code) — the three things the search box promises. */
export function matchesSearch(row: RegistryPerson, search: string): boolean {
  const q = search.trim().toLowerCase()
  if (!q) return true
  return [row.fullName, row.employeeId, row.department.name, row.department.code].some((v) => v.toLowerCase().includes(q))
}

export function filterRows<T extends RegistryPerson & { bucket: RegistryBucket }>(rows: T[], search: string, status: StatusFilter): T[] {
  return rows.filter((r) => (status === 'ALL' || r.bucket === status) && matchesSearch(r, search))
}

export function cxrText(result: CxrResult, hasExam: boolean): string {
  if (result === 'CLEARED') return 'Cleared'
  if (result === 'INFILTRATE') return 'Infiltrate noted'
  if (result === 'PENDING') return 'Result pending'
  return hasExam ? 'Not reported' : 'No exam on file'
}

export function genexpertText(result: GeneXpertResult, hasExam: boolean): string {
  if (result === 'NOT_DETECTED') return 'MTB Not Detected'
  if (result === 'DETECTED') return 'MTB Detected'
  if (result === 'PENDING') return 'Result pending'
  return hasExam ? 'N/A' : '—'
}

export const isDangerFinding = (value: CxrResult | GeneXpertResult) => value === 'INFILTRATE' || value === 'DETECTED'

export const PEP_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Pending',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  DECLINED: 'Declined',
}

export const isPepActive = (status: string) => status !== 'COMPLETED' && status !== 'DECLINED'

/** Whole days since an exposure, counting the day it happened as Day 1 ("Day 3" = two days after). */
export function exposureDay(exposureDate: string, today = new Date()): number {
  const start = Date.parse(exposureDate.slice(0, 10))
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.max(1, Math.floor((now - start) / 86_400_000) + 1)
}

/** "Aug 2026", read as UTC so a month-end date never slips into the neighbouring month. */
export function monthYear(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/** "September 5, 2026" */
export function longDate(iso: string): string {
  return new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' })
}

export const isoDay = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—')

/** "Cleared by Dr. Elena Cruz on June 19, 2026", for a person whose Critical case was closed. Either part may be missing. */
export function clinicalClearanceText(clearance: ClinicalClearance): string {
  const who = clearance.physicianName?.trim() ? `Cleared by ${clearance.physicianName.trim()}` : 'Cleared by a physician'
  return clearance.clearanceDate ? `${who} on ${longDate(clearance.clearanceDate)}` : who
}

/** The Close case window's three sentences. A case left open from an earlier year closes that year's case only, so the
 * window must not promise that this year is cleared. */
export function closeCaseText(name: string, earlierYear: number | null | undefined): { found: string; effect: string; done: string } {
  if (!earlierYear) {
    return {
      found: 'An approved result for this person was positive.',
      effect: 'They will count as cleared for this year and will be told in the app.',
      done: `${name} now counts as cleared and has been told in the app. Their clinical alert is resolved.`,
    }
  }
  return {
    found: `An approved result for this person in ${earlierYear} was positive, and the case is still open.`,
    effect: `This closes the case from ${earlierYear} and they will be told in the app. It does not change this year’s exam.`,
    done: `The case from ${earlierYear} for ${name} is closed and they have been told in the app. Their clinical alert is resolved.`,
  }
}

/** One person's row of the unit head's Tracker (GET /compliance/tracker): everything the printable staff record may say.
 * Deliberately nothing the tracker does not already show that person's unit head. */
export interface StaffRecordSheet {
  fullName: string
  employeeId: string
  jobTitle: string | null
  department: { name: string }
  status: 'COMPLIANT' | 'PENDING' | 'NON_COMPLIANT' | 'OVERDUE'
  clinicalStatus: 'COMPLIANT' | 'CRITICAL' | 'PENDING'
  dueDate: string
  cxrResult: CxrResult
  genexpertResult: GeneXpertResult
  examDate: string | null
}

export interface RecordFact {
  label: string
  value: string
  /** Red: a positive finding, a missed deadline or a critical case. */
  danger?: boolean
  /** Neutral ink instead of the sheet's green: nothing to celebrate and nothing wrong (a pending item, a due date). */
  plain?: boolean
}

const SCREENING_STATUS_TEXT: Record<StaffRecordSheet['status'], string> = { COMPLIANT: 'Compliant', PENDING: 'Pending', NON_COMPLIANT: 'Non-Compliant', OVERDUE: 'Overdue' }
const CLINICAL_STATUS_TEXT: Record<StaffRecordSheet['clinicalStatus'], string> = { COMPLIANT: 'Cleared', PENDING: 'No result yet', CRITICAL: 'Critical, needs clinical follow-up' }

/** The lines of the printable staff record, in print order. The two statuses stay separate lines on purpose: someone can be
 * on time yet critical, or free of findings yet overdue (the same two-status design the Tracker's strip and badge show). The
 * result lines reuse the certificate's wording, so the two sheets never describe the same finding differently. */
export function staffRecordFacts(record: StaffRecordSheet): RecordFact[] {
  const hasExam = Boolean(record.examDate)
  // Green is for a result that really is clear or negative; red for a positive one; a pending, unreported or missing result is neutral.
  const facts: RecordFact[] = [
    { label: 'Chest Radiograph Status', value: cxrText(record.cxrResult, hasExam), danger: isDangerFinding(record.cxrResult), plain: record.cxrResult !== 'CLEARED' && !isDangerFinding(record.cxrResult) },
  ]
  if (record.genexpertResult !== 'NOT_APPLICABLE') {
    facts.push({ label: 'GeneXpert Status', value: genexpertText(record.genexpertResult, hasExam), danger: isDangerFinding(record.genexpertResult), plain: record.genexpertResult !== 'NOT_DETECTED' && !isDangerFinding(record.genexpertResult) })
  }
  facts.push(
    { label: 'Annual Physical Exam Date', value: record.examDate ? longDate(record.examDate) : 'No exam on file', plain: !record.examDate },
    { label: 'Annual Exam Due By', value: longDate(record.dueDate), plain: true },
    {
      label: 'Compliance Status',
      value: SCREENING_STATUS_TEXT[record.status],
      danger: record.status === 'OVERDUE' || record.status === 'NON_COMPLIANT',
      plain: record.status === 'PENDING',
    },
    { label: 'Clinical Status', value: CLINICAL_STATUS_TEXT[record.clinicalStatus], danger: record.clinicalStatus === 'CRITICAL', plain: record.clinicalStatus === 'PENDING' },
  )
  return facts
}

/** The unit head's tracker title: the paper's "Staff Pulmonary Registry" names one section, so each head's own section goes
 * after the dot ("Staff Registry · Oncology"). Until the department list has answered (or if it never does) the plain title
 * stands, which is still correct. */
export function registryTitle(departmentName?: string | null): string {
  const name = departmentName?.trim()
  return name ? `Staff Registry · ${name}` : 'Staff Registry'
}

/** Clamp a page index after the row count shrinks (a new search leaves fewer pages than before). */
export function clampPage(page: number, total: number, pageSize: number): number {
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1)
  return Math.min(Math.max(0, page), lastPage)
}
