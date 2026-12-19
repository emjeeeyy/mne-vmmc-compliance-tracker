'use client'

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { Lock, Smartphone, Shield, Activity, Check, User, LogOut, Clock, ChevronRight, ChevronLeft, X, Info, FileEdit, ShieldCheck, IdCard, RefreshCw, KeyRound, Download, Database, FileText, AlertCircle, UserCheck, Contact } from 'lucide-react'
import { fadeRise } from '@/lib/motion'
import { logout, getRole, getPreciseRole, getInitials, getUser, jobTitleUpdate, updateUser, type PreciseRole } from '@/lib/auth'
import { createLatestOnly } from '@/lib/latest-only'
import { canShowLess, showLess, type FirstPage } from '@/lib/paged-list'
import { departmentChoices, type DepartmentOption } from '@/lib/department-choices'
import { useDialogFocus } from '@/lib/useDialogFocus'
import { formInputClass } from '@/lib/form-classes'
import { api, ApiError, ApiConnectionError } from '@/lib/api'
import { displayChangeValue, EMPLOYMENT_STATUS_OPTIONS } from '@/lib/employment-status'
import { reviewFailedMessage } from '@/lib/change-request-review'
import { formatBirthDate, calculateAge, toCsv } from '@/lib/format'
import {
  DATA_LOG_PREPARING,
  DATA_LOG_TIMEOUT_MS,
  STAFF_LOG_SUBTITLE,
  activityReference,
  dataLogFileName,
  dataLogReadyMessage,
  dataLogRows,
  formatAuditTimestamp,
  type ActivityLogEntry,
  type ActivityLogExport,
} from '@/lib/activity-log'
import { displayNameError } from '@/lib/name'
import { NO_NUMBER_PROMPT, PH_COUNTRY_CODE, isValidPhMobile, needsMobilePrompt, phoneChange, toE164, toNationalDigits } from '@/lib/phone'
import { emailChanged, isPlausibleEmail, otherChanges } from '@/lib/contact-edit'
import EmailCodeStep from '@/components/EmailCodeStep'
import { ReadFailedNotice } from '@/components/ReadFailedNotice'
import { performanceTiles, type PerformanceStats } from '@/lib/performance-tiles'
import { TWO_FACTOR_STATUS, twoFactorExplanation } from '@/lib/two-factor'
import { DEVICES_EXPLANATION, DEVICE_LATEST_BADGE, DEVICE_REMOVE_FAILED, DEVICE_REMOVE_LABEL, removeDeviceAriaLabel } from '@/lib/devices'
import { SkeletonLine, SkeletonRegion, SkeletonTableRows, type SkeletonColumn } from '@/components/Skeleton'

function apiErrorMessage(err: unknown, fallback: string) {
  if (err instanceof ApiError) return err.message || fallback
  if (err instanceof ApiConnectionError) return 'Connection is slow — please try again.'
  return fallback
}

interface ActivityLogCursor { timestamp: string; id: string }
interface ActivityLogPage { items: ActivityLogEntry[]; nextCursor: ActivityLogCursor | null }
interface AuditTrailPage { items: AuditTrailEntry[]; nextCursor: ActivityLogCursor | null }

const AUDIT_ROWS_SHOWN = 3
const ACTIVITY_PAGE_SIZE = 30
const ADMIN_TRAIL_PAGE_SIZE = 25

/** One row of the admin's system-wide audit trail (GET /audit-trail). */
interface AuditTrailEntry {
  time: string
  title: string
  action: string
  entityType: string | null
  entityRef: string | null
  actor: { employeeId: string; fullName: string; role: PreciseRole; jobTitle: string | null } | null
}
const AUDIT_COLUMNS: { label: string; width: string; icon: React.ReactNode }[] = [
  { label: 'Timestamp', width: '20%', icon: <Clock size={15} color="#788ba5" aria-hidden="true" /> },
  { label: 'User', width: '17%', icon: <UserCheck size={15} color="#788ba5" aria-hidden="true" /> },
  { label: 'Role', width: '15%', icon: <Contact size={15} color="#788ba5" aria-hidden="true" /> },
  { label: 'Action', width: '26%', icon: null },
  { label: 'Resource', width: '22%', icon: <Database size={15} color="#788ba5" aria-hidden="true" /> },
]

/** The loading rows of the audit table, one shape per column of AUDIT_COLUMNS (same order, same widths). The administrator's
 * User column is the employee ID over the name; staff see only their own ID, so theirs is a single line. */
function auditSkeletonColumns(admin: boolean): SkeletonColumn[] {
  return AUDIT_COLUMNS.map((c, i) => ({ width: c.width, kind: i === 1 && admin ? 'two-line' : 'line' }))
}

/** ACCESS on "me-documents" -> "ACCESS_ME_DOCUMENTS", the mockup's VERB_OBJECT style. Falls back to the
 * readable title if an older API response has no raw code. Used by the administrator's system-wide audit trail only: a
 * person's own log is in plain words (lib/activity-log.ts). */
function auditActionCode(log: ActivityLogEntry) {
  if (!log.action) return log.title
  return log.entityType ? `${log.action}_${log.entityType.replace(/[^a-z0-9]+/gi, '_').toUpperCase()}` : log.action
}

function auditResource(log: ActivityLogEntry) {
  if (!log.entityType) return '—'
  const type = log.entityType.replace(/[^a-z0-9]+/gi, '_').toUpperCase()
  return log.entityRef ? `${type} · ${log.entityRef}` : type
}

const ROLE_LABEL: Record<PreciseRole, string> = { STAFF: 'Staff', UNIT_HEAD: 'Unit Head', ADMIN: 'Administrator' }
const ROLE_ACCESS: Record<PreciseRole, string> = {
  STAFF: 'Staff — your own records only',
  UNIT_HEAD: 'Unit Head — your department’s records',
  ADMIN: 'Administrator — all records',
}
interface LoginHistoryEntry { device: string; ip: string | null; time: string; current: boolean }
interface DeviceEntry { id: string; name: string; deviceType: string | null; lastActive: string | null; isCurrent: boolean }

type MobileModalKey = 'activity' | 'privacy' | 'account' | 'changeRequests' | 'password' | '2fa'

type AdminView = 'signature' | 'privacy' | 'changeRequests'

type MenuRow = { icon: typeof Clock; color: string; bg: string; label: string; modalKey: MobileModalKey | null; view?: AdminView; action?: 'download' }

const mobileMenuRows: MenuRow[] = [
  { icon: Clock, color: '#4299e1', bg: '#ebf8ff', label: 'Activity Logs', modalKey: 'activity' },
  { icon: Shield, color: '#047857', bg: '#f0fff4', label: 'Privacy & Security', modalKey: 'privacy' },
  { icon: User, color: '#92400e', bg: '#fffaf0', label: 'Edit Contact Details', modalKey: 'account' },
  { icon: FileEdit, color: '#805ad5', bg: '#faf5ff', label: 'Request a Change', modalKey: 'changeRequests' },
]

const adminMenuRows: MenuRow[] = [
  { icon: Clock, color: '#4299e1', bg: '#ebf8ff', label: 'Digital Signature', modalKey: null, view: 'signature' },
  { icon: Shield, color: '#047857', bg: '#f0fff4', label: 'Privacy & Security', modalKey: null, view: 'privacy' },
  { icon: FileEdit, color: '#805ad5', bg: '#faf5ff', label: 'Change Requests', modalKey: null, view: 'changeRequests' },
  { icon: AlertCircle, color: '#b42318', bg: '#fef2f2', label: 'System Audit Trail', modalKey: 'activity' },
  { icon: User, color: '#92400e', bg: '#fffaf0', label: 'Edit Contact Details', modalKey: 'account' },
  { icon: Download, color: '#59197a', bg: '#f5e4ff', label: 'Download Data Log', modalKey: null, action: 'download' },
]

/** Fields routed through the request-and-approve workflow instead of the direct
 * PATCH /me/profile self-service edit (which only ever covers fullName/email/phone). */
const EDITABLE_FIELDS: { value: string; label: string }[] = [
  { value: 'job_title', label: 'Job Title' },
  { value: 'birth_date', label: 'Birth Date' },
  { value: 'employment_status', label: 'Employment Status' },
  { value: 'department_code', label: 'Department' },
]

interface ChangeRequestEntry {
  id: string
  fieldName: string
  currentValue: string | null
  requestedValue: string
  reason: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  reviewNotes: string | null
  createdAt: string
  employee?: { employeeId: string; fullName: string; jobTitle: string | null }
}

const changeRequestStatusStyle: Record<ChangeRequestEntry['status'], { bg: string; color: string }> = {
  PENDING: { bg: '#fffbea', color: '#92400e' },
  APPROVED: { bg: '#f0fff4', color: '#047857' },
  REJECTED: { bg: '#fff5f5', color: '#b42318' },
}

type AdminPrivacyView = 'list' | 'password' | '2fa' | 'history'

type PrivacyView = 'list' | 'devices' | 'password' | '2fa'

/** The public Privacy Notice page. Signed-in people can read it from here too, in a new tab. */
const PRIVACY_NOTICE_PATH = '/privacy'

// There is no PIN (it was a second secret that nothing ever asked for: the password and the emailed code are what protect an
// account) and no Data Privacy switches (they were saved and never read, and one promised encryption the system does not do).
// "Privacy Notice" below the list opens the real notice instead.
const mobilePrivacyRows: { icon: typeof Lock; label: string; view: PrivacyView }[] = [
  { icon: KeyRound, label: 'Change Password', view: 'password' },
  { icon: ShieldCheck, label: 'Two-Factor Authentication', view: '2fa' },
  { icon: Smartphone, label: 'Signed-in Devices', view: 'devices' },
]

const privacyViewTitle: Record<PrivacyView, string> = {
  list: 'PRIVACY & SECURITY',
  devices: 'SIGNED-IN DEVICES',
  password: 'CHANGE PASSWORD',
  '2fa': 'TWO-FACTOR AUTHENTICATION',
}

