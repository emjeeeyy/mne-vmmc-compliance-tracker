'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { Lock, Smartphone, Shield, Activity, Check, User, LogOut, Clock, ChevronRight, ChevronLeft, Eye, X, Info, FileEdit, ShieldCheck, IdCard, RefreshCw, KeyRound, Download, Database, FileText, AlertCircle, UserCheck, Contact } from 'lucide-react'
import { fadeRise } from '@/lib/motion'
import { logout, getRole, getPreciseRole, getInitials, updateUser, type PreciseRole } from '@/lib/auth'
import { api, ApiError, ApiConnectionError } from '@/lib/api'
import { displayChangeValue, EMPLOYMENT_STATUS_OPTIONS } from '@/lib/employment-status'
import { formatBirthDate, calculateAge, toCsv } from '@/lib/format'
import { displayNameError } from '@/lib/name'
import { PH_COUNTRY_CODE, isValidPhMobile, toE164, toNationalDigits } from '@/lib/phone'
import { TWO_FACTOR_STATUS, twoFactorExplanation } from '@/lib/two-factor'
import { SkeletonLine, SkeletonRegion, SkeletonTableRows, type SkeletonColumn } from '@/components/Skeleton'

function apiErrorMessage(err: unknown, fallback: string) {
  if (err instanceof ApiError) return err.message || fallback
  if (err instanceof ApiConnectionError) return 'Connection is slow — please try again.'
  return fallback
}

interface ActivityLogEntry { title: string; time: string; ip: string | null; action?: string; entityType?: string | null; entityRef?: string | null }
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

/** "2026-08-20 14:10:02" in local time, matching the mockup's audit-table format. */
function formatAuditTimestamp(iso: string) {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** ACCESS on "me-documents" -> "ACCESS_ME_DOCUMENTS", the mockup's VERB_OBJECT style. Falls back to the
 * readable title if an older API response has no raw code. */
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
  { icon: User, color: '#92400e', bg: '#fffaf0', label: 'Account Security', modalKey: 'account' },
  { icon: FileEdit, color: '#805ad5', bg: '#faf5ff', label: 'Request a Change', modalKey: 'changeRequests' },
]

const adminMenuRows: MenuRow[] = [
  { icon: Clock, color: '#4299e1', bg: '#ebf8ff', label: 'Digital Signature', modalKey: null, view: 'signature' },
  { icon: Shield, color: '#047857', bg: '#f0fff4', label: 'Privacy & Security', modalKey: null, view: 'privacy' },
  { icon: FileEdit, color: '#805ad5', bg: '#faf5ff', label: 'Change Requests', modalKey: null, view: 'changeRequests' },
  { icon: AlertCircle, color: '#b42318', bg: '#fef2f2', label: 'System Audit Trail', modalKey: 'activity' },
  { icon: User, color: '#92400e', bg: '#fffaf0', label: 'Account Security', modalKey: 'account' },
  { icon: FileEdit, color: '#805ad5', bg: '#faf5ff', label: 'Request a Change', modalKey: 'changeRequests' },
  { icon: Download, color: '#59197a', bg: '#f5e4ff', label: 'Download Data Log', modalKey: null, action: 'download' },
]

/** Fields routed through the request-and-approve workflow instead of the direct
 * PATCH /me/profile self-service edit (which only ever covers fullName/email/phone). */
