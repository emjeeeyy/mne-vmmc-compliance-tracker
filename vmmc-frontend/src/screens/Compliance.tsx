'use client'

import { useState, useEffect, useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { Search, X, Download, HelpCircle, FileText, FileCheck, Folder, CalendarDays, UserCheck, ShieldCheck } from 'lucide-react'
import { fadeRise } from '@/lib/motion'
import { getPreciseRole, getUser, type PreciseRole } from '@/lib/auth'
import { api, ApiError, ApiConnectionError } from '@/lib/api'
import { registryTitle } from '@/lib/registry'
import { cardTag, CLEARANCE_VIEWS, DEFAULT_CLEARANCE_VIEW, dueLine, filterSection, parseSectionFilter, sectionCounts, SECTION_FILTERS, SECTION_SEARCH_PLACEHOLDER, stripColor, viewButtonLabel, type ClearanceView, type SectionBucket, type SectionFilter } from '@/lib/section-registry'
import { isOpenRejection, resendPathFor, reviewedByLabel, submittedOn } from '@/lib/document-history'
import DocumentRowActions, { QUIET_REJECTED } from '@/components/DocumentRowActions'
import { SkeletonBlock, SkeletonBorderedCard, SkeletonListRow, SkeletonMobileStaffCard, SkeletonRegion, SkeletonStaffCard, SkeletonTableRows, type SkeletonColumn } from '@/components/Skeleton'
import ModulesRegistry from './ModulesRegistry'
import { formInputClass } from '@/lib/form-classes'
import ToneTag from '@/components/ToneTag'
import ViewSwitch from '@/components/ViewSwitch'
import { useDialogFocus } from '@/lib/useDialogFocus'
import { StaffRecordPrintModal } from './RegistryModals'

type Status = 'Cleared' | 'Infiltrate (L)' | 'Not Detected' | 'Detected' | '—'

interface StaffMember {
  name: string; dept: string; id: string; role: string
  xray: Status; genexpert: Status; exam: string; strip: string
  slaStatus: 'COMPLIANT' | 'PENDING' | 'NON_COMPLIANT' | 'OVERDUE'
  /** The tracker row this card was made from, kept whole for the printable record. */
  entry: TrackerEntry
}

/** Backend shape from GET /compliance/tracker, /compliance/employees/:id/dossier, /me/compliance-summary. */
interface TrackerEntry {
  employeeId: string
  fullName: string
  jobTitle: string | null
  department: { id: string; name: string; code: string }
  status: 'COMPLIANT' | 'PENDING' | 'NON_COMPLIANT' | 'OVERDUE'
  clinicalStatus: 'COMPLIANT' | 'CRITICAL' | 'PENDING'
  dueDate: string
  /** Where the exam stands in one word, worked out on the server. Optional: an older backend does not send it. */
  bucket?: SectionBucket
  cxrResult: 'CLEARED' | 'INFILTRATE' | 'PENDING' | 'NOT_APPLICABLE'
  genexpertResult: 'NOT_DETECTED' | 'DETECTED' | 'PENDING' | 'NOT_APPLICABLE'
  examDate: string | null
}

function formatExamDate(examDate: string | null) {
  if (!examDate) return '—'
  const d = new Date(examDate)
  return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }).toUpperCase().replace(',', ',')
}

function toCxrStatus(result: TrackerEntry['cxrResult']): Status {
  if (result === 'CLEARED') return 'Cleared'
  if (result === 'INFILTRATE') return 'Infiltrate (L)'
  return '—'
}

function toGenexpertStatus(result: TrackerEntry['genexpertResult']): Status {
  if (result === 'NOT_DETECTED') return 'Not Detected'
  if (result === 'DETECTED') return 'Detected'
  return '—'
}

function toStaffMember(entry: TrackerEntry): StaffMember {
  return {
    name: entry.fullName,
    dept: entry.department.name,
    id: entry.employeeId,
    role: entry.jobTitle ?? '',
    xray: toCxrStatus(entry.cxrResult),
    genexpert: toGenexpertStatus(entry.genexpertResult),
    exam: formatExamDate(entry.examDate),
    strip: stripColor(entry),
    slaStatus: entry.status,
    entry,
  }
}

/** The tag every card in the section registry carries: Cleared, Due Soon, Overdue or Critical (the paper's unit head screen asks
 * for a tag on every personnel card). The words say it; the colour only repeats them. */
function StatusTag({ entry }: { entry: TrackerEntry }) {
  return <ToneTag {...cardTag(entry)} />
}

/** The status filter chips, with how many people each holds, and a line saying how many are shown. */
function SectionFilterChips({ value, counts, onChange, shown, loading }: { value: SectionFilter; counts: Record<SectionFilter, number>; onChange: (next: SectionFilter) => void; shown: number; loading: boolean }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <div role="group" aria-label="Show staff by status" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {SECTION_FILTERS.map(f => {
          const active = value === f.value
          return (
            <button
              key={f.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(f.value)}
              style={{ minHeight: 44, padding: '10px 16px', border: 'none', borderRadius: 999, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 800, letterSpacing: '0.02em', textTransform: 'uppercase', whiteSpace: 'nowrap', background: active ? '#1d3d93' : '#fff', color: active ? '#fff' : '#5a6678', boxShadow: active ? 'none' : '0 2px 6px rgba(0,0,0,0.04)' }}
            >
              {f.label}
              <span style={{ fontWeight: 700, opacity: 0.85 }}>{counts[f.value]}</span>
            </button>
          )
        })}
      </div>
      <p role="status" style={{ margin: '10px 4px 0', fontSize: 12, color: '#5f6b7d', minHeight: 16 }}>
        {loading ? '' : `Showing ${shown} of ${counts.ALL} staff`}
      </p>
    </div>
  )
}

function PulseDot({ alert, color }: { alert: boolean, color: string }) {
  if (!alert) {
    return <span style={{ width: 8, height: 8, borderRadius: '50%', background: color, display: 'inline-block' }} />
  }
  return (
    <span style={{ position: 'relative', width: 8, height: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <motion.span
        animate={{ scale: [1, 2, 1], opacity: [0.6, 0, 0.6] }}
        transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
        style={{ position: 'absolute', width: 8, height: 8, borderRadius: '50%', background: color, display: 'block' }}
      />
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: color, display: 'block', position: 'relative', zIndex: 1 }} />
    </span>
  )
}