/** ISO timestamp -> "Today, 8:42 AM" / "Jul 12, 2026, 6:15 PM" */
function formatRelativeTime(iso: string | null) {
  if (!iso) return 'Unknown'
  const date = new Date(iso)
  const isToday = date.toDateString() === new Date().toDateString()
  const timePart = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (isToday) return `Today, ${timePart}`
  return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}, ${timePart}`
}

/** Two-factor sign-in is required for every account (team decision, 6 December 2026; the paper's NFR-1), so there is nothing to
 * switch: this says so, and where the code goes. `large` is the desktop admin card's size. */
function TwoFactorRequiredNote({ email, large }: { email: string; large?: boolean }) {
  return (
    <div>
      <div style={{ fontFamily: large ? 'Poppins,sans-serif' : undefined, fontSize: large ? 14 : 13, fontWeight: large ? 800 : 700, color: '#1f3151', marginBottom: large ? 6 : 4 }}>Two-factor authentication is required</div>
      <div style={{ fontSize: large ? 13 : 12, color: '#5f6b7d', lineHeight: large ? 1.6 : 1.5 }}>{twoFactorExplanation(email)}</div>
      <div style={{ display: 'flex', gap: large ? 12 : 10, background: '#f0fff4', border: '1px solid #c6f6d5', borderRadius: 14, padding: large ? 16 : 14, marginTop: large ? 24 : 16 }}>
        <Check size={large ? 18 : 16} color="#008d46" strokeWidth={2.5} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
        <span style={{ fontSize: large ? 13 : 12, fontWeight: 700, color: '#047857', lineHeight: large ? 1.6 : 1.5 }}>Always on for your account</span>
      </div>
    </div>
  )
}

/** A decision (Approve or Reject) that failed says so above the list, with the server's reason when it gave one. The row stays where it
 * is, so the administrator can try again; before, the click did nothing and gave no sign that it had not been saved. */
function ReviewFailedNotice({ message }: { message: string }) {
  return <p role="alert" style={{ fontSize: 13, fontWeight: 700, color: '#b42318', lineHeight: 1.5, margin: '0 0 14px' }}>{message}</p>
}

/** Where the saved signature goes when there is no picture: "No signature saved" only when the server said so; when the read
 * failed it says that instead (with "Try again" where there is room for the button), so nobody draws a new one over a saved one. */
function SignaturePlaceholder({ failed, onRetry }: { failed: boolean; onRetry?: () => void }) {
  if (!failed) return <span style={{ fontSize: 13, color: '#5f6b7d', fontStyle: 'italic' }}>No signature saved</span>
  return (
    <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '0 12px', textAlign: 'center' }}>
      <span role="alert" style={{ fontSize: 13, fontWeight: 700, color: '#b42318' }}>Your saved signature could not be loaded.</span>
      {onRetry && <button type="button" onClick={onRetry} style={{ minHeight: 44, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Try again</button>}
    </span>
  )
}

/** The dropdowns in the Request a Change form. */
const CR_SELECT_STYLE: CSSProperties = { width: '100%', padding: '12px 14px', minHeight: 44, border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', boxSizing: 'border-box', background: '#f8fafc' }

/** "Show less" sits beside "Load more" in the System Activity lists; the same look, one button each. */
function showLessStyle(minHeight: number, busy: boolean): CSSProperties {
  return { minHeight, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: busy ? 'wait' : 'pointer' }
}

export default function Profile() {
  const router = useRouter()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [birthDate, setBirthDate] = useState('')
  /** The name, email and phone as last saved on the server: what closing Account Settings puts back. */
  const savedContact = useRef({ displayName: '', email: '', phone: '' })
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState('')
  // Changing the email takes two steps: a code goes to the NEW address, and only entering it changes the address (a mistyped
  // address used to lock the person out). `emailPass` is what the server sent back for step 2.
  const [emailStep, setEmailStep] = useState<'form' | 'code'>('form')
  const [emailPass, setEmailPass] = useState<{ token: string; sentTo: string; minutes: number } | null>(null)
  const [emailCode, setEmailCode] = useState('')
  const [emailCodeError, setEmailCodeError] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)
  const [activeModal, setActiveModal] = useState<MobileModalKey | null>(null)
  const [privacyView, setPrivacyView] = useState<PrivacyView>('list')
  const [role, setRole] = useState<'staff' | 'admin'>('staff')
  const [adminView, setAdminView] = useState<AdminView | null>(null)

  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([])
  const [activityCursor, setActivityCursor] = useState<ActivityLogCursor | null>(null)
  const [activityLoadingMore, setActivityLoadingMore] = useState(false)
  // The first page and the cursor after it, kept so "Show less" can go back to exactly there.
  const [activityFirstPage, setActivityFirstPage] = useState<FirstPage<ActivityLogCursor> | null>(null)
  const [activityError, setActivityError] = useState('')
  // False until the first page of the person's own log has answered (or failed), so the table shows loading rows
  // instead of flashing "No activity recorded yet" first.
  const [activityLoaded, setActivityLoaded] = useState(false)
  // "Download Data Log": the server builds the whole file in one request, which takes a few seconds for a long log, so the
  // person is told it is working (and the button waits) instead of seeing nothing happen.
  const [dataLogStatus, setDataLogStatus] = useState<{ kind: 'preparing' | 'ready' | 'error'; text: string } | null>(null)
  const dataLogBusy = dataLogStatus?.kind === 'preparing'
  const [loginHistoryEntries, setLoginHistoryEntries] = useState<LoginHistoryEntry[]>([])
  // A failed read must not read as "No sign-ins recorded yet".
  const [loginHistoryFailed, setLoginHistoryFailed] = useState(false)
  const [devices, setDevices] = useState<DeviceEntry[]>([])
  /** False until the devices window has read the list once, so it says "Loading…" instead of "No devices on the list." for a moment. */
  const [devicesLoaded, setDevicesLoaded] = useState(false)
  const [devicesFailed, setDevicesFailed] = useState(false)
  const [devicesAttempt, setDevicesAttempt] = useState(0)
  /** A Remove the server did not take: the row comes back, so say why. */
  const [deviceRemoveError, setDeviceRemoveError] = useState('')
  // null until the totals arrive or if they could not be read: shown as dashes, never as zeros (lib/performance-tiles.ts).
  const [performanceStats, setPerformanceStats] = useState<PerformanceStats | null>(null)
  const [performanceFailed, setPerformanceFailed] = useState(false)
  const [performanceAttempt, setPerformanceAttempt] = useState(0)

  const [myChangeRequests, setMyChangeRequests] = useState<ChangeRequestEntry[]>([])
  const [myChangeRequestsLoaded, setMyChangeRequestsLoaded] = useState(false)
  const [myChangeRequestsFailed, setMyChangeRequestsFailed] = useState(false)
  const [pendingChangeRequests, setPendingChangeRequests] = useState<ChangeRequestEntry[]>([])
  /** The pending-requests read failed: the window says so instead of "No pending requests." */
  const [pendingChangeRequestsFailed, setPendingChangeRequestsFailed] = useState(false)
  const [crFieldName, setCrFieldName] = useState(EDITABLE_FIELDS[0].value)
  const [crRequestedValue, setCrRequestedValue] = useState('')
  const [crReason, setCrReason] = useState('')
  const [crSubmitting, setCrSubmitting] = useState(false)
  const [crError, setCrError] = useState('')
  const [crReviewingId, setCrReviewingId] = useState<string | null>(null)
  /** The last Approve or Reject that failed (cleared by the next try). */
  const [crReviewError, setCrReviewError] = useState('')

  const refreshMyChangeRequests = () => api.get<ChangeRequestEntry[]>('/change-requests/mine')
    .then((list) => { setMyChangeRequests(list); setMyChangeRequestsFailed(false) })
    .catch(() => setMyChangeRequestsFailed(true))
  const refreshPendingChangeRequests = () => api.get<ChangeRequestEntry[]>('/change-requests')
    .then((list) => { setPendingChangeRequests(list); setPendingChangeRequestsFailed(false) })
    .catch(() => setPendingChangeRequestsFailed(true))

  const handleSubmitChangeRequest = async () => {
    setCrError('')
    if (!crRequestedValue.trim() || !crReason.trim()) {
      setCrError('Please fill in both the new value and a reason.')
      return
    }
    if (crSubmitting) return
    setCrSubmitting(true)
    try {
      await api.post('/change-requests', { fieldName: crFieldName, requestedValue: crRequestedValue.trim(), reason: crReason.trim() })
      setCrRequestedValue('')
      setCrReason('')
      await refreshMyChangeRequests()
    } catch (err) {
      setCrError(apiErrorMessage(err, 'Could not submit the request. Please try again.'))
    } finally {
      setCrSubmitting(false)
    }
  }

  const handleApproveChangeRequest = async (id: string) => {
    setCrReviewingId(id)
    setCrReviewError('')
    try {
      await api.patch(`/change-requests/${id}/approve`)
      await refreshPendingChangeRequests()
    } catch (err) {
      setCrReviewError(reviewFailedMessage(err, 'Could not approve that request. Please try again.'))
    } finally {
      setCrReviewingId(null)
    }
  }

  const handleRejectChangeRequest = async (id: string) => {
    setCrReviewingId(id)
    setCrReviewError('')
    try {
      await api.patch(`/change-requests/${id}/reject`, {})
      await refreshPendingChangeRequests()
    } catch (err) {
      setCrReviewError(reviewFailedMessage(err, 'Could not reject that request. Please try again.'))
    } finally {
      setCrReviewingId(null)
    }
  }

  useEffect(() => {
    setRole(getRole())
  }, [])

  /**
   * Reads the saved profile into the page. Only the NEWEST read is applied (lib/latest-only.ts): the dev server runs every
   * effect twice and "Try again" starts another, and an older answer landing late used to overwrite what the person had
   * already typed into Account Settings (found on 9 December 2026, rows 64 and 82). A failed read is no longer silent: the
   * Account Settings window says so and offers "Try again".
   */
  const loadProfile = () => {
    const id = profileReads.current.start()
    setProfileLoadFailed(false)
    api.get<{ fullName: string; email: string; phone: string | null; jobTitle: string | null; employeeId: string; birthDate: string; departmentName?: string | null }>('/me/profile')
      .then((data) => {
        if (!profileReads.current.isLatest(id)) return
        setDepartmentName(data.departmentName ?? '')
        setDisplayName(data.fullName)
        setEmail(data.email)
        setPhone(data.phone ?? '')
        savedContact.current = { displayName: data.fullName, email: data.email, phone: data.phone ?? '' }
        setJobTitle(data.jobTitle ?? '')
        setEmployeeId(data.employeeId)
        setBirthDate(data.birthDate)
        setProfileLoaded(true)
        // The header keeps the title from the last sign-in; an approved title change shows up here (row 67).
        const titleChange = jobTitleUpdate(getUser()?.jobTitle ?? '', data.jobTitle)
        if (titleChange) updateUser(titleChange)
      })
      .catch(() => { if (profileReads.current.isLatest(id)) setProfileLoadFailed(true) })
  }

  const loadLoginHistory = () => {
    setLoginHistoryFailed(false)
    api.get<LoginHistoryEntry[]>('/me/login-history').then(setLoginHistoryEntries).catch(() => setLoginHistoryFailed(true))
  }

  useEffect(() => {
    loadProfile()
    api.get<ActivityLogPage>(`/me/activity-logs?limit=${ACTIVITY_PAGE_SIZE}`)
      .then(page => { setActivityLogs(page.items); setActivityCursor(page.nextCursor); setActivityFirstPage({ count: page.items.length, cursor: page.nextCursor }) })
      .catch(err => setActivityError(apiErrorMessage(err, 'Could not load activity history.')))
      .finally(() => setActivityLoaded(true))
    loadLoginHistory()
  }, [])

  // The devices list and the person's change requests are only ever shown inside their own windows, so they are read when that window
  // opens (fresh each time) and not with the page: opening Profile used to make two more requests nobody was looking at yet.
  useEffect(() => {
    if (activeModal !== 'privacy' || privacyView !== 'devices') return
    let cancelled = false
    setDevicesFailed(false)
    api.get<DeviceEntry[]>('/me/devices')
      .then((list) => { if (!cancelled) setDevices(list) })
      .catch(() => { if (!cancelled) setDevicesFailed(true) })
      .finally(() => { if (!cancelled) setDevicesLoaded(true) })
    return () => { cancelled = true }
  }, [activeModal, privacyView, devicesAttempt])

  useEffect(() => {
    if (activeModal !== 'changeRequests') return
    refreshMyChangeRequests().finally(() => setMyChangeRequestsLoaded(true))
  }, [activeModal])

  // The departments: to choose from in Request a Change, and (for the administrator, who files no requests) to show names beside the
  // codes in the list of requests to decide. If that read fails the administrator's list still works, with the codes as they were sent.
  const [departments, setDepartments] = useState<DepartmentOption[] | null>(null)
  const [departmentsFailed, setDepartmentsFailed] = useState(false)
  const [departmentsAttempt, setDepartmentsAttempt] = useState(0)
  const needsDepartments = role === 'admin' ? adminView === 'changeRequests' : activeModal === 'changeRequests'
  useEffect(() => {
    if (!needsDepartments) return
    let cancelled = false
    api.get<DepartmentOption[]>('/departments/options')
      .then((list) => { if (!cancelled) { setDepartments(list); setDepartmentsFailed(false) } })
      .catch(() => { if (!cancelled) setDepartmentsFailed(true) })
    return () => { cancelled = true }
  }, [needsDepartments, departmentsAttempt])

  // A failed decision's message belongs to the list it was shown on: leaving and coming back starts clean.
  useEffect(() => { setCrReviewError('') }, [adminView])

  useEffect(() => {
    if (role !== 'admin') return
    refreshPendingChangeRequests()
  }, [role])

  const [signatureImage, setSignatureImage] = useState<string | null>(null)
  const [signatureSaving, setSignatureSaving] = useState(false)
  const [signatureError, setSignatureError] = useState('')
  const [drawMode, setDrawMode] = useState(false)
  const [hasDrawn, setHasDrawn] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const isDrawingRef = useRef(false)
  const signatureFileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (role !== 'admin') return
    let cancelled = false
    setPerformanceFailed(false)
    api.get<PerformanceStats>('/me/performance-stats')
      .then((stats) => { if (!cancelled) setPerformanceStats(stats) })
      .catch(() => { if (!cancelled) setPerformanceFailed(true) })
    return () => { cancelled = true }
  }, [role, performanceAttempt])

  /** The saved-signature read failed: the placeholder says so instead of "No signature saved". */
  const [signatureReadFailed, setSignatureReadFailed] = useState(false)
  const [signatureReadAttempt, setSignatureReadAttempt] = useState(0)

  useEffect(() => {
    if (role !== 'admin') return
    let cancelled = false
    api
      .get<{ id: string; imageUrl: string | null } | null>('/me/signature')
      .then((data) => { if (cancelled) return; setSignatureReadFailed(false); if (data) setSignatureImage(data.imageUrl) })
      .catch(() => { if (!cancelled) setSignatureReadFailed(true) })
    return () => { cancelled = true }
  }, [role, signatureReadAttempt])

  const saveSignatureImage = async (dataUrl: string) => {
    setSignatureSaving(true)
    setSignatureError('')
    try {
      const saved = await api.post<{ id: string; imageUrl: string | null }>('/me/signature', { imageDataUrl: dataUrl })
      setSignatureImage(saved.imageUrl ?? dataUrl)
    } catch (err) {
      setSignatureError(apiErrorMessage(err, 'Could not save signature. Please try again.'))
    } finally {
      setSignatureSaving(false)
    }
  }

  const [adminPrivacyView, setAdminPrivacyView] = useState<AdminPrivacyView>('list')
  const pwId = useId() // prefix for the admin password boxes, so each label can be tied to its box (phone and desktop forms both exist in the page)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwAttempted, setPwAttempted] = useState(false)
  const [pwSaved, setPwSaved] = useState(false)
  const [passwordChangedLabel, setPasswordChangedLabel] = useState('Manage your account password')
  const adminStats = performanceTiles(performanceStats)

  const adminPrivacyRows: { icon: typeof Clock; color: string; bg: string; label: string; subtitle: string; view: AdminPrivacyView }[] = [
    { icon: Lock, color: '#4299e1', bg: '#ebf8ff', label: 'Change Password', subtitle: passwordChangedLabel, view: 'password' },
    { icon: Smartphone, color: '#047857', bg: '#f0fff4', label: 'Two-Factor Authentication', subtitle: 'Required for every account', view: '2fa' },
    { icon: Clock, color: '#92400e', bg: '#fffaf0', label: 'Login History', subtitle: loginHistoryEntries[0] ? `Last active ${formatRelativeTime(loginHistoryEntries[0].time)}` : 'View recent sign-ins', view: 'history' },
  ]

  const handleLogout = () => { logout(); router.push('/login') }

  const [preciseRole, setPreciseRole] = useState<PreciseRole>('STAFF')
  const [departmentName, setDepartmentName] = useState('')
  /** True once the saved profile has come back from the server. Until then "no mobile number" would only mean "not loaded yet",
   * so the add-a-number prompt waits for this (a failed load leaves it false: better no prompt than a wrong one). */
  const [profileLoaded, setProfileLoaded] = useState(false)
  /** The profile read failed (and no newer read has answered). The Account Settings window says so instead of showing empty boxes. */
  const [profileLoadFailed, setProfileLoadFailed] = useState(false)
  const profileReads = useRef(createLatestOnly())
  const [auditTrail, setAuditTrail] = useState<AuditTrailEntry[] | null>(null)
  const [auditTrailCursor, setAuditTrailCursor] = useState<ActivityLogCursor | null>(null)
  const [auditTrailLoadingMore, setAuditTrailLoadingMore] = useState(false)
  const [auditFirstPage, setAuditFirstPage] = useState<FirstPage<ActivityLogCursor> | null>(null)
  const [auditTrailError, setAuditTrailError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncedAt, setSyncedAt] = useState<number | null>(null)
  useEffect(() => { setPreciseRole(getPreciseRole() ?? 'STAFF') }, [])
  useEffect(() => {
    if (role !== 'admin') return
    // Admins see the whole system's recorded actions here (staff only ever see their own).
    api.get<AuditTrailPage>(`/audit-trail?limit=${ADMIN_TRAIL_PAGE_SIZE}`)
      .then(page => { setAuditTrail(page.items); setAuditTrailCursor(page.nextCursor); setAuditFirstPage({ count: page.items.length, cursor: page.nextCursor }) })
      .catch(err => { setAuditTrail([]); setAuditTrailError(apiErrorMessage(err, 'Could not load the audit trail.')) })
  }, [role])
  const roleLabel = ROLE_LABEL[preciseRole]
  const roleAccessLabel = ROLE_ACCESS[preciseRole]

  const loadMoreActivityLogs = async () => {
    if (activityLoadingMore || !activityCursor) return
    setActivityLoadingMore(true)
    setActivityError('')
    try {
      const page = await api.get<ActivityLogPage>(`/me/activity-logs?limit=${ACTIVITY_PAGE_SIZE}&beforeTimestamp=${encodeURIComponent(activityCursor.timestamp)}&beforeId=${encodeURIComponent(activityCursor.id)}`)
      setActivityLogs(current => [...current, ...page.items])
      setActivityCursor(page.nextCursor)
    } catch (err) {
      setActivityError(apiErrorMessage(err, 'Could not load more activity. Please try again.'))
    } finally {
      setActivityLoadingMore(false)
    }
  }

  const loadMoreAuditTrail = async () => {
    if (auditTrailLoadingMore || !auditTrailCursor || !auditTrail) return
    setAuditTrailLoadingMore(true)
    setAuditTrailError('')
    try {
      const page = await api.get<AuditTrailPage>(`/audit-trail?limit=${ADMIN_TRAIL_PAGE_SIZE}&beforeTimestamp=${encodeURIComponent(auditTrailCursor.timestamp)}&beforeId=${encodeURIComponent(auditTrailCursor.id)}`)
      setAuditTrail(current => [...(current ?? []), ...page.items])
      setAuditTrailCursor(page.nextCursor)
    } catch (err) {
      setAuditTrailError(apiErrorMessage(err, 'Could not load more audit history. Please try again.'))
    } finally {
      setAuditTrailLoadingMore(false)
    }
  }

  /** "Show less": back to the first page and the cursor that follows it, so "Load more" carries on from there. */
  const showLessActivity = () => {
    if (!activityFirstPage || activityLoadingMore) return
    const back = showLess(activityLogs, activityFirstPage)
    setActivityLogs(back.items)
    setActivityCursor(back.cursor)
    setActivityError('')
  }

  const showLessAuditTrail = () => {
    if (!auditFirstPage || auditTrailLoadingMore || !auditTrail) return
    const back = showLess(auditTrail, auditFirstPage)
    setAuditTrail(back.items)
    setAuditTrailCursor(back.cursor)
    setAuditTrailError('')
  }

  /** "Sync Profile": re-reads profile, activity, and sign-in history from the server. */
  const syncProfile = async () => {
    setSyncing(true)
    try {
      const [profile, logs, logins] = await Promise.all([
        api.get<{ fullName: string; email: string; phone: string | null; jobTitle: string | null; employeeId: string; birthDate: string }>('/me/profile'),
        api.get<ActivityLogPage>(`/me/activity-logs?limit=${ACTIVITY_PAGE_SIZE}`),
        api.get<LoginHistoryEntry[]>('/me/login-history'),
      ])
      setDisplayName(profile.fullName)
      setEmail(profile.email)
      setPhone(profile.phone ?? '')
      savedContact.current = { displayName: profile.fullName, email: profile.email, phone: profile.phone ?? '' }
      setJobTitle(profile.jobTitle ?? '')
      setEmployeeId(profile.employeeId)
      setBirthDate(profile.birthDate)
      setProfileLoaded(true)
      setActivityLogs(logs.items)
      setActivityCursor(logs.nextCursor)
      setActivityFirstPage({ count: logs.items.length, cursor: logs.nextCursor })
      setActivityError('')
      setLoginHistoryEntries(logins)
      setSyncedAt(Date.now())
      setTimeout(() => setSyncedAt(null), 2500)
    } catch {
      // keep the current values; the button simply returns to "Sync Profile"
    } finally {
      setSyncing(false)
    }
  }

  /** "Download Data Log": the signed-in person's own log as CSV. The server reads all of it and answers ONCE; the page-by-page
   * way sent one request per 30 entries (about 160 for a busy account) and ran out of time. The file holds what the screen
   * lists, in the same plain words. */
  const downloadDataLog = async () => {
    if (dataLogBusy) return
    setDataLogStatus({ kind: 'preparing', text: DATA_LOG_PREPARING })
    try {
      const result = await api.get<ActivityLogExport>('/me/activity-logs/export', { timeoutMs: DATA_LOG_TIMEOUT_MS, maxRetries: 1 })
      const items = result.items ?? []
      const blob = new Blob([toCsv(dataLogRows(items, { employeeId, roleLabel }))], { type: 'text/csv' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = dataLogFileName(employeeId)
      a.click()
      URL.revokeObjectURL(url)
      setDataLogStatus({ kind: 'ready', text: dataLogReadyMessage(items.length, Boolean(result.truncated)) })
    } catch (err) {
      setDataLogStatus({ kind: 'error', text: apiErrorMessage(err, 'Could not download the activity log. Please try again.') })
    }
  }

  /** The line under a Download Data Log button, drawn in each place that has one. A progress or done message sits in a polite
   * live region that is always in the page (so a screen reader announces the text when it appears); a failure is an alert. */
  const dataLogStatusLine = (marginTop: number) => dataLogStatus?.kind === 'error'
    ? <p role="alert" style={{ margin: `${marginTop}px 0 0`, fontSize: 12, fontWeight: 600, lineHeight: 1.5, color: '#b42318' }}>{dataLogStatus.text}</p>
    : <p role="status" style={{ margin: dataLogStatus ? `${marginTop}px 0 0` : 0, fontSize: 12, lineHeight: 1.5, color: dataLogStatus?.kind === 'ready' ? '#047857' : '#4a5568' }}>{dataLogStatus?.text}</p>

  const handleSave = async () => {
    setSaveError('')
    // The number is optional. Anything typed must be a full PH mobile number, and is sent as +639XXXXXXXXX (the backend's
    // @IsPhoneNumber() rejects the local 09... form). It is sent only when the person changed it, and an emptied box
    // sends null, which removes the saved number (see phoneChange in lib/phone.ts).
    if (phone && !isValidPhMobile(phone)) {
      setSaveError(`Enter a 10-digit mobile number after ${PH_COUNTRY_CODE}, starting with 9 (e.g. 917 123 4567).`)
      return
    }
    // The same rule the server enforces (lib/name.ts): the name is trimmed, at most 100 characters, with no < or > or line
    // breaks. It is checked here only so the message appears at once; the server still decides.
    const nameProblem = displayNameError(displayName)
    if (nameProblem) {
      setSaveError(nameProblem)
      return
    }
    const savedName = displayName.trim()
    // A different address is not saved by this request. It is where every sign-in code goes, so a mistyped one used to lock the
    // person out. A code is emailed to it first, and only entering that code changes the address (see confirmEmailCode).
    if (emailChanged(email, savedContact.current.email)) {
      if (!isPlausibleEmail(email)) {
        setSaveError('Enter a valid email address.')
        return
      }
      await sendEmailCode()
      return
    }
    try {
      await api.patch('/me/profile', { fullName: savedName, ...phoneChange(phone, savedContact.current.phone) })
      // The server stores the name trimmed, so show and remember it that way; the address was not touched, so tidy any stray spaces.
      setDisplayName(savedName)
      setEmail(savedContact.current.email)
      setPhone(toE164(phone))
      savedContact.current = { ...savedContact.current, displayName: savedName, phone: toE164(phone) }
      updateUser({ fullName: savedName }) // so the navbar shows the new name right away
      setSaved(true)
      // Show "Saved!" briefly, then close the window (same as the password window: success message, then it closes).
      setTimeout(() => { setSaved(false); closeModal() }, 1400)
    } catch (err) {
      setSaveError(apiErrorMessage(err, 'Could not save changes. Please try again.'))
    }
  }

  /** Step 1 of a new email address: ask the server to email a code to it. Also what "Send a new code" calls. */
  const sendEmailCode = async (): Promise<boolean> => {
    setEmailBusy(true)
    try {
      const result = await api.post<{ changeToken: string; expiresMinutes: number; sentTo: string }>('/me/email-change', { email: email.trim() })
      setEmailPass({ token: result.changeToken, sentTo: result.sentTo, minutes: result.expiresMinutes })
      setEmailCode('')
      setEmailCodeError('')
      setEmailStep('code')
      return true
    } catch (err) {
      const message = apiErrorMessage(err, 'Could not send the code. Please try again.')
      // On the form the message goes under the form; on the code step (a resend) it goes under the code boxes.
      if (emailStep === 'code') setEmailCodeError(message)
      else setSaveError(message)
      return false
    } finally {
      setEmailBusy(false)
    }
  }

  /** Step 2: the code from the new inbox. The address changes only now; then whatever else was edited (name, number) is saved. */
  const confirmEmailCode = async () => {
    if (!emailPass || emailBusy) return
    if (emailCode.length !== 6) {
      setEmailCodeError('Enter the 6-digit code from the email.')
      return
    }
    setEmailBusy(true)
    setEmailCodeError('')
    try {
      await api.post('/me/email-change/confirm', { changeToken: emailPass.token, code: emailCode })
    } catch (err) {
      setEmailCodeError(apiErrorMessage(err, 'Could not confirm the code. Please try again.'))
      setEmailBusy(false)
      return
    }
    // The address is changed now, whatever happens to the rest.
    const newEmail = emailPass.sentTo
    setEmail(newEmail)
    savedContact.current = { ...savedContact.current, email: newEmail }
    updateUser({ email: newEmail })
    setEmailPass(null)
    setEmailStep('form')
    const rest = otherChanges({ name: displayName, phone }, { name: savedContact.current.displayName, phone: savedContact.current.phone })
    if (Object.keys(rest).length > 0) {
      try {
        await api.patch('/me/profile', rest)
        const savedName = displayName.trim()
        setDisplayName(savedName)
        setPhone(toE164(phone))
        savedContact.current = { displayName: savedName, email: newEmail, phone: toE164(phone) }
        updateUser({ fullName: savedName })
      } catch (err) {
        setEmailBusy(false)
        setSaveError(`Your new email address is confirmed and saved. Your other changes were not saved: ${apiErrorMessage(err, 'please try again.')}`)
        return
      }
    }
    setEmailBusy(false)
    setSaved(true)
    setTimeout(() => { setSaved(false); closeModal() }, 1400)
  }

  const showEmailCodeStep = emailStep === 'code' && emailPass !== null
  // The button says what it will do: with a new address typed, saving first sends a code.
  const saveLabel = emailChanged(email, savedContact.current.email) ? 'Send Code to New Email' : 'Save Changes'

  const closeModal = () => { setActiveModal(null); setPrivacyView('list') }

  // Closing Account Settings, by any route (the X, Escape, a click outside, or after a save), throws away unsaved edits and
  // any error. Before, the window only hid: the fields are page-level state, so a rejected address was still there when it
  // was reopened and looked like the saved one (found 5 December 2026 while testing the email change).
  const previousModal = useRef<typeof activeModal>(null)
  useEffect(() => {
    if (previousModal.current === 'account' && activeModal !== 'account') {
      setDisplayName(savedContact.current.displayName)
      setEmail(savedContact.current.email)
      setPhone(savedContact.current.phone)
      setSaveError('')
      setEmailStep('form')
      setEmailPass(null)
      setEmailCode('')
      setEmailCodeError('')
    }
    previousModal.current = activeModal
  }, [activeModal])

  // The window's keyboard behaviour (focus in, Tab kept inside, Escape, focus back): lib/useDialogFocus.ts.
  const dialogRef = useDialogFocus<HTMLDivElement>({ open: activeModal !== null, onClose: closeModal, contentKey: activeModal === 'privacy' ? `privacy:${privacyView}` : (activeModal ?? '') })

  const removeDevice = async (id: string) => {
    setDeviceRemoveError('')
    setDevices(prev => prev.filter(d => d.id !== id))
    try {
      await api.delete(`/me/devices/${id}`)
    } catch {
      setDeviceRemoveError(DEVICE_REMOVE_FAILED)
      // Out of sync: put the list back as the server has it. If that read fails too, the list says so.
      api.get<DeviceEntry[]>('/me/devices').then(setDevices).catch(() => setDevicesFailed(true))
    }
  }

  const inputStyle = { width: '100%', padding: '12px 16px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 14, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', transition: 'border-color 0.2s' }
  const focusInput = (e: React.FocusEvent<HTMLInputElement>) => { e.currentTarget.style.borderColor = '#008d46' }
  const blurInput = (e: React.FocusEvent<HTMLInputElement>) => { e.currentTarget.style.borderColor = '#e2e8f0' }

  const canvasPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    isDrawingRef.current = true
    setHasDrawn(true)
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const { x, y } = canvasPos(e)
    ctx.beginPath()
    ctx.moveTo(x, y)
  }
  const drawStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const { x, y } = canvasPos(e)
    ctx.strokeStyle = '#1f3151'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineTo(x, y)
    ctx.stroke()
  }
  const endDraw = () => { isDrawingRef.current = false }

  const openDrawPad = () => {
    setDrawMode(true)
    setHasDrawn(false)
    requestAnimationFrame(() => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
    })
  }
  const clearCanvas = () => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
    setHasDrawn(false)
  }
  const saveDrawing = () => {
    const canvas = canvasRef.current
    if (!canvas || !hasDrawn) return
    setDrawMode(false)
    void saveSignatureImage(canvas.toDataURL('image/png'))
  }

  const handleSignatureFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => void saveSignatureImage(reader.result as string)
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  const deleteSignature = async () => {
    setSignatureSaving(true)
    setSignatureError('')
    try {
      await api.delete('/me/signature')
      setSignatureImage(null)
    } catch (err) {
      setSignatureError(apiErrorMessage(err, 'Could not delete signature. Please try again.'))
    } finally {
      setSignatureSaving(false)
    }
  }

  let pwErrorMessage = ''
  if (!currentPassword || !newPassword || !confirmPassword) pwErrorMessage = '*Please fill in all fields.'
  else if (newPassword.length < 8) pwErrorMessage = '*Password must be at least 8 characters.'
  else if (newPassword !== confirmPassword) pwErrorMessage = '*New password does not match.'
  const [pwServerError, setPwServerError] = useState('')

  /** `onDone` lets mobile and desktop land somewhere different after a
   * successful update: mobile returns to the "list" sub-view (its real
   * navigation waypoint), desktop skips straight to the main profile page
   * (mirrors the same mobile-vs-desktop split as handleAdminBack/Desktop). */
  const handleUpdatePassword = async (onDone?: () => void) => {
    setPwAttempted(true)
    setPwServerError('')
    if (pwErrorMessage) return
    try {
      await api.patch('/me/security/password', { currentPassword, newPassword })
      setPwSaved(true)
      setTimeout(() => {
        setPwSaved(false)
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
        setPwAttempted(false)
        setPasswordChangedLabel('Last changed just now')
        if (onDone) onDone()
        else setAdminPrivacyView('list')
      }, 1400)
    } catch (err) {
      setPwServerError(apiErrorMessage(err, 'Could not update password. Please try again.'))
    }
  }

  const handleAdminBack = () => {
    if (adminView === 'privacy' && adminPrivacyView !== 'list') { setAdminPrivacyView('list'); return }
    if (adminView === 'signature' && drawMode) { setDrawMode(false); return }
    setAdminView(null)
    setAdminPrivacyView('list')
    setDrawMode(false)
  }

  const adminBackLabel = (adminView === 'privacy' && adminPrivacyView !== 'list') || (adminView === 'signature' && drawMode) ? 'Back' : 'Back to Profile'

  /** Desktop-only back handler. On desktop the "Privacy & Security" quick-access
   * card already lists Change Password / Two-Factor Authentication / Login History
   * directly — there's no separate "tap into the list first" step like on mobile —
   * so backing out of a sub-view should return straight to the Admin Profile page,
   * not stop at the (redundant, desktop-only-reachable-via-Back) list view. */
  const handleAdminBackDesktop = () => {
    if (adminView === 'signature' && drawMode) { setDrawMode(false); return }
    setAdminView(null)
    setAdminPrivacyView('list')
    setDrawMode(false)
  }
  const adminBackLabelDesktop = adminView === 'signature' && drawMode ? 'Back' : 'Back to Profile'

  // The Activity window shows the person's own log, or for an administrator the whole system's audit trail.
  const trailLoaded = role === 'admin' ? (auditTrail?.length ?? 0) : activityLogs.length
  const trailHasMore = Boolean(role === 'admin' ? auditTrailCursor : activityCursor)
  const trailCountLabel = `${trailLoaded}${trailHasMore ? '+ loaded' : ' total'}`
  const trailLoading = role === 'admin' ? auditTrail === null : !activityLoaded

  return (
    <div>
      {/* Mobile-native profile (phones, < sm) */}
      <div className="sm:hidden">
        {adminView ? (
          <div>
            <motion.button
              custom={0}
              variants={fadeRise}
              initial="hidden"
              animate="visible"
              onClick={handleAdminBack}
              style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#2b6cb0', fontSize: 13, fontWeight: 800, letterSpacing: '0.02em', textTransform: 'uppercase', padding: 0, minHeight: 44, marginBottom: 20 }}
            >
              <ChevronLeft size={16} /> {adminBackLabel}
            </motion.button>

            {adminView === 'signature' && (
              <>
                <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 20, padding: 20, boxShadow: '0 4px 12px rgba(0,0,0,0.05)', marginBottom: 16 }}>
                  {drawMode ? (
                    <>
                      <div style={{ fontSize: 12, fontWeight: 800, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 10, textAlign: 'center' }}>Draw your signature below</div>
                      <canvas
                        ref={canvasRef}
                        width={300}
                        height={140}
                        onPointerDown={startDraw}
                        onPointerMove={drawStroke}
                        onPointerUp={endDraw}
                        onPointerLeave={endDraw}
                        style={{ display: 'block', width: 300, height: 140, maxWidth: '100%', margin: '0 auto 14px', background: '#f8fafc', borderRadius: 14, border: '1px dashed #cbd5e0', touchAction: 'none' }}
                      />
                      <div style={{ display: 'flex', gap: 10 }}>
                        <button onClick={clearCanvas} style={{ flex: 1, padding: '13px 0', minHeight: 44, background: '#fff', color: '#1f3151', border: '1px solid #e2e8f0', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}>Clear</button>
                        <button
                          onClick={saveDrawing}
                          disabled={!hasDrawn || signatureSaving}
                          style={{ flex: 1, padding: '13px 0', minHeight: 44, background: hasDrawn ? '#008d46' : '#a0e0bc', color: '#fff', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: hasDrawn ? 'pointer' : 'not-allowed', opacity: signatureSaving ? 0.75 : 1 }}
                        >
                          {signatureSaving ? 'Saving…' : 'Save Signature'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div style={{ background: '#f1f5f9', borderRadius: 14, height: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 16, overflow: 'hidden' }}>
                        {signatureImage ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={signatureImage} alt="Saved signature" style={{ maxWidth: '85%', maxHeight: '85%', objectFit: 'contain' }} />
                        ) : (
                          <SignaturePlaceholder failed={signatureReadFailed} onRetry={() => setSignatureReadAttempt(n => n + 1)} />
                        )}
                      </div>
                      {signatureError && (
                        <p style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginTop: -8, marginBottom: 12, textAlign: 'center' }}>{signatureError}</p>
                      )}
                      <div style={{ display: 'flex', gap: 10, marginBottom: signatureImage ? 10 : 0 }}>
                        <button onClick={openDrawPad} disabled={signatureSaving} style={{ flex: 1, padding: '13px 0', minHeight: 44, background: '#fff', color: '#1f3151', border: '1px solid #e2e8f0', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}>{signatureImage ? 'Redraw' : 'Draw'}</button>
                        <button onClick={() => signatureFileRef.current?.click()} disabled={signatureSaving} style={{ flex: 1, padding: '13px 0', minHeight: 44, background: '#2b6cb0', color: '#fff', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}>{signatureSaving ? 'Saving…' : signatureImage ? 'Replace' : 'Upload'}</button>
                        <input ref={signatureFileRef} type="file" accept="image/png" style={{ display: 'none' }} onChange={handleSignatureFile} />
                      </div>
                      {signatureImage && (
                        <button onClick={deleteSignature} disabled={signatureSaving} style={{ width: '100%', padding: '13px 0', minHeight: 44, background: '#fff5f5', color: '#b42318', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}>Delete Signature</button>
                      )}
                    </>
                  )}
                </motion.div>

                <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ display: 'flex', gap: 10, background: '#fffaf0', border: '1px solid #feebc8', borderRadius: 14, padding: 14 }}>
                  <Info size={16} color="#dd8b3a" strokeWidth={2} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#92400e', lineHeight: 1.5, textTransform: 'uppercase', letterSpacing: '0.01em' }}>
                    Your signature will be applied automatically to all approved medical clearance
                  </span>
                </motion.div>
              </>
            )}

            {adminView === 'privacy' && adminPrivacyView === 'list' && (
              <div>
                {adminPrivacyRows.map((row, i) => (
                  <motion.button
                    key={row.label}
                    custom={i + 1}
                    variants={fadeRise}
                    initial="hidden"
                    animate="visible"
                    onClick={() => setAdminPrivacyView(row.view)}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, background: '#fff', borderRadius: 16, padding: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 12, border: 'none', cursor: 'pointer' }}
                  >
                    <div style={{ width: 38, height: 38, borderRadius: 10, background: row.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <row.icon size={18} color={row.color} />
                    </div>
                    <div style={{ flex: 1, textAlign: 'left' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: '#1f3151' }}>{row.label}</div>
                      <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{row.subtitle}</div>
                    </div>
                    <ChevronRight size={18} color="#cbd5e0" />
                  </motion.button>
                ))}
                {[
                  { icon: Smartphone, color: '#047857', bg: '#f0fff4', label: 'Signed-in Devices', subtitle: 'Browsers you have signed in from', view: 'devices' as const },
                ].map((row, i) => (
                  <motion.button
                    key={row.label}
                    custom={adminPrivacyRows.length + i + 1}
                    variants={fadeRise}
                    initial="hidden"
                    animate="visible"
                    onClick={() => { setActiveModal('privacy'); setPrivacyView(row.view) }}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, background: '#fff', borderRadius: 16, padding: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 12, border: 'none', cursor: 'pointer' }}
                  >
                    <div style={{ width: 38, height: 38, borderRadius: 10, background: row.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <row.icon size={18} color={row.color} />
                    </div>
                    <div style={{ flex: 1, textAlign: 'left' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: '#1f3151' }}>{row.label}</div>
                      <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{row.subtitle}</div>
                    </div>
                    <ChevronRight size={18} color="#cbd5e0" />
                  </motion.button>
                ))}
              </div>
            )}

            {adminView === 'privacy' && adminPrivacyView === 'password' && (
              <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 20, padding: 20, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 20 }}>
                  Update the password used to sign in to your Admin account.
                </p>
                {[
                  { id: `${pwId}-phone-current`, label: 'Current Password', value: currentPassword, onChange: setCurrentPassword },
                  { id: `${pwId}-phone-new`, label: 'New Password', value: newPassword, onChange: setNewPassword },
                  { id: `${pwId}-phone-confirm`, label: 'Confirm New Password', value: confirmPassword, onChange: setConfirmPassword },
                ].map(f => (
                  <div key={f.label} style={{ marginBottom: 16 }}>
                    <label htmlFor={f.id} style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>{f.label}</label>
                    <input
                      id={f.id}
                      type="password"
                      value={f.value}
                      onChange={e => f.onChange(e.target.value)}
                      placeholder="••••••••"
                      className={formInputClass}
                      style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 14, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', boxSizing: 'border-box', background: '#f8fafc' }}
                    />
                  </div>
                ))}
                {pwAttempted && pwErrorMessage && (
                  <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 16 }}>
                    {pwErrorMessage}
                  </motion.p>
                )}
                {pwAttempted && !pwErrorMessage && pwServerError && (
                  <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 16 }}>
                    {pwServerError}
                  </motion.p>
                )}
                <button
                  onClick={() => handleUpdatePassword()}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                >
                  <AnimatePresence mode="wait">
                    {pwSaved
                      ? <motion.span key="saved" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Check size={15} /> Password Updated!</motion.span>
                      : <motion.span key="save" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>Update Password</motion.span>
                    }
                  </AnimatePresence>
                </button>
              </motion.div>
            )}

            {adminView === 'privacy' && adminPrivacyView === '2fa' && (
              <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 20, padding: 20, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                <TwoFactorRequiredNote email={email} />
              </motion.div>
            )}

            {adminView === 'privacy' && adminPrivacyView === 'history' && (
              <div>
                <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 16 }}>
                  Recent sign-ins to your Admin account.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {loginHistoryEntries.map((entry, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#fff', borderRadius: 16, padding: 14, boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                      <div style={{ width: 36, height: 36, borderRadius: 10, background: entry.current ? '#e6f9ee' : '#f8fafc', border: entry.current ? 'none' : '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <Clock size={16} color={entry.current ? '#008d46' : '#718096'} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: '#1f3151' }}>{entry.device}</div>
                        <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{entry.ip ?? 'Unknown IP'} • {formatRelativeTime(entry.time)}</div>
                      </div>
                      {entry.current && (
                        <span style={{ fontSize: 12, fontWeight: 800, color: '#047857', background: '#e6f9ee', borderRadius: 999, padding: '4px 8px', textTransform: 'uppercase', flexShrink: 0, whiteSpace: 'nowrap' }}>Current</span>
                      )}
                    </div>
                  ))}
                  {loginHistoryFailed && <ReadFailedNotice message="Your sign-in history could not be loaded." onRetry={loadLoginHistory} />}
                  {loginHistoryEntries.length === 0 && !loginHistoryFailed && (
                    <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 12, padding: '20px 0' }}>No sign-ins recorded yet.</div>
                  )}
                </div>
              </div>
            )}

            {adminView === 'changeRequests' && (
              <div>
                <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 16 }}>
                  Staff-submitted requests to change a field that isn't self-service editable.
                </p>
                {pendingChangeRequestsFailed && <ReadFailedNotice message="The pending requests could not be loaded." onRetry={() => { void refreshPendingChangeRequests() }} />}
                {crReviewError && <ReviewFailedNotice message={crReviewError} />}
                {pendingChangeRequests.length === 0 && !pendingChangeRequestsFailed && (
                  <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 12, padding: '20px 0' }}>No pending requests.</div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {pendingChangeRequests.map(cr => {
                    const fieldLabel = EDITABLE_FIELDS.find(f => f.value === cr.fieldName)?.label ?? cr.fieldName
                    const reviewing = crReviewingId === cr.id
                    return (
                      <div key={cr.id} style={{ background: '#fff', borderRadius: 16, padding: 14, boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                        <div style={{ fontSize: 13, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', marginBottom: 2 }}>{cr.employee?.fullName}</div>
                        <div style={{ fontSize: 12, color: '#5f6b7d', marginBottom: 8 }}>{cr.employee?.employeeId} • {fieldLabel}</div>
                        <div style={{ fontSize: 12, color: '#1f3151', marginBottom: 4 }}>{displayChangeValue(cr.fieldName, cr.currentValue, departments)} → <strong>{displayChangeValue(cr.fieldName, cr.requestedValue, departments)}</strong></div>
                        <div style={{ fontSize: 12, color: '#5f6b7d', marginBottom: 12 }}>&ldquo;{cr.reason}&rdquo;</div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            onClick={() => handleRejectChangeRequest(cr.id)}
                            disabled={reviewing}
                            style={{ flex: 1, padding: '10px 0', minHeight: 44, background: '#fff5f5', color: '#b42318', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', cursor: reviewing ? 'default' : 'pointer', opacity: reviewing ? 0.6 : 1 }}
                          >
                            Reject
                          </button>
                          <button
                            onClick={() => handleApproveChangeRequest(cr.id)}
                            disabled={reviewing}
                            style={{ flex: 1, padding: '10px 0', minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', cursor: reviewing ? 'default' : 'pointer', opacity: reviewing ? 0.6 : 1 }}
                          >
                            {reviewing ? 'Saving…' : 'Approve'}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
        <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 20, padding: '28px 20px', boxShadow: '0 4px 12px rgba(0,0,0,0.05)', marginBottom: 16, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ width: 72, height: 72, borderRadius: 20, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
            <User size={36} color="#a0aec0" />
          </div>
          {role === 'admin' ? (
            <>
              <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 16, fontWeight: 800, color: '#1f3151', marginBottom: 4, textAlign: 'center' }}>{displayName}</div>
              <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 600, marginBottom: 20, textAlign: 'center' }}>{jobTitle}</div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', width: '100%', gap: 8, marginBottom: 20 }}>
                {adminStats.map(s => (
                  <div key={s.label} style={{ textAlign: 'center' }}>
                    <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 18, fontWeight: 800, color: s.color, marginBottom: 4 }}>{s.value}</div>
                    <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{s.label}</div>
                  </div>
                ))}
              </div>
              {performanceFailed && <ReadFailedNotice message="Your review totals could not be loaded." onRetry={() => setPerformanceAttempt((n) => n + 1)} />}
            </>
          ) : (
            <>
              <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 16, fontWeight: 800, color: '#1f3151', marginBottom: 8 }}>{displayName}</div>
              <span style={{ background: '#e6f9ee', color: '#047857', borderRadius: 999, padding: '5px 14px', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: 20 }}>{jobTitle}</span>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', width: '100%', gap: 8, marginBottom: 20 }}>
                {[{ label: 'Birthday', value: formatBirthDate(birthDate) }, { label: 'Age', value: calculateAge(birthDate) }, { label: 'Staff ID', value: employeeId }].map(f => (
                  <div key={f.label} style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }}>{f.label}</div>
                    <div style={{ fontSize: 12, fontWeight: 800, color: '#1f3151' }}>{f.value}</div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Where reminders go: the same email, mobile number and department the desktop card shows. The phone card used to show only
              the name, job and birthday, so nobody could see which number or email their reminders were going to. */}
          <dl style={{ width: '100%', margin: '0 0 20px', padding: '16px 0 0', borderTop: '1px solid #eef1f5', display: 'grid', gap: 12 }}>
            {[
              ...(role === 'admin' ? [] : [{ label: 'Department', value: departmentName || '—' }]),
              { label: 'Email', value: email || '—' },
              { label: 'Mobile', value: phone || 'Not set' },
            ].map(f => (
              <div key={f.label} style={{ display: 'grid', gridTemplateColumns: '84px minmax(0, 1fr)', gap: 10, alignItems: 'baseline' }}>
                <dt style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{f.label}</dt>
                <dd style={{ margin: 0, fontSize: 13, fontWeight: 800, color: '#1f3151', lineHeight: 1.35, overflowWrap: 'anywhere' }}>{f.value}</dd>
              </div>
            ))}
          </dl>

          {needsMobilePrompt(role, phone, profileLoaded) && (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10, background: '#fffaf0', border: '1px solid #feebc8', borderRadius: 14, padding: 14, marginBottom: 20 }}>
              <div style={{ display: 'flex', gap: 10 }}>
                <Info size={16} color="#dd8b3a" strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
                <span style={{ fontSize: 12, fontWeight: 700, color: '#92400e', lineHeight: 1.5 }}>{NO_NUMBER_PROMPT}</span>
              </div>
              <button
                onClick={() => setActiveModal('account')}
                style={{ width: '100%', padding: '13px 0', minHeight: 44, background: '#fff', color: '#92400e', border: '1px solid #feebc8', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}
              >
                Add number
              </button>
            </div>
          )}

          <button
            onClick={handleLogout}
            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '13px 0', minHeight: 44, background: '#fff5f5', color: '#b42318', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}
          >
            <LogOut size={14} strokeWidth={2.5} /> Logout From Session
          </button>
        </motion.div>

        {role === 'admin' && (
          <div style={{ fontSize: 12, fontWeight: 800, color: '#5f6b7d', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 10, marginLeft: 4 }}>Management</div>
        )}

        {(role === 'admin' ? adminMenuRows : mobileMenuRows).map((row, i) => (
          <motion.button
            key={row.label}
            custom={i + 1}
            variants={fadeRise}
            initial="hidden"
            animate="visible"
            onClick={() => (row.view ? setAdminView(row.view) : row.action === 'download' ? void downloadDataLog() : row.modalKey && setActiveModal(row.modalKey))}
            disabled={row.action === 'download' && (activityLogs.length === 0 || dataLogBusy)}
            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, background: '#fff', borderRadius: 16, padding: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 12, border: 'none', cursor: row.action === 'download' && dataLogBusy ? 'wait' : 'pointer', opacity: row.action === 'download' && (activityLogs.length === 0 || dataLogBusy) ? 0.6 : 1 }}
          >
            <div style={{ width: 38, height: 38, borderRadius: 10, background: row.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <row.icon size={18} color={row.color} />
            </div>
            <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: '#1f3151', letterSpacing: '0.02em', textTransform: 'uppercase', textAlign: 'left' }}>{row.action === 'download' && dataLogBusy ? 'Preparing…' : row.label}</span>
            {row.action ? null : <ChevronRight size={18} color="#cbd5e0" />}
          </motion.button>
        ))}

        <motion.button
          custom={(role === 'admin' ? adminMenuRows : mobileMenuRows).length + 1}
          variants={fadeRise}
          initial="hidden"
          animate="visible"
          onClick={syncProfile}
          disabled={syncing}
          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, background: '#fff', borderRadius: 16, padding: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 12, border: 'none', cursor: syncing ? 'default' : 'pointer' }}
        >
          <div style={{ width: 38, height: 38, borderRadius: 10, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <RefreshCw size={18} color="#5f6b7d" aria-hidden="true" style={{ transition: 'transform 0.6s', transform: syncing ? 'rotate(360deg)' : 'none' }} />
          </div>
          <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: '#1f3151', letterSpacing: '0.02em', textTransform: 'uppercase', textAlign: 'left' }}>{syncing ? 'Syncing…' : syncedAt ? 'Synced' : 'Sync Profile'}</span>
        </motion.button>

        {role === 'admin' && !activeModal && activityError && (
          <p role="alert" style={{ fontSize: 12, fontWeight: 700, color: '#b42318', margin: '0 4px 12px' }}>{activityError}</p>
        )}
        {role === 'admin' && !activeModal && <div style={{ margin: '0 4px 12px' }}>{dataLogStatusLine(0)}</div>}

          </>
        )}
      </div>

      {/* Tablet / desktop profile */}
      <div className="hidden sm:block">
        {role === 'admin' && adminView ? (
            <>
              <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible" style={{ marginBottom: 24 }}>
                <button
                  onClick={handleAdminBackDesktop}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#2b6cb0', fontSize: 13, fontWeight: 800, letterSpacing: '0.02em', textTransform: 'uppercase', padding: 0, minHeight: 44 }}
                >
                  <ChevronLeft size={16} /> {adminBackLabelDesktop}
                </button>
              </motion.div>

              <div className="flex flex-col lg:flex-row gap-6" style={{ alignItems: 'flex-start' }}>
                <div className="w-full lg:w-[340px] lg:flex-shrink-0 flex flex-col gap-6">
                  <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, overflow: 'hidden', boxShadow: '0 4px 12px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column' }}>
                    <div style={{ height: 100, background: 'linear-gradient(135deg, #1f3151 0%, #1c4b6e 100%)' }} />
                    <div style={{ padding: '0 24px 32px', display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: -42 }}>
                      <div style={{ width: 84, height: 84, borderRadius: '50%', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif', fontWeight: 800, fontSize: 28, color: '#1f3151', border: '5px solid #fff', marginBottom: 16 }}>{getInitials(displayName)}</div>
                      <div style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 800, fontSize: 20, color: '#1f3151', textAlign: 'center' }}>{displayName}</div>
                      <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#2b6cb0', margin: '6px 0 8px', textAlign: 'center' }}>{jobTitle}</div>
                      <div style={{ fontSize: 13, color: '#5f6b7d', textAlign: 'center', marginBottom: 32 }}>{employeeId}</div>
                      <motion.button onClick={handleLogout} whileHover={{ filter: 'brightness(0.95)', y: -1 }} whileTap={{ scale: 0.98 }}
                        style={{ width: '100%', padding: '14px 0', background: '#fff5f5', color: '#b42318', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', cursor: 'pointer' }}
                      >LOGOUT FROM SESSION</motion.button>
                    </div>
                  </motion.div>

                  <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: '32px 28px', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <Activity size={20} color="#2b6cb0" />
                        <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#1f3151' }}>PERFORMANCE<br/>OVERVIEW</span>
                      </div>
                      <span style={{ color: '#5f6b7d', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', textAlign: 'right', lineHeight: 1.3 }}>ALL<br/>TIME</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                      {adminStats.map(s => (
                        <div key={s.label} style={{ textAlign: 'center' }}>
                          <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: s.color, marginBottom: 4 }}>{s.value}</div>
                          <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{s.label}</div>
                        </div>
                      ))}
                    </div>
                    {performanceFailed && <ReadFailedNotice message="Your review totals could not be loaded." onRetry={() => setPerformanceAttempt((n) => n + 1)} />}
                  </motion.div>
                </div>

                <div className="w-full lg:flex-1 flex flex-col gap-6">
              {adminView === 'signature' && (
                <>
                  <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ marginBottom: 24 }}>
                    <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 24, fontWeight: 800, color: '#1f3151', marginBottom: 4 }}>Digital Signature</h1>
                  </motion.div>

                  <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: 32, boxShadow: '0 4px 12px rgba(0,0,0,0.05)', marginBottom: 24 }}>
                    {drawMode ? (
                      <>
                        <div style={{ fontSize: 12, fontWeight: 800, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 14, textAlign: 'center' }}>Draw your signature below</div>
                        <canvas
                          ref={canvasRef}
                          width={480}
                          height={200}
                          onPointerDown={startDraw}
                          onPointerMove={drawStroke}
                          onPointerUp={endDraw}
                          onPointerLeave={endDraw}
                          style={{ display: 'block', width: '100%', maxWidth: 480, height: 200, margin: '0 auto 20px', background: '#f8fafc', borderRadius: 16, border: '1px dashed #cbd5e0', touchAction: 'none' }}
                        />
                        <div style={{ display: 'flex', gap: 12, maxWidth: 320, margin: '0 auto' }}>
                          <button onClick={clearCanvas} style={{ flex: 1, padding: '13px 0', minHeight: 44, background: '#fff', color: '#1f3151', border: '1px solid #e2e8f0', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}>Clear</button>
                          <button
                            onClick={saveDrawing}
                            disabled={!hasDrawn || signatureSaving}
                            style={{ flex: 1, padding: '13px 0', minHeight: 44, background: hasDrawn ? '#008d46' : '#a0e0bc', color: '#fff', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: hasDrawn ? 'pointer' : 'not-allowed', opacity: signatureSaving ? 0.75 : 1 }}
                          >
                            {signatureSaving ? 'Saving…' : 'Save Signature'}
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ background: '#f1f5f9', borderRadius: 16, height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20, overflow: 'hidden' }}>
                          {signatureImage ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={signatureImage} alt="Saved signature" style={{ maxWidth: '85%', maxHeight: '85%', objectFit: 'contain' }} />
                          ) : (
                            <SignaturePlaceholder failed={signatureReadFailed} onRetry={() => setSignatureReadAttempt(n => n + 1)} />
                          )}
                        </div>
                        {signatureError && (
                          <p style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginTop: -10, marginBottom: 14, textAlign: 'center' }}>{signatureError}</p>
                        )}
                        <div style={{ display: 'flex', gap: 12, maxWidth: 320, margin: signatureImage ? '0 auto 12px' : '0 auto' }}>
                          <button onClick={openDrawPad} disabled={signatureSaving} style={{ flex: 1, padding: '13px 0', minHeight: 44, background: '#fff', color: '#1f3151', border: '1px solid #e2e8f0', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}>{signatureImage ? 'Redraw' : 'Draw'}</button>
                          <button onClick={() => signatureFileRef.current?.click()} disabled={signatureSaving} style={{ flex: 1, padding: '13px 0', minHeight: 44, background: '#2b6cb0', color: '#fff', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}>{signatureSaving ? 'Saving…' : signatureImage ? 'Replace' : 'Upload'}</button>
                          <input ref={signatureFileRef} type="file" accept="image/png" style={{ display: 'none' }} onChange={handleSignatureFile} />
                        </div>
                        {signatureImage && (
                          <div style={{ maxWidth: 320, margin: '0 auto' }}>
                            <button onClick={deleteSignature} disabled={signatureSaving} style={{ width: '100%', padding: '13px 0', minHeight: 44, background: '#fff5f5', color: '#b42318', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}>Delete Signature</button>
                          </div>
                        )}
                      </>
                    )}
                  </motion.div>

                  <motion.div custom={3} variants={fadeRise} initial="hidden" animate="visible" style={{ display: 'flex', gap: 12, background: '#fffaf0', border: '1px solid #feebc8', borderRadius: 16, padding: 18 }}>
                    <Info size={18} color="#dd8b3a" strokeWidth={2} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#92400e', lineHeight: 1.6, textTransform: 'uppercase', letterSpacing: '0.01em' }}>
                      Your signature will be applied automatically to all approved medical clearance
                    </span>
                  </motion.div>
                </>
              )}

              {adminView === 'privacy' && (
                <>
                  <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ marginBottom: 24 }}>
                    <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 24, fontWeight: 800, color: '#1f3151', marginBottom: 4 }}>
                      {adminPrivacyView === 'list' ? 'Privacy & Security' : adminPrivacyRows.find(r => r.view === adminPrivacyView)?.label}
                    </h1>
                    {adminPrivacyView === 'list' && <p style={{ fontSize: 13, color: '#5f6b7d', margin: 0 }}>Manage sign-in credentials, verification, and session history for your Admin account.</p>}
                  </motion.div>

                  {adminPrivacyView === 'list' && (
                    <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: '8px 32px', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                      {adminPrivacyRows.map((row, i) => (
                        <button
                          key={row.label}
                          onClick={() => setAdminPrivacyView(row.view)}
                          className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-5"
                          style={{ width: '100%', padding: '20px 0', background: 'none', border: 'none', borderTop: i > 0 ? '1px solid #e2e8f0' : 'none', cursor: 'pointer', textAlign: 'left' }}
                        >
                          <div style={{ width: 44, height: 44, borderRadius: 12, background: row.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <row.icon size={20} color={row.color} strokeWidth={1.5} />
                          </div>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 14, fontWeight: 800, color: '#1f3151', marginBottom: 4 }}>{row.label}</div>
                            <div style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.5 }}>{row.subtitle}</div>
                          </div>
                          <ChevronRight size={18} color="#cbd5e0" style={{ flexShrink: 0 }} />
                        </button>
                      ))}
                    </motion.div>
                  )}

                  {adminPrivacyView === 'password' && (
                    <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: 32, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                      <p style={{ fontSize: 13, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 24 }}>
                        Update the password used to sign in to your Admin account.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5" style={{ marginBottom: 20 }}>
                        {[
                          { id: `${pwId}-desk-current`, label: 'Current Password', value: currentPassword, onChange: setCurrentPassword },
                          { id: `${pwId}-desk-new`, label: 'New Password', value: newPassword, onChange: setNewPassword },
                        ].map(f => (
                          <div key={f.label}>
                            <label htmlFor={f.id} style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 8 }}>{f.label}</label>
                            <input id={f.id} type="password" value={f.value} onChange={e => f.onChange(e.target.value)} placeholder="••••••••" className={formInputClass} style={inputStyle} onFocus={focusInput} onBlur={blurInput} />
                          </div>
                        ))}
                      </div>
                      <div style={{ marginBottom: 24, maxWidth: 320 }}>
                        <label htmlFor={`${pwId}-desk-confirm`} style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 8 }}>Confirm New Password</label>
                        <input id={`${pwId}-desk-confirm`} type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} placeholder="••••••••" className={formInputClass} style={inputStyle} onFocus={focusInput} onBlur={blurInput} />
                      </div>
                      {pwAttempted && pwErrorMessage && (
                        <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 20 }}>
                          {pwErrorMessage}
                        </motion.p>
                      )}
                      {pwAttempted && !pwErrorMessage && pwServerError && (
                        <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 20 }}>
                          {pwServerError}
                        </motion.p>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <motion.button onClick={() => handleUpdatePassword(() => { setAdminView(null); setAdminPrivacyView('list') })} whileHover={{ filter: 'brightness(1.1)', y: -1 }} whileTap={{ scale: 0.97 }}
                          style={{ background: '#008541', color: '#fff', border: 'none', borderRadius: 999, padding: '12px 24px', minHeight: 44, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', cursor: 'pointer', minWidth: 180, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                        >
                          <AnimatePresence mode="wait">
                            {pwSaved
                              ? <motion.span key="saved" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Check size={16} /> PASSWORD UPDATED!</motion.span>
                              : <motion.span key="save" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>UPDATE PASSWORD</motion.span>
                            }
                          </AnimatePresence>
                        </motion.button>
                      </div>
                    </motion.div>
                  )}

                  {adminPrivacyView === '2fa' && (
                    <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: 32, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                      <TwoFactorRequiredNote email={email} large />
                    </motion.div>
                  )}

                  {adminPrivacyView === 'history' && (
                    <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: 32, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                      <p style={{ fontSize: 13, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 20 }}>
                        Recent sign-ins to your Admin account.
                      </p>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        {loginHistoryEntries.map((entry, i) => (
                          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 14, background: '#f8fafc', borderRadius: 14, padding: 16 }}>
                            <div style={{ width: 40, height: 40, borderRadius: 10, background: entry.current ? '#e6f9ee' : '#fff', border: entry.current ? 'none' : '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                              <Clock size={18} color={entry.current ? '#008d46' : '#718096'} />
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 700, color: '#1f3151' }}>{entry.device}</div>
                              <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{entry.ip ?? 'Unknown IP'} • {formatRelativeTime(entry.time)}</div>
                            </div>
                            {entry.current && (
                              <span style={{ fontSize: 12, fontWeight: 800, color: '#047857', background: '#e6f9ee', borderRadius: 999, padding: '5px 10px', textTransform: 'uppercase', flexShrink: 0, whiteSpace: 'nowrap' }}>Current</span>
                            )}
                          </div>
                        ))}
                        {loginHistoryFailed && <ReadFailedNotice message="Your sign-in history could not be loaded." onRetry={loadLoginHistory} />}
                        {loginHistoryEntries.length === 0 && !loginHistoryFailed && (
                          <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 12, padding: '20px 0' }}>No sign-ins recorded yet.</div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </>
              )}

              {adminView === 'changeRequests' && (
                <>
                  <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ marginBottom: 24 }}>
                    <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 24, fontWeight: 800, color: '#1f3151', marginBottom: 4 }}>Change Requests</h1>
                    <p style={{ fontSize: 13, color: '#5f6b7d', margin: 0 }}>Staff-submitted requests to change a field that isn&apos;t self-service editable.</p>
                  </motion.div>

                  <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: 32, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                    {pendingChangeRequestsFailed && <ReadFailedNotice message="The pending requests could not be loaded." onRetry={() => { void refreshPendingChangeRequests() }} />}
                    {crReviewError && <ReviewFailedNotice message={crReviewError} />}
                    {pendingChangeRequests.length === 0 && !pendingChangeRequestsFailed && (
                      <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 14, padding: '40px 0' }}>No pending requests.</div>
                    )}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {pendingChangeRequests.map(cr => {
                        const fieldLabel = EDITABLE_FIELDS.find(f => f.value === cr.fieldName)?.label ?? cr.fieldName
                        const reviewing = crReviewingId === cr.id
                        return (
                          <div key={cr.id} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: 16, borderRadius: 16, background: '#f8fafc' }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 15, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', marginBottom: 4 }}>{cr.employee?.fullName}</div>
                              <div style={{ fontSize: 12, color: '#5f6b7d', marginBottom: 8 }}>{cr.employee?.employeeId} • {fieldLabel}</div>
                              <div style={{ fontSize: 13, color: '#1f3151', marginBottom: 4 }}>{displayChangeValue(cr.fieldName, cr.currentValue, departments)} → <strong>{displayChangeValue(cr.fieldName, cr.requestedValue, departments)}</strong></div>
                              <div style={{ fontSize: 12, color: '#5f6b7d' }}>&ldquo;{cr.reason}&rdquo;</div>
                            </div>
                            <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                              <button
                                onClick={() => handleRejectChangeRequest(cr.id)}
                                disabled={reviewing}
                                style={{ padding: '10px 20px', minHeight: 44, background: '#fff5f5', color: '#b42318', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', cursor: reviewing ? 'default' : 'pointer', opacity: reviewing ? 0.6 : 1 }}
                              >
                                Reject
                              </button>
                              <button
                                onClick={() => handleApproveChangeRequest(cr.id)}
                                disabled={reviewing}
                                style={{ padding: '10px 20px', minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 999, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', cursor: reviewing ? 'default' : 'pointer', opacity: reviewing ? 0.6 : 1 }}
                              >
                                {reviewing ? 'Saving…' : 'Approve'}
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </motion.div>
                </>
              )}
                </div>
              </div>
            </>
        ) : (
        <div className="sm:-mx-6 sm:-mt-6 lg:-mx-12 lg:-mt-12 sm:px-6 lg:px-[4vw]" style={{ paddingTop: 'clamp(0px, 2.3vw, 44px)', fontFamily: 'Poppins,sans-serif' }}>
          {/* Layout from the Profile mockup (4vw margins, 1.8fr/1fr profile + security row). Where the mockup
              names protections the system doesn't have (consent tracking, an encryption key ID, a SHA-256
              ledger, cryptographic signing), the same spot states what is actually true instead. */}
          <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible"
            style={{ background: '#fff', borderRadius: 18, border: '1px solid #e5e9f0', padding: '26px 30px' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, height: 28, padding: '0 16px 0 12px', borderRadius: 999, background: '#f5e4ff', color: '#59197a', fontSize: 12, fontWeight: 600 }}>
              <ShieldCheck size={14} strokeWidth={2.4} aria-hidden="true" /> Profile &amp; Privacy Governance
            </span>
            <h1 style={{ fontSize: 22, fontWeight: 700, color: '#111827', lineHeight: 1.3, margin: '16px 0 0' }}>User Account Profile &amp; Data Protection</h1>
            <p style={{ fontSize: 13, color: '#5e6d85', lineHeight: 1.5, margin: '4px 0 0' }}>{role === 'admin' ? 'Manage your profile identity, role-based access, sign-in security, and review the system’s RA 10173 data-privacy audit trail.' : 'Manage your profile identity, role-based access, sign-in security, and review your RA 10173 data-privacy audit trail.'}</p>
          </motion.div>

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)] gap-6" style={{ marginTop: 24 }}>
            {/* Profile card */}
            <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', padding: 24 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 18 }}>
                <div style={{ width: 70, height: 70, borderRadius: 12, background: '#e6f4ea', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 700, color: '#004b2b', flexShrink: 0 }}>{getInitials(displayName)}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: '#111827', lineHeight: 1.3 }}>{displayName || '—'}</div>
                  <div style={{ fontSize: 13, color: '#5f6b7d', marginTop: 2 }}>{[jobTitle, departmentName].filter(Boolean).join(' • ') || '—'}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#5f6b7d', marginTop: 4 }}>
                    <IdCard size={14} aria-hidden="true" /> ID: {employeeId || '—'}
                  </div>
                </div>
                <button onClick={syncProfile} disabled={syncing}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 40, padding: '0 16px', background: '#f7f9fc', border: '1px solid #e2e8f0', borderRadius: 8, color: '#374151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: syncing ? 'default' : 'pointer', flexShrink: 0 }}
                >
                  <RefreshCw size={15} aria-hidden="true" style={{ transition: 'transform 0.6s', transform: syncing ? 'rotate(360deg)' : 'none' }} />
                  {syncing ? 'Syncing…' : syncedAt ? 'Synced' : 'Sync Profile'}
                </button>
              </div>

              <div style={{ height: 1, background: '#eef1f5', margin: '20px 0' }} />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { label: 'Department / Unit Assignment', value: departmentName || '—', screenedOnly: true },
                  { label: 'Official Email Address', value: email || '—' },
                  { label: 'Contact Number', value: phone || 'Not set', prompt: needsMobilePrompt(role, phone, profileLoaded) },
                  { label: 'APE Schedule', value: birthDate ? `Birth month · ${new Date(birthDate).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })}` : '—', screenedOnly: true },
                // An administrator belongs to no department and has no annual exam of their own.
                ].filter(tile => role !== 'admin' || !tile.screenedOnly).map(tile => (
                  <div key={tile.label} style={{ background: '#f7f9fc', border: '1px solid #e5e9f0', borderRadius: 12, padding: '14px 16px', minWidth: 0 }}>
                    <div style={{ fontSize: 11, fontWeight: 500, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{tile.label}</div>
                    <div title={tile.value} style={{ fontSize: 15, fontWeight: 700, color: '#111827', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tile.value}</div>
                    {tile.prompt && (
                      <>
                        <div style={{ fontSize: 12, color: '#92400e', lineHeight: 1.45, marginTop: 6 }}>{NO_NUMBER_PROMPT}</div>
                        <button onClick={() => setActiveModal('account')}
                          style={{ display: 'inline-flex', alignItems: 'center', height: 38, padding: '0 14px', marginTop: 8, background: '#fff', border: '1px solid #feebc8', borderRadius: 8, color: '#92400e', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                        >
                          Add number
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>

              <div style={{ height: 1, background: '#eef1f5', margin: '20px 0 14px' }} />

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#5f6b7d' }}>
                <Clock size={15} color="#c27803" aria-hidden="true" />
                <span>Last Active Login: <strong style={{ color: '#111827', fontWeight: 600 }}>{loginHistoryEntries[0] ? `${formatRelativeTime(loginHistoryEntries[0].time)} (${loginHistoryEntries[0].device})` : '—'}</strong></span>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
                <button onClick={() => setActiveModal('password')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 14px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, color: '#374151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                >
                  <KeyRound size={15} aria-hidden="true" /> Change Password
                </button>
                <button onClick={downloadDataLog} disabled={activityLogs.length === 0 || dataLogBusy}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 14px', background: '#f5e4ff', border: '1px solid #e2c6f7', borderRadius: 8, color: '#59197a', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: dataLogBusy ? 'wait' : activityLogs.length === 0 ? 'default' : 'pointer', opacity: activityLogs.length === 0 || dataLogBusy ? 0.6 : 1 }}
                >
                  <Download size={15} aria-hidden="true" /> {dataLogBusy ? 'Preparing…' : 'Download Data Log'}
                </button>
              </div>
              {dataLogStatusLine(12)}
            </motion.div>

            {/* Security controls */}
            <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', padding: 24, display: 'flex', flexDirection: 'column' }}>
              <h2 style={{ fontSize: 17, fontWeight: 700, color: '#111827', margin: 0 }}>Security Controls</h2>
              <div style={{ height: 1, background: '#eef1f5', margin: '16px 0 18px' }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <button onClick={() => setActiveModal('2fa')} aria-label="Two-factor authentication: required for every account. Show details."
                  style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px', borderRadius: 12, textAlign: 'left', cursor: 'pointer', fontFamily: 'Poppins,sans-serif', background: '#ecfdf5', border: '1px solid #a7f3d0' }}
                >
                  <ShieldCheck size={24} color="#047857" fill="#bbf7d0" aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 15, fontWeight: 700, color: '#111827' }}>Two-Factor Authentication</span>
                    <span style={{ display: 'block', fontSize: 12, color: '#5f6b7d' }}>Email one-time code at sign-in</span>
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', padding: '4px 8px', borderRadius: 4, background: '#047857', color: '#fff' }}>{TWO_FACTOR_STATUS.toUpperCase()}</span>
                </button>
                {[
                  { icon: <Database size={24} color="#7e22ce" aria-hidden="true" />, title: 'Audit Trail', desc: 'Append-only log, cannot be altered', badge: 'ACTIVE', badgeBg: '#1e293b', badgeColor: '#fff' },
                  { icon: <Lock size={24} color="#0369a1" aria-hidden="true" />, title: 'RBAC Permission Level', desc: roleAccessLabel, badge: 'VERIFIED', badgeBg: '#e0f2fe', badgeColor: '#075985' },
                ].map(row => (
                  <div key={row.title} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px', borderRadius: 12, background: '#f7f9fc', border: '1px solid #e5e9f0' }}>
                    <span style={{ flexShrink: 0, display: 'flex' }}>{row.icon}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 15, fontWeight: 700, color: '#111827' }}>{row.title}</span>
                      <span style={{ display: 'block', fontSize: 12, color: '#5f6b7d' }}>{row.desc}</span>
                    </span>
                    <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', padding: '4px 8px', borderRadius: 4, background: row.badgeBg, color: row.badgeColor }}>{row.badge}</span>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 'auto', paddingTop: 18 }}>
                <div style={{ borderTop: '1px solid #eef1f5', paddingTop: 14, display: 'flex', gap: 8, fontSize: 12, color: '#5f6b7d', lineHeight: 1.5 }}>
                  <Info size={14} color="#047857" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>Under Republic Act 10173, access to health records is restricted by role, and every action on them is recorded in the audit trail.</span>
                </div>
              </div>
            </motion.div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" style={{ marginTop: 24 }}>
            {[
              { icon: <FileText size={17} color="#7e22ce" aria-hidden="true" />, bg: '#f5e4ff', title: 'RA 10173 Compliance', desc: 'Role-restricted access and a full audit trail under the Data Privacy Act of 2012.' },
              { icon: <Lock size={17} color="#047857" aria-hidden="true" />, bg: '#e6f4ea', title: 'AES-256 Storage Encryption', desc: 'Medical attachments and records are encrypted at rest by the hosting platform.' },
              { icon: <ShieldCheck size={17} color="#b45309" aria-hidden="true" />, bg: '#fff4de', title: 'Role-Based Access Control', desc: 'Staff see their own records, unit heads their department, administrators all records.' },
            ].map((card, i) => (
              <motion.div key={card.title} custom={3 + i} variants={fadeRise} initial="hidden" animate="visible"
                style={{ background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', padding: '20px 22px', display: 'flex', gap: 16 }}
              >
                <span style={{ width: 36, height: 36, borderRadius: 10, background: card.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{card.icon}</span>
                <span>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: 700, color: '#111827' }}>{card.title}</span>
                  <span style={{ display: 'block', fontSize: 13, color: '#5f6b7d', lineHeight: 1.5, marginTop: 2 }}>{card.desc}</span>
                </span>
              </motion.div>
            ))}
          </div>

          {/* The mockup's audit table. Staff see only their own recorded actions; the administrator sees the whole
              system's (GET /audit-trail), which is what the mockup's multi-user rows show. */}
          <motion.div custom={6} variants={fadeRise} initial="hidden" animate="visible"
            style={{ marginTop: 24, background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', overflow: 'hidden' }}
          >
            <div style={{ padding: '20px 24px 14px', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 17, fontWeight: 700, color: '#111827', margin: 0 }}>
                  <AlertCircle size={17} color="#dc2626" aria-hidden="true" /> System Activity &amp; Audit Trail
                </h2>
                <div style={{ fontSize: 13, color: '#5e6d85', marginTop: 2 }}>
                  {role === 'admin' ? 'Recent recorded actions across the system, from the append-only audit log' : STAFF_LOG_SUBTITLE}
                </div>
              </div>
              {role !== 'admin' && (activityLogs.length > AUDIT_ROWS_SHOWN || Boolean(activityCursor)) && (
                <button onClick={() => setActiveModal('activity')} style={{ background: 'none', border: 'none', color: '#047857', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer', minHeight: 36 }}>
                  View all {activityCursor ? `${activityLogs.length}+` : activityLogs.length} →
                </button>
              )}
            </div>
            {/* A horizontally scrollable region must be keyboard-reachable (it scrolls below ~800px wide). */}
            <div role="region" aria-label="Audit trail table" tabIndex={0} style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                <caption className="sr-only">{role === 'admin' ? 'Recent activity across the system' : 'Your recent account activity'}</caption>
                <colgroup>{AUDIT_COLUMNS.map(c => <col key={c.label} style={{ width: c.width }} />)}</colgroup>
                <thead>
                  <tr style={{ background: '#f4f7fb', height: 50 }}>
                    {AUDIT_COLUMNS.map((c, i) => (
                      <th key={c.label} scope="col" style={{ textAlign: 'left', padding: i === 0 ? '0 12px 0 24px' : '0 12px', fontSize: 13, fontWeight: 600, color: '#1a2b41', letterSpacing: '0.04em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>{c.icon}{c.label}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {trailLoading && <SkeletonTableRows columns={auditSkeletonColumns(role === 'admin')} rows={role === 'admin' ? 5 : AUDIT_ROWS_SHOWN} rowHeight={role === 'admin' ? 54 : 50} firstPadding="0 12px 0 24px" />}
                  {role === 'admin'
                    ? (auditTrail ?? []).map((e, i) => {
                        const asLog: ActivityLogEntry = { title: e.title, time: e.time, ip: null, action: e.action, entityType: e.entityType, entityRef: e.entityRef }
                        return (
                          <tr key={`${e.time}-${i}`} style={{ height: 54, borderTop: '1px solid #eef1f5', fontSize: 13, color: '#4b5563', letterSpacing: '0.02em' }}>
                            <td style={{ padding: '0 12px 0 24px', whiteSpace: 'nowrap' }}>{formatAuditTimestamp(e.time)}</td>
                            <td title={e.actor?.fullName} style={{ padding: '0 12px', overflow: 'hidden' }}>
                              <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.actor?.employeeId ?? '—'}</div>
                              {e.actor && <div style={{ fontSize: 12, color: '#5f6b7d', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.actor.fullName}</div>}
                            </td>
                            <td style={{ padding: '0 12px', whiteSpace: 'nowrap' }}>{e.actor ? ROLE_LABEL[e.actor.role] : 'Not signed in'}</td>
                            <td title={e.title} style={{ padding: '0 12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{auditActionCode(asLog)}</td>
                            <td style={{ padding: '0 12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{auditResource(asLog)}</td>
                          </tr>
                        )
                      })
                    : activityLogs.slice(0, AUDIT_ROWS_SHOWN).map((log, i) => (
                        <tr key={`${log.time}-${i}`} style={{ height: 50, borderTop: '1px solid #eef1f5', fontSize: 13, color: '#4b5563', letterSpacing: '0.02em' }}>
                          <td style={{ padding: '0 12px 0 24px', whiteSpace: 'nowrap' }}>{formatAuditTimestamp(log.time)}</td>
                          <td style={{ padding: '0 12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{employeeId}</td>
                          <td style={{ padding: '0 12px', whiteSpace: 'nowrap' }}>{roleLabel}</td>
                          <td style={{ padding: '0 12px', lineHeight: 1.35, overflowWrap: 'anywhere' }}>{log.title}</td>
                          <td style={{ padding: '0 12px', lineHeight: 1.35, overflowWrap: 'anywhere' }}>{activityReference(log)}</td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
            {role === 'admin' && auditTrailError && <div role="alert" style={{ padding: '16px 24px', fontSize: 13, fontWeight: 600, color: '#b42318' }}>{auditTrailError}</div>}
            {trailLoading && <p role="status" className="sr-only">Loading the audit trail</p>}
            {role === 'admin' && auditTrail !== null && auditTrail.length === 0 && !auditTrailError && <div style={{ padding: '28px 24px', textAlign: 'center', fontSize: 13, color: '#5f6b7d' }}>No activity recorded yet.</div>}
            {role === 'admin' && (Boolean(auditTrailCursor) || canShowLess(auditTrail?.length ?? 0, auditFirstPage)) && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 14, padding: '14px 24px', borderTop: '1px solid #eef1f5' }}>
                <span style={{ fontSize: 13, color: '#55667e' }}>Showing {auditTrail?.length ?? 0} recorded entries</span>
                {Boolean(auditTrailCursor) && <button onClick={loadMoreAuditTrail} disabled={auditTrailLoadingMore} style={{ minHeight: 40, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: auditTrailLoadingMore ? 'wait' : 'pointer' }}>{auditTrailLoadingMore ? 'Loading…' : 'Load more'}</button>}
                {canShowLess(auditTrail?.length ?? 0, auditFirstPage) && <button onClick={showLessAuditTrail} disabled={auditTrailLoadingMore} style={showLessStyle(40, auditTrailLoadingMore)}>Show less</button>}
              </div>
            )}
            {role === 'staff' && activityError && <div role="alert" style={{ padding: '12px 24px', fontSize: 13, color: '#b42318' }}>{activityError}</div>}
            {role !== 'admin' && activityLoaded && activityLogs.length === 0 && !activityError && (
              <div style={{ padding: '28px 24px', textAlign: 'center', fontSize: 13, color: '#5f6b7d' }}>No activity recorded yet.</div>
            )}
          </motion.div>

          {/* Administrator tools: the digital signature, change-request review and review performance that the
              admin profile always had, kept reachable here rather than dropped because the mockup doesn't draw them. */}
          {role === 'admin' && (
            <motion.div custom={7} variants={fadeRise} initial="hidden" animate="visible" aria-label="Administrator tools"
              className="grid grid-cols-1 lg:grid-cols-3 gap-6" style={{ marginTop: 24 }}
            >
              <section aria-labelledby="admin-sig" style={{ background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', padding: '20px 22px', display: 'flex', flexDirection: 'column' }}>
                <h2 id="admin-sig" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 700, color: '#111827', margin: 0 }}><FileEdit size={16} color="#2b6cb0" aria-hidden="true" /> Digital Signature</h2>
                <div style={{ background: '#f1f5f9', borderRadius: 12, height: 84, margin: '14px 0', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                  {signatureImage
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={signatureImage} alt="Saved signature" style={{ maxWidth: '85%', maxHeight: '85%', objectFit: 'contain' }} />
                    : <SignaturePlaceholder failed={signatureReadFailed} />}
                </div>
                <p style={{ fontSize: 13, color: '#5f6b7d', lineHeight: 1.5, margin: '0 0 14px' }}>Applied automatically to the medical clearances you approve.</p>
                <button onClick={() => setAdminView('signature')} style={{ marginTop: 'auto', minHeight: 40, background: '#008541', color: '#fff', border: 'none', borderRadius: 8, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Manage Signature</button>
              </section>

              <section aria-labelledby="admin-cr" style={{ background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', padding: '20px 22px', display: 'flex', flexDirection: 'column' }}>
                <h2 id="admin-cr" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 15, fontWeight: 700, color: '#111827', margin: 0 }}>
                  <FileEdit size={16} color="#805ad5" aria-hidden="true" /> Change Requests
                  {pendingChangeRequests.length > 0 && <span style={{ background: '#fff0bd', color: '#764000', borderRadius: 999, padding: '2px 10px', fontSize: 12, fontWeight: 700 }}>{pendingChangeRequests.length} pending</span>}
                </h2>
                <p style={{ fontSize: 13, color: '#5f6b7d', lineHeight: 1.5, margin: '14px 0' }}>Staff-submitted requests to change a field that isn&apos;t self-service editable (job title, birth date, employment status, department).</p>
                <button onClick={() => setAdminView('changeRequests')} style={{ marginTop: 'auto', minHeight: 40, background: '#6b46c1', color: '#fff', border: 'none', borderRadius: 8, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Review Requests</button>
              </section>

              <section aria-labelledby="admin-perf" style={{ background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', padding: '20px 22px' }}>
                <h2 id="admin-perf" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 15, fontWeight: 700, color: '#111827', margin: 0 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Activity size={16} color="#2b6cb0" aria-hidden="true" /> Review Performance</span>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#5f6b7d', textTransform: 'uppercase' }}>All time</span>
                </h2>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginTop: 18 }}>
                  {adminStats.map(stat => (
                    <div key={stat.label} style={{ textAlign: 'center', background: '#f7f9fc', border: '1px solid #e5e9f0', borderRadius: 12, padding: '14px 4px' }}>
                      <div style={{ fontSize: 22, fontWeight: 700, color: stat.color }}>{stat.value}</div>
                      <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.03em', marginTop: 2 }}>{stat.label}</div>
                    </div>
                  ))}
                </div>
                {performanceFailed && <ReadFailedNotice message="Your review totals could not be loaded." onRetry={() => setPerformanceAttempt((n) => n + 1)} />}
                <p style={{ fontSize: 13, color: '#5f6b7d', lineHeight: 1.5, margin: '14px 0 0' }}>Documents you have reviewed, and how many you approved.</p>
              </section>
            </motion.div>
          )}

          {/* Working features the mockup doesn't draw, kept reachable here rather than removed. */}
          <motion.div custom={7} variants={fadeRise} initial="hidden" animate="visible"
            style={{ marginTop: 24, background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', padding: '20px 24px' }}
          >
            <h2 style={{ fontSize: 15, fontWeight: 700, color: '#111827', margin: '0 0 14px' }}>More Account Settings</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {([
                { icon: <User size={16} aria-hidden="true" />, label: 'Edit Contact Details', onClick: () => setActiveModal('account') },
                { icon: <KeyRound size={16} aria-hidden="true" />, label: 'Change Password', onClick: () => setActiveModal('password') },
                { icon: <Smartphone size={16} aria-hidden="true" />, label: 'Signed-in Devices', onClick: () => { setActiveModal('privacy'); setPrivacyView('devices') } },
                { icon: <FileText size={16} aria-hidden="true" />, label: 'Privacy Notice', href: PRIVACY_NOTICE_PATH },
                // Administrators review change requests, they do not file them (the server refuses it too).
                ...(role === 'admin' ? [] : [{ icon: <FileEdit size={16} aria-hidden="true" />, label: 'Request a Change', onClick: () => setActiveModal('changeRequests') }]),
                ...(role === 'admin' ? [{ icon: <Clock size={16} aria-hidden="true" />, label: 'Login History', onClick: () => { setAdminView('privacy'); setAdminPrivacyView('history') } }] : []),
                { icon: <LogOut size={16} aria-hidden="true" />, label: 'Log Out', onClick: handleLogout, danger: true },
              ] as { icon: React.ReactNode; label: string; onClick?: () => void; href?: string; danger?: boolean }[]).map(item => {
                const tileStyle = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '0 14px', background: item.danger ? '#fff5f5' : '#f7f9fc', border: `1px solid ${item.danger ? '#fecdca' : '#e5e9f0'}`, borderRadius: 10, color: item.danger ? '#b42318' : '#374151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer', textAlign: 'left', textDecoration: 'none' } as const
                const inside = <>{item.icon}<span style={{ flex: 1 }}>{item.label}</span>{!item.danger && <ChevronRight size={15} color="#94a3b8" aria-hidden="true" />}</>
                // The notice is a page, not a window: it opens in its own tab so nobody loses their place here.
                return item.href
                  ? <a key={item.label} href={item.href} target="_blank" rel="noopener noreferrer" aria-label={`${item.label} (opens in a new tab)`} style={tileStyle}>{inside}</a>
                  : <button key={item.label} onClick={item.onClick} style={tileStyle}>{inside}</button>
              })}
            </div>
          </motion.div>
        </div>
        )}
      </div>

      {/* Shared PIN/Devices/Data-Privacy/Account modal — reachable from both the mobile
          menu rows and the desktop "Privacy & Security" quick-access row, so it isn't
          gated behind the sm:hidden breakpoint like the rest of the mobile layout. */}
      <AnimatePresence>
        {activeModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
            onClick={closeModal}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              role="dialog"
              aria-modal="true"
              ref={dialogRef}
              aria-labelledby="profile-modal-title"
              tabIndex={-1}
              style={{
                outline: 'none', // focused by code when it opens, never a Tab stop
                background: '#fff',
                borderRadius: 24,
                width: activeModal === 'activity' ? 'calc(100vw - 48px)' : '100%',
                maxWidth: activeModal === 'activity' ? 1600 : 360,
                padding: activeModal === 'activity' ? 0 : 22,
                boxShadow: '0 24px 48px rgba(0,0,0,0.2)',
                maxHeight: activeModal === 'activity' ? 'min(88vh, 760px)' : '80vh',
                overflow: activeModal === 'activity' ? 'hidden' : 'auto',
                display: activeModal === 'activity' ? 'flex' : undefined,
                flexDirection: activeModal === 'activity' ? 'column' : undefined,
              }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                marginBottom: activeModal === 'activity' ? 0 : 20,
                padding: activeModal === 'activity' ? '20px 22px 16px' : 0,
                borderBottom: activeModal === 'activity' ? '1px solid #e2e8f0' : 'none',
                flexShrink: 0,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {activeModal === 'privacy' && privacyView !== 'list' && (
                    <button onClick={() => setPrivacyView('list')} aria-label="Back to Privacy & Security" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#1f3151', width: 44, height: 44, marginLeft: -12, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <ChevronLeft size={18} aria-hidden="true" />
                    </button>
                  )}
                  <span id="profile-modal-title" style={{ fontFamily: 'Poppins,sans-serif', fontSize: 16, fontWeight: 800, color: '#1f3151', letterSpacing: '0.02em' }}>
                    {activeModal === 'activity' && 'SYSTEM ACTIVITY & AUDIT TRAIL'}
                    {activeModal === 'privacy' && privacyViewTitle[privacyView]}
                    {activeModal === 'account' && 'ACCOUNT SETTINGS'}
                    {activeModal === 'changeRequests' && 'REQUEST A CHANGE'}
                    {activeModal === 'password' && 'CHANGE PASSWORD'}
                    {activeModal === '2fa' && 'TWO-FACTOR AUTHENTICATION'}
                  </span>
                  {activeModal === 'activity' && (
                    <span style={{ borderRadius: 999, background: '#f1f5f9', padding: '4px 9px', color: '#5f6b7d', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {trailCountLabel}
                    </span>
                  )}
                  {activeModal === 'activity' && (
                    <span style={{ flexBasis: '100%', fontSize: 12, color: '#5e6d85', lineHeight: 1.4 }}>
                      {role === 'admin' ? 'Recent recorded actions across the system, from the append-only audit log' : STAFF_LOG_SUBTITLE}
                    </span>
                  )}
                </div>
                <button onClick={closeModal} aria-label="Close" style={{ width: 44, height: 44, borderRadius: '50%', background: '#f1f5f9', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5f6b7d', flexShrink: 0 }}>
                  <X size={14} />
                </button>
              </div>

              {activeModal === 'activity' && role !== 'admin' && (
                <div className="sm:hidden" style={{ padding: '12px 22px', borderBottom: '1px solid #e2e8f0', flexShrink: 0 }}>
                  <button onClick={downloadDataLog} disabled={activityLogs.length === 0 || dataLogBusy}
                    style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, padding: '0 14px', background: '#f5e4ff', border: '1px solid #e2c6f7', borderRadius: 10, color: '#59197a', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: dataLogBusy ? 'wait' : activityLogs.length === 0 ? 'default' : 'pointer', opacity: activityLogs.length === 0 || dataLogBusy ? 0.6 : 1 }}
                  >
                    <Download size={15} aria-hidden="true" /> {dataLogBusy ? 'Preparing…' : 'Download Data Log'}
                  </button>
                  {dataLogStatusLine(10)}
                </div>
              )}

              {activeModal === 'activity' && role !== 'admin' && (
                <div role="region" aria-label="All account activity" tabIndex={0} style={{ overflow: 'auto', minHeight: 0, flex: '1 1 auto', overscrollBehavior: 'contain' }}>
                  {/* A phone shows each entry as a card (the sentence first, then its time and kind), the same shape as the administrator's
                      audit trail below: a five-column table is wider than a phone, and the sentence would sit off-screen to the right. */}
                  {!activityLoaded && (
                    <div className="sm:hidden" aria-hidden="true" style={{ padding: '4px 22px 8px' }}>
                      {[0, 1, 2, 3, 4, 5].map(i => (
                        <div key={i} style={{ padding: '12px 0', borderTop: i > 0 ? '1px solid #eef1f5' : 'none' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '2px 10px', flexWrap: 'wrap' }}>
                            <SkeletonLine width="100%" line={19.5} bar={13} style={{ width: `${[64, 62, 66, 63, 65, 62][i]}%` }} />
                            <SkeletonLine width="100%" line={18} bar={12} style={{ width: 116 }} />
                          </div>
                          <SkeletonLine width="48%" line={18} bar={12} style={{ marginTop: 2 }} />
                        </div>
                      ))}
                    </div>
                  )}
                  {activityLogs.length > 0 && (
                    <ul className="sm:hidden" style={{ listStyle: 'none', margin: 0, padding: '4px 22px 8px' }}>
                      {activityLogs.map((log, i) => (
                        <li key={`${log.time}-${log.title}-${i}`} style={{ padding: '12px 0', borderTop: i > 0 ? '1px solid #eef1f5' : 'none' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '2px 10px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 13, fontWeight: 700, color: '#1f3151', overflowWrap: 'anywhere' }}>{log.title}</span>
                            <span style={{ fontSize: 12, color: '#5f6b7d' }}>{formatAuditTimestamp(log.time)}</span>
                          </div>
                          <div style={{ fontSize: 12, color: '#4b5563', marginTop: 2, overflowWrap: 'anywhere' }}>{activityReference(log)}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <table className="hidden sm:table" style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                    <caption className="sr-only">All of your recorded account activity</caption>
                    <colgroup>{AUDIT_COLUMNS.map(c => <col key={c.label} style={{ width: c.width }} />)}</colgroup>
                    <thead>
                      <tr style={{ background: '#f4f7fb', height: 50 }}>
                        {AUDIT_COLUMNS.map((c, i) => (
                          <th key={c.label} scope="col" style={{ textAlign: 'left', padding: i === 0 ? '0 12px 0 24px' : '0 12px', fontSize: 13, fontWeight: 600, color: '#1a2b41', letterSpacing: '0.04em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>{c.icon}{c.label}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {!activityLoaded && <SkeletonTableRows columns={auditSkeletonColumns(false)} rows={6} rowHeight={50} firstPadding="0 12px 0 24px" />}
                      {activityLogs.map((log, i) => (
                        <tr key={`${log.time}-${log.title}-${i}`} style={{ height: 50, borderTop: '1px solid #eef1f5', fontSize: 13, color: '#4b5563', letterSpacing: '0.02em' }}>
                          <td style={{ padding: '0 12px 0 24px', whiteSpace: 'nowrap' }}>{formatAuditTimestamp(log.time)}</td>
                          <td style={{ padding: '0 12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{employeeId}</td>
                          <td style={{ padding: '0 12px', whiteSpace: 'nowrap' }}>{roleLabel}</td>
                          <td style={{ padding: '0 12px', lineHeight: 1.35, overflowWrap: 'anywhere' }}>{log.title}</td>
                          <td style={{ padding: '0 12px', lineHeight: 1.35, overflowWrap: 'anywhere' }}>{activityReference(log)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!activityLoaded && <p role="status" className="sr-only">Loading your activity</p>}
                  {activityLoaded && activityLogs.length === 0 && !activityError && (
                    <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 13, padding: '28px 24px' }}>No activity recorded yet.</div>
                  )}
                  {activityError && <div role="alert" style={{ padding: '12px 24px', color: '#b42318', fontSize: 13 }}>{activityError}</div>}
                  {(Boolean(activityCursor) || canShowLess(activityLogs.length, activityFirstPage)) && (
                    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 16, borderTop: '1px solid #eef1f5' }}>
                      {Boolean(activityCursor) && <button onClick={loadMoreActivityLogs} disabled={activityLoadingMore} style={{ minHeight: 44, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: activityLoadingMore ? 'wait' : 'pointer' }}>{activityLoadingMore ? 'Loading…' : 'Load more activity'}</button>}
                      {canShowLess(activityLogs.length, activityFirstPage) && <button onClick={showLessActivity} disabled={activityLoadingMore} style={showLessStyle(44, activityLoadingMore)}>Show less</button>}
                    </div>
                  )}
                </div>
              )}

              {activeModal === 'activity' && role === 'admin' && (
                <div role="region" aria-label="System audit trail" tabIndex={0} style={{ overflow: 'auto', minHeight: 0, flex: '1 1 auto', overscrollBehavior: 'contain' }}>
                  {auditTrail === null && (
                    // The same entry the loaded list draws: the action and its time (which wrap onto two lines on a phone, as
                    // they do here), then the resource, then who did it. Same wrapping row, same line heights, so an entry is as tall.
                    <SkeletonRegion label="Loading the audit trail" style={{ padding: '4px 22px 8px' }}>
                      {[0, 1, 2, 3, 4, 5].map(i => (
                        <div key={i} style={{ padding: '12px 0', borderTop: i > 0 ? '1px solid #eef1f5' : 'none' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '2px 10px', flexWrap: 'wrap' }}>
                            <SkeletonLine width="100%" line={19.5} bar={13} style={{ width: `${[64, 62, 66, 63, 65, 62][i]}%` }} />
                            <SkeletonLine width="100%" line={18} bar={12} style={{ width: 116 }} />
                          </div>
                          <SkeletonLine width="48%" line={18} bar={12} style={{ marginTop: 2 }} />
                          <SkeletonLine width="72%" line={18} bar={12} style={{ marginTop: 2 }} />
                        </div>
                      ))}
                    </SkeletonRegion>
                  )}
                  {auditTrail !== null && auditTrail.length === 0 && !auditTrailError && (
                    <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 13, padding: '28px 24px' }}>No activity recorded yet.</div>
                  )}
                  <ul style={{ listStyle: 'none', margin: 0, padding: '4px 22px 8px' }}>
                    {(auditTrail ?? []).map((e, i) => {
                      const asLog: ActivityLogEntry = { title: e.title, time: e.time, ip: null, action: e.action, entityType: e.entityType, entityRef: e.entityRef }
                      return (
                        <li key={`${e.time}-${i}`} style={{ padding: '12px 0', borderTop: i > 0 ? '1px solid #eef1f5' : 'none' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '2px 10px', flexWrap: 'wrap' }}>
                            <span title={e.title} style={{ fontSize: 13, fontWeight: 700, color: '#1f3151', overflowWrap: 'anywhere' }}>{auditActionCode(asLog)}</span>
                            <span style={{ fontSize: 12, color: '#5f6b7d' }}>{formatAuditTimestamp(e.time)}</span>
                          </div>
                          <div style={{ fontSize: 12, color: '#4b5563', marginTop: 2, overflowWrap: 'anywhere' }}>{auditResource(asLog)}</div>
                          <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2, overflowWrap: 'anywhere' }}>{e.actor ? `${e.actor.fullName} · ${e.actor.employeeId} · ${ROLE_LABEL[e.actor.role]}` : 'Not signed in'}</div>
                        </li>
                      )
                    })}
                  </ul>
                  {auditTrailError && <div role="alert" style={{ padding: '12px 22px', color: '#b42318', fontSize: 13 }}>{auditTrailError}</div>}
                  {(Boolean(auditTrailCursor) || canShowLess(auditTrail?.length ?? 0, auditFirstPage)) && (
                    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 16, borderTop: '1px solid #eef1f5' }}>
                      {Boolean(auditTrailCursor) && <button onClick={loadMoreAuditTrail} disabled={auditTrailLoadingMore} style={{ minHeight: 44, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: auditTrailLoadingMore ? 'wait' : 'pointer' }}>{auditTrailLoadingMore ? 'Loading…' : 'Load more'}</button>}
                      {canShowLess(auditTrail?.length ?? 0, auditFirstPage) && <button onClick={showLessAuditTrail} disabled={auditTrailLoadingMore} style={showLessStyle(44, auditTrailLoadingMore)}>Show less</button>}
                    </div>
                  )}
                </div>
              )}

              {activeModal === 'privacy' && privacyView === 'list' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {mobilePrivacyRows.map(row => (
                    <button key={row.label} onClick={() => setPrivacyView(row.view)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, background: '#f8fafc', border: 'none', borderRadius: 14, padding: '14px 16px', cursor: 'pointer' }}>
                      <row.icon size={17} color="#1f3151" strokeWidth={1.5} />
                      <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: '#1f3151', textAlign: 'left' }}>{row.label}</span>
                      {row.view === '2fa' && (
                        <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', color: '#047857' }}>{TWO_FACTOR_STATUS.toUpperCase()}</span>
                      )}
                      <ChevronRight size={16} color="#cbd5e0" />
                    </button>
                  ))}
                  <a href={PRIVACY_NOTICE_PATH} target="_blank" rel="noopener noreferrer" aria-label="Privacy Notice (opens in a new tab)" style={{ width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 12, background: '#f8fafc', borderRadius: 14, padding: '14px 16px', minHeight: 44, textDecoration: 'none' }}>
                    <FileText size={17} color="#1f3151" strokeWidth={1.5} aria-hidden="true" />
                    <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: '#1f3151', textAlign: 'left' }}>Privacy Notice</span>
                    <ChevronRight size={16} color="#cbd5e0" aria-hidden="true" />
                  </a>
                </div>
              )}

              {activeModal === 'privacy' && privacyView === 'devices' && (
                <div>
                  <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 16 }}>
                    {DEVICES_EXPLANATION}
                  </p>
                  {deviceRemoveError && <p role="alert" style={{ fontSize: 13, fontWeight: 700, color: '#b42318', lineHeight: 1.5, margin: '0 0 12px' }}>{deviceRemoveError}</p>}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {devices.map(d => (
                      <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#f8fafc', borderRadius: 14, padding: '12px 14px' }}>
                        <div style={{ width: 36, height: 36, borderRadius: 10, background: d.isCurrent ? '#e6f9ee' : '#fff', border: d.isCurrent ? 'none' : '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <Smartphone size={16} color={d.isCurrent ? '#008d46' : '#718096'} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, color: '#1f3151' }}>{d.name}</div>
                          <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{d.deviceType ?? 'Device'} • {formatRelativeTime(d.lastActive)}</div>
                        </div>
                        {d.isCurrent ? (
                          <span style={{ fontSize: 12, fontWeight: 800, color: '#047857', background: '#e6f9ee', borderRadius: 999, padding: '4px 8px', textTransform: 'uppercase', flexShrink: 0, whiteSpace: 'nowrap' }}>{DEVICE_LATEST_BADGE}</span>
                        ) : (
                          <button onClick={() => removeDevice(d.id)} aria-label={removeDeviceAriaLabel(d.name)} style={{ fontSize: 12, fontWeight: 800, color: '#b42318', background: 'none', border: 'none', cursor: 'pointer', textTransform: 'uppercase', flexShrink: 0, minHeight: 44, padding: '0 4px', display: 'flex', alignItems: 'center', textAlign: 'right' }}>{DEVICE_REMOVE_LABEL}</button>
                        )}
                      </div>
                    ))}
                    {!devicesLoaded && devices.length === 0 && (
                      <div role="status" style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 12, padding: '20px 0' }}>Loading…</div>
                    )}
                    {devicesFailed && <ReadFailedNotice message="Your devices could not be loaded." onRetry={() => { setDevicesLoaded(false); setDevicesAttempt((n) => n + 1) }} />}
                    {devicesLoaded && !devicesFailed && devices.length === 0 && (
                      <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 12, padding: '20px 0' }}>No devices on the list.</div>
                    )}
                  </div>
                </div>
              )}

              {activeModal === 'account' && showEmailCodeStep && emailPass && (
                <EmailCodeStep
                  sentTo={emailPass.sentTo}
                  minutes={emailPass.minutes}
                  code={emailCode}
                  onCode={v => { setEmailCode(v); if (emailCodeError) setEmailCodeError('') }}
                  error={emailCodeError}
                  busy={emailBusy}
                  onConfirm={confirmEmailCode}
                  onResend={sendEmailCode}
                  onBack={() => { setEmailStep('form'); setEmailCode(''); setEmailCodeError('') }}
                />
              )}

              {/* The boxes appear only once the saved details have arrived. Before, a window opened on a slow connection showed empty
                  boxes, Save answered "Enter your name.", and anything typed was wiped when the answer landed (row 64). */}
              {activeModal === 'account' && !showEmailCodeStep && !profileLoaded && (
                profileLoadFailed ? (
                  <div role="alert" style={{ textAlign: 'center', padding: '8px 0 4px' }}>
                    <p style={{ fontSize: 13, fontWeight: 700, color: '#c53030', lineHeight: 1.5, margin: '0 0 12px' }}>Could not load your details. Check your connection and try again.</p>
                    <button
                      type="button"
                      onClick={loadProfile}
                      style={{ minHeight: 44, padding: '0 22px', background: '#fff', color: '#047857', border: '1px solid #047857', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                    >
                      Try again
                    </button>
                  </div>
                ) : (
                  <div role="status" style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 12, padding: '20px 0' }}>Loading your details…</div>
                )
              )}

              {activeModal === 'account' && !showEmailCodeStep && profileLoaded && (
                <div>
                  {[
                    { id: 'acct-name', label: 'Display Name', value: displayName, onChange: setDisplayName, type: 'text', autoComplete: 'name', hint: '' },
                    { id: 'acct-email', label: 'Email Address', value: email, onChange: setEmail, type: 'email', autoComplete: 'email', hint: emailChanged(email, savedContact.current.email) ? 'We will email a 6-digit code to this address. It becomes your sign-in email only after you enter the code.' : '' },
                  ].map(f => (
                    <div key={f.label} style={{ marginBottom: 16 }}>
                      <label htmlFor={f.id} style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>{f.label}</label>
                      <input
                        id={f.id}
                        type={f.type}
                        autoComplete={f.autoComplete}
                        aria-describedby={f.hint ? `${f.id}-hint` : undefined}
                        value={f.value}
                        onChange={e => f.onChange(e.target.value)}
                        className={formInputClass}
                        style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', boxSizing: 'border-box', background: '#f8fafc' }}
                      />
                      {f.hint && <p id={`${f.id}-hint`} style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.4, margin: '6px 0 0' }}>{f.hint}</p>}
                    </div>
                  ))}
                  {/* Mobile number: a fixed +63 sits in front, so the person types only the 10 digits after it. A leading 0
                      or a pasted +63 is dropped (see src/lib/phone.ts), which is also the format the backend requires. */}
                  <div style={{ marginBottom: 16 }}>
                    <label htmlFor="acct-phone" style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>Mobile Number</label>
                    <div
                      className="focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[#006042]"
                      style={{ display: 'flex', alignItems: 'center', border: '1px solid #e2e8f0', borderRadius: 12, background: '#f8fafc', overflow: 'hidden' }}
                    >
                      <span aria-hidden="true" style={{ padding: '12px 0 12px 14px', fontSize: 13, fontWeight: 700, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', userSelect: 'none' }}>{PH_COUNTRY_CODE}</span>
                      <input
                        id="acct-phone"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        aria-label={`Mobile number (country code ${PH_COUNTRY_CODE} is added automatically)`}
                        aria-describedby="acct-phone-hint"
                        placeholder="9XX XXX XXXX"
                        value={toNationalDigits(phone)}
                        onChange={e => setPhone(toE164(e.target.value))}
                        className="placeholder:text-[#767676]"
                        style={{ flex: 1, minWidth: 0, padding: '12px 14px 12px 8px', border: 'none', fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', background: 'transparent' }}
                      />
                    </div>
                    <p id="acct-phone-hint" style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.4, margin: '6px 0 0' }}>Used for text reminders. Empty the box and save to remove your number.</p>
                  </div>
                  {saveError && (
                    <p role="alert" style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 12 }}>{saveError}</p>
                  )}
                  <button
                    onClick={handleSave}
                    disabled={emailBusy}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: emailBusy ? 'default' : 'pointer', opacity: emailBusy ? 0.6 : 1, marginTop: 4 }}
                  >
                    <AnimatePresence mode="wait">
                      {saved
                        ? <motion.span key="saved" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Check size={15} /> Saved!</motion.span>
                        : <motion.span key={saveLabel} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{emailBusy ? 'Sending code…' : saveLabel}</motion.span>
                      }
                    </AnimatePresence>
                  </button>
                </div>
              )}

              {(activeModal === 'password' || (activeModal === 'privacy' && privacyView === 'password')) && (
                <div>
                  {[
                    { id: 'pw-current', label: 'Current Password', value: currentPassword, onChange: setCurrentPassword, autoComplete: 'current-password' },
                    { id: 'pw-new', label: 'New Password', value: newPassword, onChange: setNewPassword, autoComplete: 'new-password' },
                    { id: 'pw-confirm', label: 'Confirm New Password', value: confirmPassword, onChange: setConfirmPassword, autoComplete: 'new-password' },
                  ].map(f => (
                    <div key={f.id} style={{ marginBottom: 16 }}>
                      <label htmlFor={f.id} style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>{f.label}</label>
                      <input id={f.id} type="password" className={formInputClass} autoComplete={f.autoComplete} value={f.value} onChange={e => f.onChange(e.target.value)}
                        style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', boxSizing: 'border-box', background: '#f8fafc' }}
                      />
                    </div>
                  ))}
                  {pwAttempted && (pwErrorMessage || pwServerError) && (
                    <p role="alert" style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 16 }}>{pwErrorMessage || pwServerError}</p>
                  )}
                  <button
                    onClick={() => handleUpdatePassword(activeModal === 'privacy' ? () => setPrivacyView('list') : closeModal)}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, minHeight: 44, background: '#006042', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                  >
                    {pwSaved ? <><Check size={15} /> Password Updated!</> : 'Update Password'}
                  </button>
                </div>
              )}

              {(activeModal === '2fa' || (activeModal === 'privacy' && privacyView === '2fa')) && (
                <TwoFactorRequiredNote email={email} />
              )}

              {activeModal === 'changeRequests' && (
                <div>
                  <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 16 }}>
                    Job title, birth date, employment status, and department require admin approval before they take effect — everything else on Account Security applies immediately.
                  </p>

                  <div style={{ marginBottom: 12 }}>
                    <label htmlFor="cr-field" style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>Field</label>
                    <select
                      id="cr-field"
                      value={crFieldName}
                      onChange={e => { setCrFieldName(e.target.value); setCrRequestedValue('') }}
                      className={formInputClass}
                      style={{ width: '100%', padding: '12px 14px', minHeight: 44, border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', boxSizing: 'border-box', background: '#f8fafc' }}
                    >
                      {EDITABLE_FIELDS.filter(f => role !== 'admin' || f.value !== 'department_code').map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                  </div>

                  <div style={{ marginBottom: 12 }}>
                    <label htmlFor="cr-value" style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>New Value</label>
                    {crFieldName === 'department_code' ? (
                      // A list of the real departments, not a code to type: the server looks the department up by code.
                      departmentsFailed ? (
                        <ReadFailedNotice align="start" message="The list of departments could not be loaded." onRetry={() => setDepartmentsAttempt(n => n + 1)} />
                      ) : (
                        <select
                          id="cr-value"
                          value={crRequestedValue}
                          onChange={e => setCrRequestedValue(e.target.value)}
                          disabled={departments === null}
                          className={formInputClass}
                          style={CR_SELECT_STYLE}
                        >
                          <option value="">{departments === null ? 'Loading departments…' : 'Choose a department…'}</option>
                          {departmentChoices(departments ?? []).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                        </select>
                      )
                    ) : crFieldName === 'employment_status' ? (
                      // A fixed list, not free text: every report and the sign-in check treat exactly "Active" as active.
                      <select
                        id="cr-value"
                        value={crRequestedValue}
                        onChange={e => setCrRequestedValue(e.target.value)}
                        className={formInputClass}
                        style={{ width: '100%', padding: '12px 14px', minHeight: 44, border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', boxSizing: 'border-box', background: '#f8fafc' }}
                      >
                        <option value="">Choose a status…</option>
                        {EMPLOYMENT_STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : (
                      <input
                        id="cr-value"
                        type={crFieldName === 'birth_date' ? 'date' : 'text'}
                        value={crRequestedValue}
                        onChange={e => setCrRequestedValue(e.target.value)}
                        className={formInputClass}
                        style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', boxSizing: 'border-box', background: '#f8fafc' }}
                      />
                    )}
                  </div>

                  <div style={{ marginBottom: 16 }}>
                    <label htmlFor="cr-reason" style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>Reason</label>
                    <textarea
                      id="cr-reason"
                      value={crReason}
                      onChange={e => setCrReason(e.target.value)}
                      placeholder="Why does this need to change?"
                      rows={2}
                      className={formInputClass}
                      style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', resize: 'none', boxSizing: 'border-box', background: '#f8fafc' }}
                    />
                  </div>

                  {crError && <p style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 12 }}>{crError}</p>}

                  <button
                    onClick={handleSubmitChangeRequest}
                    disabled={crSubmitting}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: crSubmitting ? 'default' : 'pointer', opacity: crSubmitting ? 0.75 : 1, marginBottom: 20 }}
                  >
                    {crSubmitting ? 'Submitting…' : 'Submit Request'}
                  </button>

                  <div style={{ fontSize: 12, fontWeight: 800, color: '#5f6b7d', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 10 }}>Your Requests</div>
                  {!myChangeRequestsLoaded && myChangeRequests.length === 0 && (
                    <div role="status" style={{ fontSize: 12, color: '#5f6b7d', textAlign: 'center', padding: '16px 0' }}>Loading…</div>
                  )}
                  {myChangeRequestsFailed && <ReadFailedNotice message="Your requests could not be loaded." onRetry={() => { void refreshMyChangeRequests() }} />}
                  {myChangeRequestsLoaded && !myChangeRequestsFailed && myChangeRequests.length === 0 && (
                    <div style={{ fontSize: 12, color: '#5f6b7d', textAlign: 'center', padding: '16px 0' }}>No requests yet.</div>
                  )}
                  {myChangeRequests.map(cr => {
                    const statusStyle = changeRequestStatusStyle[cr.status]
                    const fieldLabel = EDITABLE_FIELDS.find(f => f.value === cr.fieldName)?.label ?? cr.fieldName
                    return (
                      <div key={cr.id} style={{ background: '#f8fafc', borderRadius: 12, padding: '12px 14px', marginBottom: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                          <span style={{ fontSize: 13, fontWeight: 700, color: '#1f3151' }}>{fieldLabel}</span>
                          <span style={{ fontSize: 12, fontWeight: 800, color: statusStyle.color, background: statusStyle.bg, borderRadius: 999, padding: '2px 10px', textTransform: 'uppercase' }}>{cr.status}</span>
                        </div>
                        <div style={{ fontSize: 12, color: '#5f6b7d' }}>{displayChangeValue(cr.fieldName, cr.currentValue, departments)} → {displayChangeValue(cr.fieldName, cr.requestedValue, departments)}</div>
                        {cr.status === 'REJECTED' && cr.reviewNotes && (
                          <div style={{ fontSize: 12, color: '#b42318', marginTop: 4 }}>Reason: {cr.reviewNotes}</div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