const EDITABLE_FIELDS: { value: string; label: string }[] = [
  { value: 'job_title', label: 'Job Title' },
  { value: 'birth_date', label: 'Birth Date' },
  { value: 'employment_status', label: 'Employment Status' },
  { value: 'department_code', label: 'Department (code, e.g. RAD)' },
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

interface PerformanceStats { reviews: number; approvals: number; approvalRate: number }

type AdminPrivacyView = 'list' | 'password' | '2fa' | 'history'

type PrivacyView = 'list' | 'pin' | 'devices' | 'data' | 'password' | '2fa'

const mobilePrivacyRows: { icon: typeof Lock; label: string; view: PrivacyView }[] = [
  { icon: KeyRound, label: 'Change Password', view: 'password' },
  { icon: ShieldCheck, label: 'Two-Factor Authentication', view: '2fa' },
  { icon: Lock, label: 'Change PIN', view: 'pin' },
  { icon: Smartphone, label: 'Manage Devices', view: 'devices' },
  { icon: Eye, label: 'Data Privacy Settings', view: 'data' },
]

const privacyViewTitle: Record<PrivacyView, string> = {
  list: 'PRIVACY & SECURITY',
  pin: 'CHANGE PIN',
  devices: 'MANAGE DEVICES',
  data: 'DATA PRIVACY SETTINGS',
  password: 'CHANGE PASSWORD',
  '2fa': 'TWO-FACTOR AUTHENTICATION',
}

const dataPrivacyOptions = [
  { key: 'encryptRecords', label: 'Encrypt Health Records', desc: 'Apply end-to-end encryption to stored compliance and lab result data.' },
  { key: 'shareAnalytics', label: 'Share Analytics with Department', desc: 'Allow anonymized compliance trends to be visible to your department head.' },
  { key: 'telemetryLogging', label: 'Enable Telemetry Logging', desc: 'Log account activity on this device for security auditing purposes.' },
] as const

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

function ToggleSwitch({ checked, onChange, labelledBy }: { checked: boolean; onChange: () => void; labelledBy?: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      onClick={onChange}
      style={{ width: 42, height: 24, borderRadius: 999, background: checked ? '#008d46' : '#e2e8f0', border: 'none', cursor: 'pointer', position: 'relative', flexShrink: 0, transition: 'background 0.2s' }}
    >
      <span style={{ position: 'absolute', top: 3, left: checked ? 21 : 3, width: 18, height: 18, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.25)' }} />
    </button>
  )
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
  const [activeModal, setActiveModal] = useState<MobileModalKey | null>(null)
  const [privacyView, setPrivacyView] = useState<PrivacyView>('list')
  const [role, setRole] = useState<'staff' | 'admin'>('staff')
  const [adminView, setAdminView] = useState<AdminView | null>(null)

  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([])
  const [activityCursor, setActivityCursor] = useState<ActivityLogCursor | null>(null)
  const [activityLoadingMore, setActivityLoadingMore] = useState(false)
  const [activityError, setActivityError] = useState('')
  // False until the first page of the person's own log has answered (or failed), so the table shows loading rows
  // instead of flashing "No activity recorded yet" first.
  const [activityLoaded, setActivityLoaded] = useState(false)
  const [loginHistoryEntries, setLoginHistoryEntries] = useState<LoginHistoryEntry[]>([])
  const [devices, setDevices] = useState<DeviceEntry[]>([])
  const [performanceStats, setPerformanceStats] = useState<PerformanceStats>({ reviews: 0, approvals: 0, approvalRate: 0 })

  const [myChangeRequests, setMyChangeRequests] = useState<ChangeRequestEntry[]>([])
  const [pendingChangeRequests, setPendingChangeRequests] = useState<ChangeRequestEntry[]>([])
  const [crFieldName, setCrFieldName] = useState(EDITABLE_FIELDS[0].value)
  const [crRequestedValue, setCrRequestedValue] = useState('')
  const [crReason, setCrReason] = useState('')
  const [crSubmitting, setCrSubmitting] = useState(false)
  const [crError, setCrError] = useState('')
  const [crReviewingId, setCrReviewingId] = useState<string | null>(null)

  const refreshMyChangeRequests = () => api.get<ChangeRequestEntry[]>('/change-requests/mine').then(setMyChangeRequests).catch(() => {})
  const refreshPendingChangeRequests = () => api.get<ChangeRequestEntry[]>('/change-requests').then(setPendingChangeRequests).catch(() => {})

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
    try {
      await api.patch(`/change-requests/${id}/approve`)
      await refreshPendingChangeRequests()
    } catch {
      // best-effort — the row simply stays in the pending list so the admin can retry
    } finally {
      setCrReviewingId(null)
    }
  }

  const handleRejectChangeRequest = async (id: string) => {
    setCrReviewingId(id)
    try {
      await api.patch(`/change-requests/${id}/reject`, {})
      await refreshPendingChangeRequests()
    } catch {
      // best-effort — the row simply stays in the pending list so the admin can retry
    } finally {
      setCrReviewingId(null)
    }
  }

  useEffect(() => {
    setRole(getRole())
  }, [])

  useEffect(() => {
    api.get<{ fullName: string; email: string; phone: string | null; jobTitle: string | null; employeeId: string; birthDate: string; departmentId?: string }>('/me/profile')
      .then((data) => {
        setDepartmentId(data.departmentId ?? '')
        setDisplayName(data.fullName)
        setEmail(data.email)
        setPhone(data.phone ?? '')
        savedContact.current = { displayName: data.fullName, email: data.email, phone: data.phone ?? '' }
        setJobTitle(data.jobTitle ?? '')
        setEmployeeId(data.employeeId)
        setBirthDate(data.birthDate)
      })
      .catch(() => {})
    api.get<ActivityLogPage>(`/me/activity-logs?limit=${ACTIVITY_PAGE_SIZE}`)
      .then(page => { setActivityLogs(page.items); setActivityCursor(page.nextCursor) })
      .catch(err => setActivityError(apiErrorMessage(err, 'Could not load activity history.')))
      .finally(() => setActivityLoaded(true))
    api.get<LoginHistoryEntry[]>('/me/login-history').then(setLoginHistoryEntries).catch(() => {})
    api.get<DeviceEntry[]>('/me/devices').then(setDevices).catch(() => {})
    api.get<Partial<typeof dataToggles>>('/me/privacy-settings')
      .then((settings) => setDataToggles((prev) => ({ ...prev, ...settings })))
      .catch(() => {}) // endpoint depends on a migration that may not be applied yet — keep local defaults
    refreshMyChangeRequests()
  }, [])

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
    api.get<PerformanceStats>('/me/performance-stats').then(setPerformanceStats).catch(() => {})
  }, [role])

  useEffect(() => {
    if (role !== 'admin') return
    let cancelled = false
    api
      .get<{ id: string; imageUrl: string | null } | null>('/me/signature')
      .then((data) => { if (!cancelled && data) setSignatureImage(data.imageUrl) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [role])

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
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwAttempted, setPwAttempted] = useState(false)
  const [pwSaved, setPwSaved] = useState(false)
  const [passwordChangedLabel, setPasswordChangedLabel] = useState('Manage your account password')
  const adminStats = [
    { label: 'Reviews', value: String(performanceStats.reviews), color: '#1f3151' },
    { label: 'Approvals', value: String(performanceStats.approvals), color: '#047857' },
    { label: 'Approval Rate', value: `${performanceStats.approvalRate}%`, color: '#047857' },
  ]

  const adminPrivacyRows: { icon: typeof Clock; color: string; bg: string; label: string; subtitle: string; view: AdminPrivacyView }[] = [
    { icon: Lock, color: '#4299e1', bg: '#ebf8ff', label: 'Change Password', subtitle: passwordChangedLabel, view: 'password' },
    { icon: Smartphone, color: '#047857', bg: '#f0fff4', label: 'Two-Factor Authentication', subtitle: 'Required for every account', view: '2fa' },
    { icon: Clock, color: '#92400e', bg: '#fffaf0', label: 'Login History', subtitle: loginHistoryEntries[0] ? `Last active ${formatRelativeTime(loginHistoryEntries[0].time)}` : 'View recent sign-ins', view: 'history' },
  ]

  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [pinAttempted, setPinAttempted] = useState(false)
  const [pinSaved, setPinSaved] = useState(false)
  const [pinServerError, setPinServerError] = useState('')

  const [dataToggles, setDataToggles] = useState({
    encryptRecords: true,
    shareAnalytics: false,
    telemetryLogging: true,
  })

  const handleLogout = () => { logout(); router.push('/login') }

  const [preciseRole, setPreciseRole] = useState<PreciseRole>('STAFF')
  const [departmentName, setDepartmentName] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [auditTrail, setAuditTrail] = useState<AuditTrailEntry[] | null>(null)
  const [auditTrailCursor, setAuditTrailCursor] = useState<ActivityLogCursor | null>(null)
  const [auditTrailLoadingMore, setAuditTrailLoadingMore] = useState(false)
  const [auditTrailError, setAuditTrailError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncedAt, setSyncedAt] = useState<number | null>(null)
  useEffect(() => { setPreciseRole(getPreciseRole() ?? 'STAFF') }, [])
  useEffect(() => {
    if (role !== 'admin') return
    // Admins see the whole system's recorded actions here (staff only ever see their own).
    api.get<AuditTrailPage>(`/audit-trail?limit=${ADMIN_TRAIL_PAGE_SIZE}`)
      .then(page => { setAuditTrail(page.items); setAuditTrailCursor(page.nextCursor) })
      .catch(err => { setAuditTrail([]); setAuditTrailError(apiErrorMessage(err, 'Could not load the audit trail.')) })
  }, [role])
  useEffect(() => {
    // The overview that gives staff their department name has a different shape for admins, so resolve it from the list.
    if (role !== 'admin' || !departmentId) return
    api.get<{ id: string; name: string }[]>('/departments').then(list => setDepartmentName(list.find(d => d.id === departmentId)?.name ?? '')).catch(() => {})
  }, [role, departmentId])
  useEffect(() => {
    if (role !== 'staff') return
    // Same overview endpoint Upload uses for the department's display name; /me/profile only carries its id.
    api.get<{ department?: { name: string } }>('/dashboard/overview').then(d => setDepartmentName(d.department?.name ?? '')).catch(() => {})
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
      setActivityLogs(logs.items)
      setActivityCursor(logs.nextCursor)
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

  /** "Download Data Log": the signed-in person's own audit entries as CSV. */
  const downloadDataLog = async () => {
    setActivityError('')
    try {
      const allLogs = [...activityLogs]
      let cursor = activityCursor
      while (cursor) {
        const page = await api.get<ActivityLogPage>(`/me/activity-logs?limit=${ACTIVITY_PAGE_SIZE}&beforeTimestamp=${encodeURIComponent(cursor.timestamp)}&beforeId=${encodeURIComponent(cursor.id)}`)
        allLogs.push(...page.items)
        cursor = page.nextCursor
      }
      const rows = allLogs.map(log => ({
        timestamp: formatAuditTimestamp(log.time),
        user: employeeId,
        role: roleLabel,
        action: auditActionCode(log),
        resource: auditResource(log),
        description: log.title,
        ip_address: log.ip ?? '',
      }))
      const blob = new Blob([toCsv(rows)], { type: 'text/csv' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${employeeId || 'my'}-data-log.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setActivityError(apiErrorMessage(err, 'Could not download the complete activity log. Please try again.'))
    }
  }

  const handleSave = async () => {
    setSaveError('')
    // The number is optional: blank is simply not sent. Anything typed must be a full PH mobile number, and is
    // sent as +639XXXXXXXXX (the backend's @IsPhoneNumber() rejects the local 09... form).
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
    try {
      await api.patch('/me/profile', { fullName: savedName, email, ...(phone ? { phone: toE164(phone) } : {}) })
      // The server stores the address trimmed and lower-case, and the name trimmed, so show and remember them that way.
      const savedEmail = email.trim().toLowerCase()
      setDisplayName(savedName)
      setEmail(savedEmail)
      setPhone(toE164(phone))
      savedContact.current = { displayName: savedName, email: savedEmail, phone: toE164(phone) }
      updateUser({ fullName: savedName, email: savedEmail }) // so the navbar shows the new name right away
      setSaved(true)
      // Show "Saved!" briefly, then close the window (same as the password window: success message, then it closes).
      setTimeout(() => { setSaved(false); closeModal() }, 1400)
    } catch (err) {
      setSaveError(apiErrorMessage(err, 'Could not save changes. Please try again.'))
    }
  }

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
    }
    previousModal.current = activeModal
  }, [activeModal])

  useEffect(() => {
    if (!activeModal) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActiveModal(null)
        setPrivacyView('list')
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [activeModal])

  let pinErrorMessage = ''
  if (!newPin || !confirmPin) pinErrorMessage = '*Please fill in all fields.'
  else if (newPin.length < 4) pinErrorMessage = '*PIN must be at least 4 digits.'
  else if (newPin !== confirmPin) pinErrorMessage = '*New PIN does not match.'

  const handlePinInput = (setter: (v: string) => void) => (raw: string) => setter(raw.replace(/\D/g, '').slice(0, 6))

  const handleUpdatePin = async () => {
    setPinAttempted(true)
    setPinServerError('')
    if (pinErrorMessage) return
    try {
      await api.patch('/me/security/pin', { currentPin: currentPin || undefined, newPin })
      setPinSaved(true)
      setTimeout(() => {
        setPinSaved(false)
        setCurrentPin('')
        setNewPin('')
        setConfirmPin('')
        setPinAttempted(false)
        setPrivacyView('list')
      }, 1400)
    } catch (err) {
      setPinServerError(apiErrorMessage(err, 'Could not update PIN. Please try again.'))
    }
  }

  const removeDevice = async (id: string) => {
    setDevices(prev => prev.filter(d => d.id !== id))
    try {
      await api.delete(`/me/devices/${id}`)
    } catch {
      api.get<DeviceEntry[]>('/me/devices').then(setDevices).catch(() => {}) // out of sync — resync from the server
    }
  }

  const toggleDataPrivacy = (key: keyof typeof dataToggles) => {
    setDataToggles(prev => {
      const next = { ...prev, [key]: !prev[key] }
      api.patch('/me/privacy-settings', { [key]: next[key] }).catch(() => {})
      return next
    })
  }

  const inputStyle = { width: '100%', padding: '12px 16px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 14, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', transition: 'border-color 0.2s' }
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
                          <span style={{ fontSize: 13, color: '#5f6b7d', fontStyle: 'italic' }}>No signature saved</span>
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
                  { icon: Lock, color: '#4299e1', bg: '#ebf8ff', label: 'Change PIN', subtitle: 'Confirm sensitive actions', view: 'pin' as const },
                  { icon: Smartphone, color: '#047857', bg: '#f0fff4', label: 'Signed-in Devices', subtitle: 'Review and remove devices', view: 'devices' as const },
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
                  { label: 'Current Password', value: currentPassword, onChange: setCurrentPassword },
                  { label: 'New Password', value: newPassword, onChange: setNewPassword },
                  { label: 'Confirm New Password', value: confirmPassword, onChange: setConfirmPassword },
                ].map(f => (
                  <div key={f.label} style={{ marginBottom: 16 }}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>{f.label}</label>
                    <input
                      type="password"
                      value={f.value}
                      onChange={e => f.onChange(e.target.value)}
                      placeholder="••••••••"
                      style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 14, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', boxSizing: 'border-box', background: '#f8fafc' }}
                    />
                  </div>
                ))}
                {pwAttempted && pwErrorMessage && (
                  <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 16 }}>
                    {pwErrorMessage}
                  </motion.p>
                )}
                {pwAttempted && !pwErrorMessage && pwServerError && (
                  <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 16 }}>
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
                  {loginHistoryEntries.length === 0 && (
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
                {pendingChangeRequests.length === 0 && (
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
                        <div style={{ fontSize: 12, color: '#1f3151', marginBottom: 4 }}>{displayChangeValue(cr.fieldName, cr.currentValue)} → <strong>{displayChangeValue(cr.fieldName, cr.requestedValue)}</strong></div>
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
            disabled={row.action === 'download' && activityLogs.length === 0}
            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, background: '#fff', borderRadius: 16, padding: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 12, border: 'none', cursor: 'pointer', opacity: row.action === 'download' && activityLogs.length === 0 ? 0.6 : 1 }}
          >
            <div style={{ width: 38, height: 38, borderRadius: 10, background: row.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <row.icon size={18} color={row.color} />
            </div>
            <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: '#1f3151', letterSpacing: '0.02em', textTransform: 'uppercase', textAlign: 'left' }}>{row.label}</span>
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
                            <span style={{ fontSize: 13, color: '#5f6b7d', fontStyle: 'italic' }}>No signature saved</span>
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
                          { label: 'Current Password', value: currentPassword, onChange: setCurrentPassword },
                          { label: 'New Password', value: newPassword, onChange: setNewPassword },
                        ].map(f => (
                          <div key={f.label}>
                            <label style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 8 }}>{f.label}</label>
                            <input type="password" value={f.value} onChange={e => f.onChange(e.target.value)} placeholder="••••••••" style={inputStyle} onFocus={focusInput} onBlur={blurInput} />
                          </div>
                        ))}
                      </div>
                      <div style={{ marginBottom: 24, maxWidth: 320 }}>
                        <label style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 8 }}>Confirm New Password</label>
                        <input type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} placeholder="••••••••" style={inputStyle} onFocus={focusInput} onBlur={blurInput} />
                      </div>
                      {pwAttempted && pwErrorMessage && (
                        <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 20 }}>
                          {pwErrorMessage}
                        </motion.p>
                      )}
                      {pwAttempted && !pwErrorMessage && pwServerError && (
                        <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 20 }}>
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
                        {loginHistoryEntries.length === 0 && (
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
                    {pendingChangeRequests.length === 0 && (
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
                              <div style={{ fontSize: 13, color: '#1f3151', marginBottom: 4 }}>{displayChangeValue(cr.fieldName, cr.currentValue)} → <strong>{displayChangeValue(cr.fieldName, cr.requestedValue)}</strong></div>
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
                  { label: 'Department / Unit Assignment', value: departmentName || '—' },
                  { label: 'Official Email Address', value: email || '—' },
                  { label: 'Contact Number', value: phone || 'Not set' },
                  { label: 'APE Schedule', value: birthDate ? `Birth month · ${new Date(birthDate).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })}` : '—' },
                ].map(tile => (
                  <div key={tile.label} style={{ background: '#f7f9fc', border: '1px solid #e5e9f0', borderRadius: 12, padding: '14px 16px', minWidth: 0 }}>
                    <div style={{ fontSize: 11, fontWeight: 500, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{tile.label}</div>
                    <div title={tile.value} style={{ fontSize: 15, fontWeight: 700, color: '#111827', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tile.value}</div>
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
                <button onClick={downloadDataLog} disabled={activityLogs.length === 0}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 14px', background: '#f5e4ff', border: '1px solid #e2c6f7', borderRadius: 8, color: '#59197a', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: activityLogs.length === 0 ? 'default' : 'pointer', opacity: activityLogs.length === 0 ? 0.6 : 1 }}
                >
                  <Download size={15} aria-hidden="true" /> Download Data Log
                </button>
              </div>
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
                  {role === 'admin' ? 'Recent recorded actions across the system, from the append-only audit log' : 'Your own recorded actions, from the system\u2019s append-only audit log'}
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
                          <td title={log.title} style={{ padding: '0 12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{auditActionCode(log)}</td>
                          <td style={{ padding: '0 12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{auditResource(log)}</td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
            {role === 'admin' && auditTrailError && <div role="alert" style={{ padding: '16px 24px', fontSize: 13, fontWeight: 600, color: '#b42318' }}>{auditTrailError}</div>}
            {trailLoading && <p role="status" className="sr-only">Loading the audit trail</p>}
            {role === 'admin' && auditTrail !== null && auditTrail.length === 0 && !auditTrailError && <div style={{ padding: '28px 24px', textAlign: 'center', fontSize: 13, color: '#5f6b7d' }}>No activity recorded yet.</div>}
            {role === 'admin' && Boolean(auditTrailCursor) && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, padding: '14px 24px', borderTop: '1px solid #eef1f5' }}>
                <span style={{ fontSize: 13, color: '#55667e' }}>Showing {auditTrail?.length ?? 0} recorded entries</span>
                <button onClick={loadMoreAuditTrail} disabled={auditTrailLoadingMore} style={{ minHeight: 40, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: auditTrailLoadingMore ? 'wait' : 'pointer' }}>{auditTrailLoadingMore ? 'Loading…' : 'Load more'}</button>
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
                    : <span style={{ fontSize: 13, color: '#5f6b7d', fontStyle: 'italic' }}>No signature saved</span>}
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
              {[
                { icon: <User size={16} aria-hidden="true" />, label: 'Edit Contact Details', onClick: () => setActiveModal('account') },
                { icon: <Lock size={16} aria-hidden="true" />, label: 'Change PIN', onClick: () => { setActiveModal('privacy'); setPrivacyView('pin') } },
                { icon: <Smartphone size={16} aria-hidden="true" />, label: 'Signed-in Devices', onClick: () => { setActiveModal('privacy'); setPrivacyView('devices') } },
                { icon: <Eye size={16} aria-hidden="true" />, label: 'Data Privacy Settings', onClick: () => { setActiveModal('privacy'); setPrivacyView('data') } },
                { icon: <FileEdit size={16} aria-hidden="true" />, label: 'Request a Change', onClick: () => setActiveModal('changeRequests') },
                ...(role === 'admin' ? [{ icon: <Clock size={16} aria-hidden="true" />, label: 'Login History', onClick: () => { setAdminView('privacy'); setAdminPrivacyView('history') } }] : []),
                { icon: <LogOut size={16} aria-hidden="true" />, label: 'Log Out', onClick: handleLogout, danger: true },
              ].map(item => (
                <button key={item.label} onClick={item.onClick}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '0 14px', background: item.danger ? '#fff5f5' : '#f7f9fc', border: `1px solid ${item.danger ? '#fecdca' : '#e5e9f0'}`, borderRadius: 10, color: item.danger ? '#b42318' : '#374151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer', textAlign: 'left' }}
                >
                  {item.icon}<span style={{ flex: 1 }}>{item.label}</span>{!item.danger && <ChevronRight size={15} color="#94a3b8" aria-hidden="true" />}
                </button>
              ))}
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
              aria-labelledby="profile-modal-title"
              tabIndex={-1}
              style={{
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
                      {role === 'admin' ? 'Recent recorded actions across the system, from the append-only audit log' : 'Your own recorded actions, from the system\u2019s append-only audit log'}
                    </span>
                  )}
                </div>
                <button onClick={closeModal} aria-label="Close" style={{ width: 44, height: 44, borderRadius: '50%', background: '#f1f5f9', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5f6b7d', flexShrink: 0 }}>
                  <X size={14} />
                </button>
              </div>

              {activeModal === 'activity' && role !== 'admin' && (
                <div className="sm:hidden" style={{ padding: '12px 22px', borderBottom: '1px solid #e2e8f0', flexShrink: 0 }}>
                  <button onClick={downloadDataLog} disabled={activityLogs.length === 0}
                    style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, padding: '0 14px', background: '#f5e4ff', border: '1px solid #e2c6f7', borderRadius: 10, color: '#59197a', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: activityLogs.length === 0 ? 'default' : 'pointer', opacity: activityLogs.length === 0 ? 0.6 : 1 }}
                  >
                    <Download size={15} aria-hidden="true" /> Download Data Log
                  </button>
                </div>
              )}

              {activeModal === 'activity' && role !== 'admin' && (
                <div role="region" aria-label="All account activity" tabIndex={0} style={{ overflow: 'auto', minHeight: 0, flex: '1 1 auto', overscrollBehavior: 'contain' }}>
                  <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', tableLayout: 'fixed' }}>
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
                          <td title={log.title} style={{ padding: '0 12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{auditActionCode(log)}</td>
                          <td style={{ padding: '0 12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{auditResource(log)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!activityLoaded && <p role="status" className="sr-only">Loading your activity</p>}
                  {activityLoaded && activityLogs.length === 0 && !activityError && (
                    <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 13, padding: '28px 24px' }}>No activity recorded yet.</div>
                  )}
                  {activityError && <div role="alert" style={{ padding: '12px 24px', color: '#b42318', fontSize: 13 }}>{activityError}</div>}
                  {Boolean(activityCursor) && (
                    <div style={{ display: 'flex', justifyContent: 'center', padding: 16, borderTop: '1px solid #eef1f5' }}>
                      <button onClick={loadMoreActivityLogs} disabled={activityLoadingMore} style={{ minHeight: 44, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: activityLoadingMore ? 'wait' : 'pointer' }}>{activityLoadingMore ? 'Loading…' : 'Load more activity'}</button>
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
                  {Boolean(auditTrailCursor) && (
                    <div style={{ display: 'flex', justifyContent: 'center', padding: 16, borderTop: '1px solid #eef1f5' }}>
                      <button onClick={loadMoreAuditTrail} disabled={auditTrailLoadingMore} style={{ minHeight: 44, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: auditTrailLoadingMore ? 'wait' : 'pointer' }}>{auditTrailLoadingMore ? 'Loading…' : 'Load more'}</button>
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
                </div>
              )}

              {activeModal === 'privacy' && privacyView === 'pin' && (
                <div>
                  <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 20 }}>
                    Secure your account with a unique lockpin. You&apos;ll use this PIN to confirm sensitive actions.
                  </p>
                  {[
                    { label: 'Current PIN', value: currentPin, onChange: handlePinInput(setCurrentPin) },
                    { label: 'New PIN', value: newPin, onChange: handlePinInput(setNewPin) },
                    { label: 'Confirm New PIN', value: confirmPin, onChange: handlePinInput(setConfirmPin) },
                  ].map(f => (
                    <div key={f.label} style={{ marginBottom: 16 }}>
                      <label style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>{f.label}</label>
                      <input
                        type="password"
                        inputMode="numeric"
                        value={f.value}
                        onChange={e => f.onChange(e.target.value)}
                        placeholder="••••"
                        style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 15, letterSpacing: '0.3em', fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', boxSizing: 'border-box', background: '#f8fafc' }}
                      />
                    </div>
                  ))}
                  {pinAttempted && pinErrorMessage && (
                    <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 16 }}>
                      {pinErrorMessage}
                    </motion.p>
                  )}
                  {pinAttempted && !pinErrorMessage && pinServerError && (
                    <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 16 }}>
                      {pinServerError}
                    </motion.p>
                  )}
                  <button
                    onClick={handleUpdatePin}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                  >
                    <AnimatePresence mode="wait">
                      {pinSaved
                        ? <motion.span key="saved" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Check size={15} /> PIN Updated!</motion.span>
                        : <motion.span key="save" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>Update PIN</motion.span>
                      }
                    </AnimatePresence>
                  </button>
                </div>
              )}

              {activeModal === 'privacy' && privacyView === 'devices' && (
                <div>
                  <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 16 }}>
                    View and authenticate devices linked to your VMMC profile.
                  </p>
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
                          <span style={{ fontSize: 12, fontWeight: 800, color: '#047857', background: '#e6f9ee', borderRadius: 999, padding: '4px 8px', textTransform: 'uppercase', flexShrink: 0, whiteSpace: 'nowrap' }}>This Device</span>
                        ) : (
                          <button onClick={() => removeDevice(d.id)} style={{ fontSize: 12, fontWeight: 800, color: '#b42318', background: 'none', border: 'none', cursor: 'pointer', textTransform: 'uppercase', flexShrink: 0, minHeight: 44, padding: '0 4px', display: 'flex', alignItems: 'center' }}>Remove</button>
                        )}
                      </div>
                    ))}
                    {devices.length === 0 && (
                      <div style={{ textAlign: 'center', color: '#5f6b7d', fontSize: 12, padding: '20px 0' }}>No other devices registered.</div>
                    )}
                  </div>
                </div>
              )}

              {activeModal === 'privacy' && privacyView === 'data' && (
                <div>
                  <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.6, marginBottom: 4 }}>
                    Enforce health registry encryption and adjust data telemetry visibility rules.
                  </p>
                  <div>
                    {dataPrivacyOptions.map((opt, i) => (
                      <div key={opt.key} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 0', borderTop: i > 0 ? '1px solid #e2e8f0' : 'none' }}>
                        <div style={{ flex: 1 }}>
                          <div id={`dp-label-${opt.key}`} style={{ fontSize: 13, fontWeight: 700, color: '#1f3151', marginBottom: 2 }}>{opt.label}</div>
                          <div style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.4 }}>{opt.desc}</div>
                        </div>
                        <ToggleSwitch checked={dataToggles[opt.key]} onChange={() => toggleDataPrivacy(opt.key)} labelledBy={`dp-label-${opt.key}`} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeModal === 'account' && (
                <div>
                  {[
                    { id: 'acct-name', label: 'Display Name', value: displayName, onChange: setDisplayName },
                    { id: 'acct-email', label: 'Email Address', value: email, onChange: setEmail },
                  ].map(f => (
                    <div key={f.label} style={{ marginBottom: 16 }}>
                      <label htmlFor={f.id} style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>{f.label}</label>
                      <input
                        id={f.id}
                        value={f.value}
                        onChange={e => f.onChange(e.target.value)}
                        style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', boxSizing: 'border-box', background: '#f8fafc' }}
                      />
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
                        placeholder="9XX XXX XXXX"
                        value={toNationalDigits(phone)}
                        onChange={e => setPhone(toE164(e.target.value))}
                        className="placeholder:text-[#767676]"
                        style={{ flex: 1, minWidth: 0, padding: '12px 14px 12px 8px', border: 'none', fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', background: 'transparent' }}
                      />
                    </div>
                  </div>
                  {saveError && (
                    <p role="alert" style={{ fontSize: 12, fontWeight: 700, color: '#c53030', marginBottom: 12 }}>{saveError}</p>
                  )}
                  <button
                    onClick={handleSave}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: 'pointer', marginTop: 4 }}
                  >
                    <AnimatePresence mode="wait">
                      {saved
                        ? <motion.span key="saved" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Check size={15} /> Saved!</motion.span>
                        : <motion.span key="save" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>Save Changes</motion.span>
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
                      <input id={f.id} type="password" autoComplete={f.autoComplete} value={f.value} onChange={e => f.onChange(e.target.value)}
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
                      style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', boxSizing: 'border-box', background: '#f8fafc' }}
                    >
                      {EDITABLE_FIELDS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                  </div>

                  <div style={{ marginBottom: 12 }}>
                    <label htmlFor="cr-value" style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#5f6b7d', marginBottom: 6 }}>New Value</label>
                    {crFieldName === 'employment_status' ? (
                      // A fixed list, not free text: every report and the sign-in check treat exactly "Active" as active.
                      <select
                        id="cr-value"
                        value={crRequestedValue}
                        onChange={e => setCrRequestedValue(e.target.value)}
                        style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', boxSizing: 'border-box', background: '#f8fafc' }}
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
                        placeholder={crFieldName === 'department_code' ? 'e.g. RAD' : ''}
                        style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', boxSizing: 'border-box', background: '#f8fafc' }}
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
                      style={{ width: '100%', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', outline: 'none', resize: 'none', boxSizing: 'border-box', background: '#f8fafc' }}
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
                  {myChangeRequests.length === 0 && (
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
                        <div style={{ fontSize: 12, color: '#5f6b7d' }}>{displayChangeValue(cr.fieldName, cr.currentValue)} → {displayChangeValue(cr.fieldName, cr.requestedValue)}</div>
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