function StatusBadge({ status }: { status: Status }) {
  if (status === '—') return <span style={{ color: '#5f6b7d', fontSize: 12, paddingRight: 10 }}>—</span>
  const isAlert = status === 'Infiltrate (L)' || status === 'Detected'
  const bgColor = isAlert ? '#fff5f5' : '#f0fff4'
  const textColor = isAlert ? '#c53030' : '#276749'
  const borderColor = isAlert ? '#feb2b2' : '#9ae6b4'
  const dotColor = isAlert ? '#e53e3e' : '#38a169'

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: bgColor, color: textColor, border: `1px solid ${borderColor}`, borderRadius: 999, padding: '4px 10px', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
      <PulseDot alert={isAlert} color={dotColor} />
      {status}
    </span>
  )
}

function StaffCard({ staff, index, onView }: { staff: StaffMember; index: number; onView: () => void }) {
  const edge = staff.strip
  const due = dueLine(staff.entry)
  const parts = staff.exam !== '—' ? staff.exam.split(' ') : ['—']
  const examMonth = parts[0]
  const examRest = parts.slice(1).join(' ')

  return (
    <motion.div
      custom={index}
      variants={fadeRise}
      initial="hidden"
      animate="visible"
      whileHover={{ y: -4, boxShadow: '0 12px 32px rgba(0,0,0,0.08)' }}
      style={{ background: '#fff', borderRadius: 24, boxShadow: '0 4px 12px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', position: 'relative', display: 'flex', flexDirection: 'column' }}
    >
      {/* Thick tapered top arch */}
      <motion.div
        initial={{ opacity: 0, y: -5 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1], delay: index * 0.07 + 0.1 }}
        style={{
          position: 'absolute', top: -1, left: -1, right: -1, bottom: -1,
          borderTop: `10px solid ${edge}`,
          borderRadius: '24px',
          pointerEvents: 'none',
          zIndex: 0
        }}
      />

      <div style={{ padding: '32px 24px 24px', zIndex: 1, position: 'relative' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
          <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 20, fontWeight: 800, color: '#1f3151', lineHeight: 1.1, textTransform: 'uppercase' }}>{staff.name}</div>
          <span style={{ background: '#f1f5f9', color: '#4a5568', borderRadius: 999, padding: '4px 10px', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', flexShrink: 0 }}>{staff.dept}</span>
        </div>
        <div style={{ fontSize: 13, color: '#5f6b7d', marginBottom: 10, lineHeight: 1.5 }}>
          {staff.id}<br/>{staff.role}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
          <StatusTag entry={staff.entry} />
          {due && <span style={{ fontSize: 12, fontWeight: 600, color: '#5f6b7d' }}>{due}</span>}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderRadius: 12, padding: '10px 14px', marginBottom: 12 }}>
          <span style={{ fontSize: 12, fontWeight: 800, color: '#5f6b7d', letterSpacing: '0.05em', textTransform: 'uppercase' }}>CHEST X-RAY:</span>
          <StatusBadge status={staff.xray} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderRadius: 12, padding: '10px 14px', marginBottom: 24 }}>
          <span style={{ fontSize: 12, fontWeight: 800, color: '#5f6b7d', letterSpacing: '0.05em', textTransform: 'uppercase' }}>GENEXPERT:</span>
          <StatusBadge status={staff.genexpert} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 40 }}>
          {staff.exam !== '—' ? (
            <div style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.4 }}>
              Exam: <span style={{ color: '#1f3151', fontWeight: 800 }}>{examMonth}</span><br/><span style={{ color: '#1f3151', fontWeight: 800 }}>{examRest}</span>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: '#5f6b7d' }}>No exam on file</div>
          )}
          {/* Everyone has a button: the paper's own label where there is an exam to look at, a plain one where there is not. */}
          <motion.button
            onClick={onView}
            whileHover={{ filter: 'brightness(1.1)', scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            style={{ background: '#111827', color: '#fff', border: 'none', borderRadius: 10, padding: '10px 16px', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 600, cursor: 'pointer', textAlign: 'center', lineHeight: 1.3 }}
          >
            {staff.exam !== '—' ? <>View Official<br/>X-Ray PDF</> : viewButtonLabel(staff.entry)}
          </motion.button>
        </div>
      </div>
    </motion.div>
  )
}

function MobileStaffCard({ staff, index, onView }: { staff: StaffMember; index: number; onView: () => void }) {
  const edge = staff.strip
  const due = dueLine(staff.entry)
  const initials = staff.name.split(' ').map(n => n[0]).join('').slice(0, 2)

  return (
    <motion.div
      custom={index}
      variants={fadeRise}
      initial="hidden"
      animate="visible"
      style={{ background: '#fff', borderRadius: 20, borderLeft: `5px solid ${edge}`, boxShadow: '0 4px 12px rgba(0,0,0,0.05)', padding: 16, position: 'relative', marginBottom: 14 }}
    >
      <span style={{ position: 'absolute', top: 16, right: 16, width: 8, height: 8, borderRadius: '50%', background: edge }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
        <div style={{ width: 40, height: 40, borderRadius: 12, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, color: '#1f3151', flexShrink: 0 }}>
          {initials}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 15, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', lineHeight: 1.2 }}>{staff.name}</div>
          <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{staff.id} • {staff.role}</div>
          <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <StatusTag entry={staff.entry} />
            {due && <span style={{ fontSize: 12, fontWeight: 600, color: '#5f6b7d' }}>{due}</span>}
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
        {[{ label: 'CXR Result', status: staff.xray }, { label: 'GeneXpert', status: staff.genexpert }].map(f => {
          const isAlert = f.status === 'Infiltrate (L)' || f.status === 'Detected'
          let color = isAlert ? '#c53030' : '#276749'
          if (f.status === '—') color = '#a0aec0'
          return (
            <div key={f.label} style={{ background: '#f8fafc', borderRadius: 12, padding: '10px 12px' }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>{f.label}</div>
              <div style={{ fontSize: 12, fontWeight: 800, color, textTransform: 'uppercase' }}>{f.status}</div>
            </div>
          )
        })}
      </div>

      <button
        onClick={onView}
        style={{ width: '100%', background: '#111827', color: '#fff', border: 'none', borderRadius: 12, padding: '12px', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', cursor: 'pointer' }}
      >
        {viewButtonLabel(staff.entry)}
      </button>
    </motion.div>
  )
}

/** Backend shape from GET /me/documents (the owner's own history, including review outcome). */
interface MyDocument {
  id: string
  docType: string
  cxrResult: TrackerEntry['cxrResult']
  genexpertResult: TrackerEntry['genexpertResult']
  title: string | null
  reviewStatus: 'PENDING' | 'APPROVED' | 'REJECTED'
  uploadedAt: string
  reviewedBy: string | null
  rejectionReason: string | null
  reviewNotes?: string | null
  /** True on the one rejection per category that is still owed. Optional: an older backend does not send it. */
  sendAgain?: boolean
}

function documentTitle(doc: MyDocument) {
  if (doc.title?.trim()) return doc.title.trim()
  if (doc.docType === 'HEPB_TITER') return 'Hepatitis B Titer'
  if (doc.docType === 'IMMUNIZATION') return 'Immunization Certificate'
  const hasCxr = doc.cxrResult !== 'NOT_APPLICABLE'
  const hasGenexpert = doc.genexpertResult !== 'NOT_APPLICABLE'
  if (hasCxr && hasGenexpert) return 'Chest X-Ray & GeneXpert Result'
  if (hasCxr) return 'Chest X-Ray Result'
  if (hasGenexpert) return 'GeneXpert Result'
  return 'Annual Physical Exam'
}

/** Documents have UUIDs, not a sequential number — a short, stable reference derived from the id
 * gives staff something to quote to TB DOTS, like the mockup's "DOC-904". */
const documentRef = (id: string) => `DOC-${id.replace(/-/g, '').slice(0, 6).toUpperCase()}`
const categoryLabel = (docType: string) => (docType === 'HEPB_TITER' ? 'Hep B Titer' : docType === 'IMMUNIZATION' ? 'Immunization' : 'APE Exam')

const historyStatus: Record<MyDocument['reviewStatus'], { label: string; bg: string; color: string; border: string }> = {
  PENDING: { label: 'Pending Verification', bg: '#fef2c0', color: '#852202', border: '#fde68a' },
  APPROVED: { label: 'Verified & Cleared', bg: '#e0f3e6', color: '#004b2b', border: '#bfe5cc' },
  REJECTED: { label: 'Rejected', bg: '#fff1f0', color: '#b42318', border: '#fecdca' },
}

function StatusGlyph({ status, color }: { status: MyDocument['reviewStatus']; color: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink: 0 }}>
      <circle cx="8" cy="8" r="8" fill={color} />
      {status === 'APPROVED' && <path d="M4.6 8.2 7 10.5l4.4-4.6" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
      {status === 'PENDING' && <path d="M8 4.3V8.3l2.6 1.4" stroke="#fff" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
      {status === 'REJECTED' && <path d="m5.5 5.5 5 5m0-5-5 5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />}
    </svg>
  )
}

/** `quiet` is a rejection that is history now (an older one, or one already sent again): grey, so only what is still owed is red. */
function HistoryStatusPill({ status, quiet = false }: { status: MyDocument['reviewStatus']; quiet?: boolean }) {
  const s = quiet ? { ...historyStatus[status], ...QUIET_REJECTED } : historyStatus[status]
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 12px 0 8px', borderRadius: 999, background: s.bg, color: s.color, border: `1px solid ${s.border}`, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
      <StatusGlyph status={status} color={s.color} />
      {s.label}
    </span>
  )
}

const HISTORY_COLUMNS: { label: string; width: string; icon: ReactNode }[] = [
  // Mockup proportions, except Status gets ~2.5% more so the widest pill still fits at 1024px.
  { label: 'Document Title', width: '26.5%', icon: <FileText size={15} color="#788ba5" fill="#dbe3ee" /> },
  { label: 'Category', width: '13.4%', icon: <Folder size={15} color="#788ba5" fill="#788ba5" /> },
  { label: 'Submitted On', width: '16.4%', icon: <CalendarDays size={15} color="#788ba5" /> },
  { label: 'Verified By', width: '21.7%', icon: <UserCheck size={15} color="#788ba5" /> },
  { label: 'Status', width: '22%', icon: <ShieldCheck size={15} color="#788ba5" fill="#dbe3ee" /> },
]

/** One shape per history column, in the same order and at the same widths as HISTORY_COLUMNS, for the loading rows. */
const HISTORY_SKELETON_COLUMNS: SkeletonColumn[] = [
  { width: HISTORY_COLUMNS[0].width, kind: 'two-line' },
  { width: HISTORY_COLUMNS[1].width, kind: 'pill' },
  { width: HISTORY_COLUMNS[2].width, kind: 'line' },
  { width: HISTORY_COLUMNS[3].width, kind: 'line' },
  { width: HISTORY_COLUMNS[4].width, kind: 'pill' },
]

/** Staff's "My Clearance & Logs": every document they've submitted and where its verification stands.
 * Layout measured from the mockup at 1440 (4vw side margins, 54px header row, 75px rows).
 * `flush` is for a page that has something above it (a unit head's view switch): it then sits inside the page's own padding instead
 * of pulling itself up to the top edge. `failed` is a history that could not be read: it must not say "No submissions yet". */
function MySubmissionHistory({ documents, loading, failed = false, flush = false, onUpload, onSendAgain }: { documents: MyDocument[]; loading: boolean; failed?: boolean; flush?: boolean; onUpload: () => void; onSendAgain: (docType: string) => void }) {
  const empty = !loading && !failed && documents.length === 0
  return (
    <div className={flush ? undefined : 'sm:-mx-6 sm:-mt-6 lg:-mx-12 lg:-mt-12 sm:px-6 lg:px-[4vw]'} style={{ paddingTop: flush ? 0 : 'clamp(0px, 2.3vw, 44px)', fontFamily: 'Poppins,sans-serif' }}>
      <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible"
        style={{ background: '#fff', borderRadius: 18, padding: '26px 30px', boxShadow: '0 4px 8px rgba(15,23,42,0.2)' }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, height: 28, padding: '0 16px 0 12px', borderRadius: 999, background: '#fef2c0', color: '#841f00', fontSize: 12, fontWeight: 600 }}>
          <FileCheck size={14} strokeWidth={2.4} aria-hidden="true" /> Submission History
        </span>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: '#111827', lineHeight: 1.3, margin: '16px 0 0' }}>My Submitted Documents &amp; Verification Status</h1>
        <p style={{ fontSize: 13, color: '#55667e', lineHeight: 1.5, margin: '4px 0 0' }}>Track the real-time status of health documents you have submitted to TB DOTS for verification.</p>
      </motion.div>

      {/* Laptop / desktop: the mockup's table. Below lg the Status column would be scrolled out of view,
          so smaller screens get the card list instead; the minWidth is only a safety net. */}
      <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" className="hidden lg:block"
        style={{ marginTop: 24, background: '#fff', borderRadius: 16, border: '1px solid #e5e9f0', boxShadow: '0 4px 8px rgba(15,23,42,0.14)', overflow: 'hidden' }}
      >
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <caption className="sr-only">Your submitted health documents and their verification status</caption>
            <colgroup>{HISTORY_COLUMNS.map(c => <col key={c.label} style={{ width: c.width }} />)}</colgroup>
            <thead>
              <tr style={{ background: '#f4f7fb', height: 54 }}>
                {HISTORY_COLUMNS.map((c, i) => (
                  <th key={c.label} scope="col" style={{ textAlign: 'left', padding: i === 0 ? '0 12px 0 20px' : '0 12px', fontSize: 13, fontWeight: 600, color: '#1a2b41', letterSpacing: '0.04em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>{c.icon}{c.label}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading && <SkeletonTableRows columns={HISTORY_SKELETON_COLUMNS} rows={3} rowHeight={75} firstPadding="12px 12px 12px 27px" />}
              {!loading && documents.map(doc => (
                <tr key={doc.id} style={{ height: 75, borderTop: '1px solid #eef1f5' }}>
                  <td style={{ padding: '12px 12px 12px 27px' }}>
                    <div title={documentTitle(doc)} style={{ fontSize: 14, fontWeight: 600, color: '#111111', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{documentTitle(doc)}</div>
                    <div style={{ fontSize: 11, color: '#64748b', marginTop: 1, letterSpacing: '0.02em' }}>{documentRef(doc.id)}</div>
                  </td>
                  <td style={{ padding: '0 12px' }}>
                    <span style={{ display: 'inline-block', background: '#eef3f8', color: '#262c38', borderRadius: 6, padding: '5px 16px', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>{categoryLabel(doc.docType)}</span>
                  </td>
                  <td style={{ padding: '0 12px', fontSize: 14, color: '#5f6368', whiteSpace: 'nowrap' }}>{submittedOn(doc.uploadedAt)}</td>
                  <td style={{ padding: '0 12px', fontSize: 14, color: '#5f6368', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{reviewedByLabel(doc)}</td>
                  <td style={{ padding: '12px 12px 12px 12px' }}>
                    <HistoryStatusPill status={doc.reviewStatus} quiet={doc.reviewStatus === 'REJECTED' && !isOpenRejection(doc)} />
                    {doc.reviewStatus === 'REJECTED' && doc.rejectionReason && (
                      <div style={{ fontSize: 12, color: isOpenRejection(doc) ? '#b42318' : QUIET_REJECTED.color, marginTop: 4, lineHeight: 1.35 }}>Reason: {doc.rejectionReason}</div>
                    )}
                    {doc.reviewStatus === 'APPROVED' && doc.reviewNotes && (
                      <div style={{ fontSize: 12, color: '#4b5563', marginTop: 4, lineHeight: 1.35 }}>Reviewer note: {doc.reviewNotes}</div>
                    )}
                    <div style={{ marginTop: 8 }}><DocumentRowActions doc={doc} onSendAgain={() => onSendAgain(doc.docType)} minHeight={40} /></div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {empty && <EmptyHistory onUpload={onUpload} />}
      </motion.div>

      {/* Phones and tablets: the same rows as cards (one column on phones, two on tablets). */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4 sm:mt-6 lg:hidden">
        {loading && [0, 1].map(i => (
          <SkeletonBorderedCard key={i} height={136}>
            <SkeletonBlock width="62%" height={15} />
            <SkeletonBlock width="48%" height={11} style={{ marginTop: 5 }} />
            <SkeletonBlock width={92} height={26} radius={999} style={{ marginTop: 10 }} />
            <SkeletonBlock width="70%" height={12} style={{ marginTop: 10 }} />
          </SkeletonBorderedCard>
        ))}
        {!loading && documents.map(doc => (
          <div key={doc.id} style={{ background: '#fff', borderRadius: 14, border: '1px solid #e5e9f0', padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#111111' }}>{documentTitle(doc)}</div>
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>{documentRef(doc.id)} · {categoryLabel(doc.docType)}</div>
              </div>
            </div>
            <div style={{ marginTop: 10 }}><HistoryStatusPill status={doc.reviewStatus} quiet={doc.reviewStatus === 'REJECTED' && !isOpenRejection(doc)} /></div>
            {doc.reviewStatus === 'REJECTED' && doc.rejectionReason && (
              <div style={{ fontSize: 12, color: isOpenRejection(doc) ? '#b42318' : QUIET_REJECTED.color, marginTop: 6 }}>Reason: {doc.rejectionReason}</div>
            )}
            {doc.reviewStatus === 'APPROVED' && doc.reviewNotes && (
              <div style={{ fontSize: 12, color: '#4b5563', marginTop: 6 }}>Reviewer note: {doc.reviewNotes}</div>
            )}
            <div style={{ fontSize: 12, color: '#5f6368', marginTop: 10 }}>Submitted {submittedOn(doc.uploadedAt)} · {reviewedByLabel(doc)}</div>
            <div style={{ marginTop: 10 }}><DocumentRowActions doc={doc} onSendAgain={() => onSendAgain(doc.docType)} /></div>
          </div>
        ))}
        {empty && <div className="sm:col-span-2" style={{ background: '#fff', borderRadius: 14, border: '1px solid #e5e9f0' }}><EmptyHistory onUpload={onUpload} /></div>}
      </div>
    </div>
  )
}

function EmptyHistory({ onUpload }: { onUpload: () => void }) {
  return (
    <div style={{ padding: '40px 20px', textAlign: 'center' }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: '#111827' }}>No submissions yet</div>
      <div style={{ fontSize: 13, color: '#5f6b7d', marginTop: 4 }}>Documents you submit to TB DOTS will appear here with their verification status.</div>
      <button onClick={onUpload} style={{ marginTop: 16, height: 40, padding: '0 22px', background: '#006042', color: '#fff', border: 'none', borderRadius: 8, fontFamily: 'Poppins,sans-serif', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
        Submit Health Documents
      </button>
    </div>
  )
}
interface Department { id: string; name: string; code: string }

const ALL_DEPARTMENTS = 'All Departments'

/** Mobile's filter chips fit a few shortened department names to save space
 * ("Pulmonary Medicine" -> "Pulmonary", "Gastroenterology" -> "Gastro"); any department not in this list just uses its
 * real name unshortened. These are the sections of the TB DOTS program (the client's list, December 2026). */
const MOBILE_CHIP_LABEL_OVERRIDES: Record<string, string> = {
  'Pulmonary Medicine': 'Pulmonary',
  Gastroenterology: 'Gastro',
  'Heart Institute': 'Heart',
}
function toMobileChipLabel(name: string): string {
  return MOBILE_CHIP_LABEL_OVERRIDES[name] ?? name
}

type AdminStatus = 'Compliant' | 'Critical' | 'Pending' | 'Non-Compliant'

interface AdminStaffEntry {
  name: string; dept: string; id: string; status: AdminStatus
}

function toAdminStatus(entry: TrackerEntry): AdminStatus {
  if (entry.clinicalStatus === 'CRITICAL') return 'Critical'
  if (entry.status === 'COMPLIANT') return 'Compliant'
  if (entry.status === 'OVERDUE' || entry.status === 'NON_COMPLIANT') return 'Non-Compliant'
  return 'Pending'
}

function toAdminStaffEntry(entry: TrackerEntry): AdminStaffEntry {
  return {
    name: entry.fullName,
    dept: entry.department.name,
    id: entry.employeeId,
    status: toAdminStatus(entry),
  }
}

const adminStatusStyles: Record<AdminStatus, { bg: string; color: string }> = {
  Compliant: { bg: '#e6f9ee', color: '#006b36' },
  Critical: { bg: '#fff5f5', color: '#c53030' },
  Pending: { bg: '#fffbea', color: '#b7791f' },
  'Non-Compliant': { bg: '#f1f5f9', color: '#4a5568' },
}

const statusGuideRows: { label: string; bg: string; border: string; color: string; desc: string }[] = [
  { label: 'COMPLIANT', bg: '#e6f9ee', border: '#9ae6b4', color: '#006b36', desc: 'An approved, clean result (a clear chest X-ray or a GeneXpert that was not detected) is on file, reviewed and signed, or a positive result whose critical case was closed after the physician cleared the person. The clearance counts for the current annual cycle.' },
  { label: 'CRITICAL', bg: '#fff5f5', border: '#feb2b2', color: '#c53030', desc: 'An approved result was positive (an infiltrate on the chest X-ray or a detected GeneXpert), so it needs clinical review. The status stays until an administrator records the physician’s clearance and closes the case. No clearance certificate is issued for a positive result.' },
  { label: 'PENDING', bg: '#fffbea', border: '#f6e05e', color: '#b7791f', desc: "This year's clearance window has not opened yet, so nothing is due. The status changes when the window opens." },
  { label: 'NON-COMPLIANT', bg: '#f1f5f9', border: '#cbd5e0', color: '#4a5568', desc: 'The window is open (or the birthday or the end of the birth month has passed) and no result has been approved yet. A document that is still waiting for review, or was rejected, does not clear the person. Reminders continue until a result is approved.' },
]

function apiErrorMessage(err: unknown, fallback: string) {
  if (err instanceof ApiError) return err.message || fallback
  if (err instanceof ApiConnectionError) return 'Connection is slow — retrying…'
  return fallback
}

/** The signed-in person's own submission history (GET /me/documents): fetched the first time `wanted` is true, and fetched again on
 * a later visit only if that try failed. Staff always want it; a unit head wants it while "My Clearance" is open. Until the first
 * answer `loading` is true, so the page shows loading rows and never "No submissions yet". */
function useMySubmissions(wanted: boolean) {
  const [documents, setDocuments] = useState<MyDocument[]>([])
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [error, setError] = useState('')
  const loaded = useRef(false)

  useEffect(() => {
    if (!wanted || loaded.current) return
    let cancelled = false
    setState('loading')
    setError('')
    api
      .get<MyDocument[]>('/me/documents')
      .then((data) => { if (!cancelled) { setDocuments(data); loaded.current = true; setState('ready') } })
      .catch((err) => { if (!cancelled) { setError(apiErrorMessage(err, 'Could not load your submissions.')); setState('error') } })
    return () => { cancelled = true }
  }, [wanted])

  return { documents, error, loading: state === 'idle' || state === 'loading' }
}

function ErrorBanner({ message }: { message: string }) {
  if (!message) return null
  return (
    <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} style={{ background: '#fff5f5', border: '1px solid #feb2b2', color: '#c53030', borderRadius: 14, padding: '12px 16px', fontSize: 12, fontWeight: 700, marginBottom: 16 }}>
      {message}
    </motion.div>
  )
}

/** The overlay of a unit head's Staff Record window, and the dialog itself: it is named after the person, moves focus in, keeps
 * Tab inside, closes on Escape and gives focus back to the card that opened it (lib/useDialogFocus.ts). `suspended` is for while
 * the printable record is open on top of it: that window then owns Escape and Tab. The phone and desktop cards are its children
 * (only one of them is shown), so the one dialog serves both. */
function StaffRecordBackdrop({ label, onClose, suspended, children }: { label: string; onClose: () => void; suspended: boolean; children: ReactNode }) {
  const dialogRef = useDialogFocus<HTMLDivElement>({ onClose, suspended })
  return (
    <motion.div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, backdropFilter: 'blur(4px)', outline: 'none' }}
      onClick={onClose}
    >
      {children}
    </motion.div>
  )
}

const ADMIN_PHONE_VIEWS: { value: 'directory' | 'modules'; label: string }[] = [
  { value: 'directory', label: 'Staff Directory' },
  { value: 'modules', label: 'Health Modules' },
]

export default function Compliance() {
  const router = useRouter()
  const [search, setSearch] = useState('')
  const [dept, setDept] = useState(ALL_DEPARTMENTS)
  const [statusFilter, setStatusFilter] = useState<SectionFilter>('ALL')
  const [selectedStaff, setSelectedStaff] = useState<StaffMember | null>(null)
  // The printable record opens on top of the staff record window, which stays open underneath until it is closed.
  const [printStaff, setPrintStaff] = useState<StaffMember | null>(null)
  const [preciseRole, setPreciseRole] = useState<PreciseRole | null>(null)
  const [showStatusGuide, setShowStatusGuide] = useState(false)
  const [departments, setDepartments] = useState<Department[]>([])
  // Admin phone only: the simple Staff Directory (default) or the Health Modules registry the desktop shows.
  const [adminPhoneView, setAdminPhoneView] = useState<'directory' | 'modules'>('directory')

  // Only a unit head or admin may list departments (it feeds their department filter); a staff member would just get a 403.
  useEffect(() => {
    if (!preciseRole || preciseRole === 'STAFF') return
    api.get<Department[]>('/departments').then(setDepartments).catch(() => {})
  }, [preciseRole])

  const mobileDeptFilters = [
    { label: 'All Units', value: ALL_DEPARTMENTS },
    ...departments.map(d => ({ label: toMobileChipLabel(d.name), value: d.name })),
  ]

  const [tracker, setTracker] = useState<TrackerEntry[]>([])
  const [loading, setLoading] = useState(true)
  // A unit head has two views here: their section's registry (the one the page opens on) and their own submission history, the page staff have.
  const [clearanceView, setClearanceView] = useState<ClearanceView>(DEFAULT_CLEARANCE_VIEW)
  const showingMine = preciseRole === 'STAFF' || (preciseRole === 'UNIT_HEAD' && clearanceView === 'mine')
  const mine = useMySubmissions(showingMine)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    setPreciseRole(getPreciseRole())
    // The dashboard's tiles and its "see all" link open the registry on one word already (?status=OVERDUE).
    setStatusFilter(parseSectionFilter(new URLSearchParams(window.location.search).get('status')))
  }, [])

  // The administrator's phone directory searches on the server; a unit head's whole section is small enough to fetch once and
  // search and filter on the screen, which also keeps the counts on the filter chips steady while someone types.
  const serverSearch = preciseRole === 'ADMIN' ? search.trim() : ''

  // Punch-list B: STAFF only ever sees their own dossier — the Tracker/Directory
  // (and department filtering) is gated to UNIT_HEAD/ADMIN at the API layer too.
  useEffect(() => {
    if (!preciseRole) return

    // Staff have no registry to load: their own history comes from useMySubmissions.
    if (preciseRole === 'STAFF') return

    let cancelled = false
    const timeout = setTimeout(() => {
      setLoading(true)
      setErrorMessage('')
      const params = new URLSearchParams()
      if (serverSearch) params.set('search', serverSearch)
      if (dept !== ALL_DEPARTMENTS) {
        const code = departments.find(d => d.name === dept)?.code
        if (code) params.set('department', code)
      }
      const qs = params.toString()
      api
        .get<TrackerEntry[]>(`/compliance/tracker${qs ? `?${qs}` : ''}`)
        .then((data) => { if (!cancelled) setTracker(data) })
        .catch((err) => { if (!cancelled) setErrorMessage(apiErrorMessage(err, 'Could not load the tracker.')) })
        .finally(() => { if (!cancelled) setLoading(false) })
    }, 300)

    return () => { cancelled = true; clearTimeout(timeout) }
  }, [preciseRole, serverSearch, dept])

  const counts = sectionCounts(tracker)
  const filtered = (preciseRole === 'UNIT_HEAD' ? filterSection(tracker, search, statusFilter) : tracker).map(toStaffMember)
  const adminFiltered = tracker.map(toAdminStaffEntry)

  if (!preciseRole) return null

  // The unit head's own section, from the department list the page already loads (the session carries their department id).
  const myDepartmentName = departments.find(d => d.id === getUser()?.departmentId)?.name

  const unitHeadSwitch = <ViewSwitch label="Clearance view" options={CLEARANCE_VIEWS} value={clearanceView} onChange={setClearanceView} maxWidth={420} />
  const historyProps = { documents: mine.documents, loading: mine.loading, failed: Boolean(mine.error), onUpload: () => router.push('/upload'), onSendAgain: (docType: string) => router.push(resendPathFor(docType)) }

  // A unit head's own clearance: the page staff have, under the same switch as the registry.
  if (preciseRole === 'UNIT_HEAD' && clearanceView === 'mine') {
    return (
      <div>
        <ErrorBanner message={mine.error} />
        {unitHeadSwitch}
        <MySubmissionHistory {...historyProps} flush />
      </div>
    )
  }

  return (
    <div>
      <ErrorBanner message={preciseRole === 'STAFF' ? mine.error : errorMessage} />

      {preciseRole === 'STAFF' ? (
        <MySubmissionHistory {...historyProps} />
      ) : (
        <>
          {preciseRole === 'UNIT_HEAD' && unitHeadSwitch}
          {/* Mobile-native tracker (phones, < sm) */}
          <div className="sm:hidden">
            {preciseRole === 'ADMIN' ? (
              <>
                <ViewSwitch label="Clearance view" options={ADMIN_PHONE_VIEWS} value={adminPhoneView} onChange={setAdminPhoneView} />

                {adminPhoneView === 'directory' && (
                <>
                <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
                  <div>
                    <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: '#1f3151', margin: 0 }}>Staff Directory</h1>
                    <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', marginTop: 2 }}>Real-Time Personnel Status</div>
                  </div>
                  <button onClick={() => setShowStatusGuide(true)} aria-label="Help" style={{ width: 44, height: 44, borderRadius: '50%', background: '#f1f5f9', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5f6b7d', flexShrink: 0 }}>
                    <HelpCircle size={17} />
                  </button>
                </motion.div>

                <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ position: 'relative', marginBottom: 16 }}>
                  <Search size={16} color="#a0aec0" style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search by name or Employee ID..."
                    className={formInputClass} style={{ width: '100%', padding: '13px 16px 13px 42px', border: 'none', borderRadius: 999, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', background: '#fff', boxSizing: 'border-box', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}
                  />
                </motion.div>

                <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ display: 'flex', gap: 8, overflowX: 'auto', marginBottom: 18, paddingBottom: 2 }}>
                  {mobileDeptFilters.map(f => {
                    const active = dept === f.value
                    return (
                      <button
                        key={f.value}
                        onClick={() => setDept(f.value)}
                        style={{ flexShrink: 0, background: active ? '#1d3d93' : '#fff', color: active ? '#fff' : '#5a6678', border: 'none', borderRadius: 999, padding: '10px 18px', minHeight: 44, display: 'flex', alignItems: 'center', fontSize: 12, fontWeight: 700, letterSpacing: '0.02em', cursor: 'pointer', whiteSpace: 'nowrap', boxShadow: active ? 'none' : '0 2px 6px rgba(0,0,0,0.04)' }}
                      >
                        {f.label.toUpperCase()}
                      </button>
                    )
                  })}
                </motion.div>

                {loading && <SkeletonRegion label="Loading staff directory">{[0, 1, 2, 3, 4].map(i => <SkeletonListRow key={i} />)}</SkeletonRegion>}
                {!loading && adminFiltered.map((s, i) => {
                  const statusStyle = adminStatusStyles[s.status]
                  return (
                    <motion.div key={s.id} custom={i + 3} variants={fadeRise} initial="hidden" animate="visible" style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#fff', borderRadius: 16, padding: 14, boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 12 }}>
                      <div style={{ width: 40, height: 40, borderRadius: '50%', background: '#1f3151', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif', fontSize: 14, fontWeight: 800, color: '#fff', flexShrink: 0 }}>
                        {s.name[0]}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase' }}>{s.name}</div>
                        <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{s.dept.toUpperCase()} • {s.id}</div>
                      </div>
                      <span style={{ background: statusStyle.bg, color: statusStyle.color, borderRadius: 999, padding: '5px 12px', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', flexShrink: 0, whiteSpace: 'nowrap' }}>
                        {s.status}
                      </span>
                    </motion.div>
                  )
                })}
                {!loading && adminFiltered.length === 0 && (
                  <div style={{ textAlign: 'center', padding: '40px 0', color: '#5f6b7d', fontSize: 13 }}>No results found.</div>
                )}
                </>
                )}
              </>
            ) : (
              <>
                <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible" style={{ marginBottom: 16 }}>
                  <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: '#1f3151', margin: 0 }}>Staff Registry</h1>
                  {/* Same title as the desktop, with the head's own section under it (the plain "Your department" until the list answers). */}
                  <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', marginTop: 2 }}>{myDepartmentName || 'Your department'}</div>
                </motion.div>

                {/* Same search the desktop registry has (it was missing on the phone): the backend matches a name or an employee ID. */}
                <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ position: 'relative', marginBottom: 16 }}>
                  <Search size={16} color="#a0aec0" aria-hidden="true" style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    inputMode="search"
                    enterKeyHint="search"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    aria-label={SECTION_SEARCH_PLACEHOLDER}
                    placeholder={SECTION_SEARCH_PLACEHOLDER}
                    className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006042] placeholder:text-[#767676]"
                    style={{ width: '100%', padding: '13px 16px 13px 42px', minHeight: 44, border: 'none', borderRadius: 999, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', background: '#fff', boxSizing: 'border-box', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}
                  />
                </motion.div>

                <SectionFilterChips value={statusFilter} counts={counts} onChange={setStatusFilter} shown={filtered.length} loading={loading} />

                {loading && <SkeletonRegion label="Loading your department">{[0, 1, 2, 3].map(i => <SkeletonMobileStaffCard key={i} />)}</SkeletonRegion>}
                {!loading && filtered.map((staff, i) => (
                  <MobileStaffCard key={staff.id + staff.name} staff={staff} index={i + 2} onView={() => setSelectedStaff(staff)} />
                ))}
                {!loading && filtered.length === 0 && (
                  <div style={{ textAlign: 'center', padding: '40px 0', color: '#5f6b7d', fontSize: 13 }}>No results found.</div>
                )}
              </>
            )}
          </div>

          {/* Tablet / desktop tracker */}
          <div className={preciseRole === 'ADMIN' && adminPhoneView === 'modules' ? 'block' : 'hidden sm:block'}>
            {preciseRole === 'ADMIN' ? (
              <ModulesRegistry />
            ) : (
              <>
                <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible" style={{ marginBottom: 32 }}>
                  <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 26, fontWeight: 800, color: '#1f3151', marginBottom: 4 }}>{registryTitle(myDepartmentName)}</h1>
                  <p style={{ fontSize: 14, color: '#5f6b7d', marginBottom: 0 }}>Filter, inspect, and evaluate surveillance compliance status of personnel in your department.</p>
                </motion.div>

                <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4 rounded-3xl sm:rounded-full" style={{ marginBottom: 32, background: '#fff', padding: '16px 20px', boxShadow: '0 4px 16px rgba(0,0,0,0.05)' }}>
                  <div className="w-full sm:flex-1" style={{ position: 'relative' }}>
                    <Search size={16} color="#a0aec0" style={{ position: 'absolute', left: 20, top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder={SECTION_SEARCH_PLACEHOLDER}
                      aria-label={SECTION_SEARCH_PLACEHOLDER}
                      className={formInputClass} style={{ width: '100%', padding: '14px 20px 14px 48px', border: 'none', borderRadius: 999, fontSize: 14, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', background: '#f8fafc' }}
                    />
                  </div>
                </motion.div>

                <SectionFilterChips value={statusFilter} counts={counts} onChange={setStatusFilter} shown={filtered.length} loading={loading} />

                {loading && (
                  <SkeletonRegion label="Loading your department" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {[0, 1, 2, 3, 4, 5].map(i => <SkeletonStaffCard key={i} />)}
                  </SkeletonRegion>
                )}
                {!loading && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {filtered.map((staff, i) => <StaffCard key={staff.id + staff.name} staff={staff} index={i} onView={() => setSelectedStaff(staff)} />)}
                  </div>
                )}
                {!loading && filtered.length === 0 && (
                  <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--text-body)', fontSize: 14 }}>No results found.</div>
                )}
              </>
            )}
          </div>
        </>
      )}

      <AnimatePresence>
        {selectedStaff && (
          <StaffRecordBackdrop label={`Staff record for ${selectedStaff.name}`} onClose={() => setSelectedStaff(null)} suspended={printStaff !== null}>
            {/* Mobile-native staff record card (phones, < sm) */}
            <motion.div
              className="sm:hidden"
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              style={{ background: '#fff', borderRadius: 24, width: '100%', maxWidth: 360, padding: 22, boxShadow: '0 24px 48px rgba(0,0,0,0.2)' }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 15, fontWeight: 800, color: '#1f3151', letterSpacing: '0.02em', textTransform: 'uppercase' }}>Staff Record</span>
                <button type="button" onClick={() => setSelectedStaff(null)} aria-label="Close staff record" style={{ width: 44, height: 44, borderRadius: '50%', background: '#f1f5f9', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5f6b7d', flexShrink: 0 }}>
                  <X size={14} />
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
                <div style={{ width: 44, height: 44, borderRadius: 12, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 800, color: '#1f3151', flexShrink: 0 }}>
                  {selectedStaff.name.split(' ').map(n => n[0]).join('')}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 15, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase' }}>{selectedStaff.name}</div>
                  <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{selectedStaff.id} • {selectedStaff.role}</div>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
                {([
                  { label: 'Chest X-Ray', status: selectedStaff.xray },
                  { label: 'GeneXpert', status: selectedStaff.genexpert },
                ] as const).map(f => {
                  const isAlert = f.status === 'Infiltrate (L)' || f.status === 'Detected'
                  const color = f.status === '—' ? '#a0aec0' : isAlert ? '#c53030' : '#276749'
                  return (
                    <div key={f.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderRadius: 12, padding: '12px 14px' }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{f.label}</span>
                      <span style={{ fontSize: 12, fontWeight: 800, color, textTransform: 'uppercase' }}>{f.status}</span>
                    </div>
                  )
                })}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, background: '#f8fafc', borderRadius: 12, padding: '12px 14px' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Status</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
                    {dueLine(selectedStaff.entry) && <span style={{ fontSize: 12, fontWeight: 600, color: '#5f6b7d' }}>{dueLine(selectedStaff.entry)}</span>}
                    <StatusTag entry={selectedStaff.entry} />
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderRadius: 12, padding: '12px 14px' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Department</span>
                  <span style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase' }}>{selectedStaff.dept}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderRadius: 12, padding: '12px 14px' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Last Exam Date</span>
                  <span style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase' }}>{selectedStaff.exam !== '—' ? selectedStaff.exam.replace(' ', '. ') : '—'}</span>
                </div>
              </div>

              <button
                onClick={() => setPrintStaff(selectedStaff)}
                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
              >
                Download Full PDF Report
              </button>
            </motion.div>

            {/* Tablet / desktop staff record card */}
            <motion.div
              className="hidden sm:block"
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              style={{ background: '#fff', borderRadius: 20, width: '100%', maxWidth: 440, overflow: 'hidden', boxShadow: '0 24px 48px rgba(0,0,0,0.2)', position: 'relative' }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ background: '#1c2538', padding: '28px 32px' }}>
                <button type="button" onClick={() => setSelectedStaff(null)} aria-label="Close staff record" style={{ position: 'absolute', top: 16, right: 16, width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', cursor: 'pointer', color: '#5f6b7d' }}>
                  <X size={20} />
                </button>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#4ade80', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 6 }}>
                  VETERANS MEMORIAL MEDICAL CENTER
                </div>
                <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: '#fff' }}>
                  Official Staff Record
                </div>
              </div>

              <div style={{ padding: '32px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 32 }}>
                  <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif', fontSize: 16, fontWeight: 800, color: '#1f3151' }}>
                    {selectedStaff.name.split(' ').map(n => n[0]).join('')}
                  </div>
                  <div>
                    <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 18, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', marginBottom: 2 }}>{selectedStaff.name}</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{selectedStaff.id} • {selectedStaff.role}</div>
                  </div>
                </div>

                <div style={{ height: 1, background: '#e2e8f0', marginBottom: 24 }} />

                <div style={{ display: 'flex', flexDirection: 'column', gap: 20, marginBottom: 32 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', letterSpacing: '0.05em', textTransform: 'uppercase' }}>CHEST X-RAY:</span>
                    <StatusBadge status={selectedStaff.xray} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', letterSpacing: '0.05em', textTransform: 'uppercase' }}>GENEXPERT:</span>
                    <StatusBadge status={selectedStaff.genexpert} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', letterSpacing: '0.05em', textTransform: 'uppercase' }}>STATUS:</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
                      {dueLine(selectedStaff.entry) && <span style={{ fontSize: 12, fontWeight: 600, color: '#5f6b7d' }}>{dueLine(selectedStaff.entry)}</span>}
                      <StatusTag entry={selectedStaff.entry} />
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', letterSpacing: '0.05em', textTransform: 'uppercase' }}>DEPARTMENT:</span>
                    <span style={{ background: '#e2e8f0', color: '#1f3151', borderRadius: 999, padding: '4px 12px', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.02em' }}>{selectedStaff.dept}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#5f6b7d', letterSpacing: '0.05em', textTransform: 'uppercase' }}>LAST EXAM DATE:</span>
                    <span style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase' }}>{selectedStaff.exam !== '—' ? selectedStaff.exam.replace(' ', '. ') : '—'}</span>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <motion.button
                    onClick={() => setPrintStaff(selectedStaff)}
                    whileHover={{ filter: 'brightness(1.1)', scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '14px', background: '#008541', color: '#fff', border: 'none', borderRadius: 12, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', cursor: 'pointer' }}
                  >
                    <Download size={16} strokeWidth={2.5} /> DOWNLOAD FULL PDF REPORT
                  </motion.button>
                  <motion.button
                    onClick={() => setSelectedStaff(null)}
                    whileHover={{ background: '#e2e8f0' }}
                    whileTap={{ scale: 0.98 }}
                    style={{ width: '100%', padding: '14px', background: '#f8fafc', color: '#4a5568', border: 'none', borderRadius: 12, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', cursor: 'pointer', transition: 'background 0.2s' }}
                  >
                    CANCEL
                  </motion.button>
                </div>
              </div>
            </motion.div>
          </StaffRecordBackdrop>
        )}
      </AnimatePresence>

      {/* A sibling of the staff record window, not a child: the print window is portaled to <body>, but React still bubbles its
          clicks up the component tree, and a click on its backdrop would otherwise also close the window beneath it. */}
      {printStaff && (
        <StaffRecordPrintModal
          record={printStaff.entry}
          printedBy={getUser()?.fullName ?? ''}
          printedByTitle={getUser()?.jobTitle ?? ''}
          onClose={() => setPrintStaff(null)}
        />
      )}

      <AnimatePresence>
        {showStatusGuide && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
            onClick={() => setShowStatusGuide(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              style={{ background: '#fff', borderRadius: 24, width: '100%', maxWidth: 360, padding: 22, boxShadow: '0 24px 48px rgba(0,0,0,0.2)', maxHeight: '80vh', overflowY: 'auto' }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 16, fontWeight: 800, color: '#1f3151', letterSpacing: '0.02em' }}>STATUS DIFFERENCE GUIDE</span>
                <button onClick={() => setShowStatusGuide(false)} style={{ width: 44, height: 44, borderRadius: '50%', background: '#f1f5f9', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5f6b7d', flexShrink: 0 }}>
                  <X size={14} />
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {statusGuideRows.map(row => (
                  <div key={row.label} style={{ background: row.bg, border: `1px solid ${row.border}`, borderRadius: 14, padding: 14 }}>
                    <div style={{ fontSize: 12, fontWeight: 800, color: row.color, letterSpacing: '0.04em', marginBottom: 6 }}>{row.label}</div>
                    <div style={{ fontSize: 12, color: '#4a5568', lineHeight: 1.5 }}>{row.desc}</div>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
