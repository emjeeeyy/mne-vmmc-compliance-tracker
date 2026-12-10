'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { AlertTriangle, CheckCircle2, FileText, ShieldCheck, Clock, Users, AlertCircle, BarChart3, TrendingDown, TrendingUp, ChevronLeft, Siren, Download, Check, Upload, CalendarDays, ChevronRight } from 'lucide-react'
import { fadeRise } from '@/lib/motion'
import { getRole, getPreciseRole } from '@/lib/auth'
import { api, ApiError, ApiConnectionError } from '@/lib/api'
import { DashboardSkeleton } from './DashboardSkeleton'
import HeroBand from '@/components/HeroBand'
import AdminLanding, { AdminPhoneOverview, type AdminOverview } from './AdminLanding'
import { DEFAULT_TARGET_PERCENT, targetStatus } from '@/lib/compliance-target'
import { formatFullDate, toCsv } from '@/lib/format'
import { screeningRowLook } from '@/lib/screening-row'
import { clearanceCard, pendingRequirements, somethingToSend, type ClearanceCard, type ClearanceStatus, type Tone } from '@/lib/clearance-card'
import { shouldReloadDashboard, upcomingDates, uploadPath, type Upcoming, type UpcomingLine } from '@/lib/dashboard-extras'
import { ringProgress } from '@/lib/progress-ring'
import ToneTag from '@/components/ToneTag'
import { clearedLine, EMPTY_NEEDS_ACTION, listNote, personDue, personTag, sectionTiles, seeAllLink, type SectionOverview } from '@/lib/section-panel'
import { escalationsBody, ESCALATIONS_FAILED, openEscalations } from '@/lib/escalations'
import { useEscalations } from '@/lib/useEscalations'
import { clearanceTrend, NO_PREVIOUS_CYCLE } from '@/lib/clearance-trend'

interface MonthlyPoint { label: string; value: number }

interface ScreeningChecklistItem {
  key: 'APE' | 'HEPB_TITER' | 'IMMUNIZATION'
  label: string
  status: 'VERIFIED' | 'DUE' | 'MISSING'
  detail: string | null
  /** The reviewer's reason when a document was rejected. Optional: an older backend does not send it. */
  reason?: string | null
  /** True on the Hep B row when the approved titer needs a follow-up. Optional: an older backend does not send it. */
  followUp?: boolean
  /** Whether sending a document is what the person can do now. Optional: an older backend does not send it. */
  canSubmit?: boolean
}

interface ScreeningProgress {
  verifiedCount: number
  total: number
  percent: number
  items: ScreeningChecklistItem[]
}

interface StaffOverview {
  role: 'staff'
  employeeId: string
  nextDue: { date: string; progressPercent: number; triggerLabel: string } | null
  department: { name: string; code: string }
  /** A unit head's own section. Not sent to plain staff or by an older backend (then nothing is shown); `null` when it could not be read. */
  section?: SectionOverview | null
  pendingActions: string
  screeningProgress: ScreeningProgress
  /** Optional: an older backend does not send it. */
  clearance?: ClearanceStatus
  /** Optional: an older backend does not send it. */
  upcoming?: Upcoming
}

type Overview = StaffOverview | AdminOverview

/** A unit head's own section, at the top of their dashboard: the three counts (each one opens the registry on that word) and the
 * overdue people, which is the paper's own test for this screen ("the unit head finds all Overdue employees on the dashboard"). */
const TILE_COLOR = { green: '#047857', amber: '#92400e', red: '#c53030' } as const

function SectionPanel({ section, departmentName, onRetry }: { section: SectionOverview | null | undefined; departmentName: string; onRetry: () => void }) {
  const headingId = useId()
  // An older backend does not send it: show nothing rather than zeros.
  if (section === undefined) return null
  const link = section ? seeAllLink(section) : null
  const note = section ? listNote(section) : null

  return (
    <motion.section custom={2} variants={fadeRise} initial="hidden" animate="visible" aria-labelledby={headingId}
      style={{ background: '#fff', borderRadius: 20, border: '1px solid #e2e8f0', padding: 20, boxShadow: '0 2px 4px rgba(0,0,0,0.02)', marginBottom: 16 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <div aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10, background: '#ebf8ff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Users size={18} color="#2b6cb0" />
        </div>
        <div style={{ minWidth: 0 }}>
          <h2 id={headingId} style={{ margin: 0, fontFamily: 'Poppins,sans-serif', fontSize: 15, fontWeight: 800, color: '#1f3151' }}>My Section</h2>
          {departmentName && <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', marginTop: 2 }}>{departmentName}</div>}
        </div>
      </div>

      {section === null ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '12px 14px', borderRadius: 12, background: '#fffbea', border: '1px solid #f6e05e' }}>
          <span style={{ fontSize: 13, color: '#92400e', fontWeight: 600, lineHeight: 1.45 }}>The figures for your section could not be read just now.</span>
          <button type="button" onClick={onRetry} style={{ minHeight: 44, padding: '0 18px', borderRadius: 999, border: '1px solid #cbd5e0', background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Try again</button>
        </div>
      ) : (
        // The three counts in one row across the top, the overdue people below them (two to a row when there is room), so both parts
        // use the whole width. Side by side, the short counts left a blank block beside a taller list.
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
              {sectionTiles(section).map(t => (
                <Link key={t.filter} href={t.href} aria-label={`${t.label} ${t.count}, show them in the registry`}
                  style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2, minHeight: 72, padding: '10px 12px', borderRadius: 14, background: '#f8fafc', border: '1px solid #e2e8f0', textDecoration: 'none' }}
                >
                  <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: '#5f6b7d' }}>{t.label}</span>
                  <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 24, fontWeight: 800, lineHeight: 1.1, color: TILE_COLOR[t.tone] }}>{t.count}</span>
                </Link>
              ))}
            </div>
            <p style={{ margin: '12px 2px 0', fontSize: 12, color: '#5f6b7d' }}>{clearedLine(section)}</p>
          </div>

          <div>
          <h3 style={{ margin: '0 0 10px', fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#1f3151' }}>Needs action</h3>
          {section.needsAction.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#047857', fontWeight: 600 }}>
              <CheckCircle2 size={16} aria-hidden="true" /> {EMPTY_NEEDS_ACTION}
            </div>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, max(320px, calc(50% - 5px))), 1fr))', gap: 10 }}>
              {section.needsAction.map(p => (
                <li key={p.employeeId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', background: '#f8fafc', borderRadius: 12, border: '1px solid #e2e8f0' }}>
                  <div aria-hidden="true" style={{ width: 38, height: 38, borderRadius: 10, background: '#fff', border: '1px solid #feb2b2', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, color: '#c53030' }}>
                    {p.fullName.split(' ').map(n => n[0]).join('').slice(0, 2)}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#1f3151' }}>{p.fullName}</div>
                    <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{p.employeeId}{p.jobTitle ? ` · ${p.jobTitle}` : ''}</div>
                    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                      <ToneTag {...personTag(p)} />
                      <span style={{ fontSize: 12, fontWeight: 600, color: '#5f6b7d' }}>{personDue(p)}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {note && <p style={{ margin: '10px 2px 0', fontSize: 12, color: '#5f6b7d' }}>{note}</p>}
          {link && (
            <Link href={link.href} style={{ marginTop: 14, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 44, padding: '10px 16px', borderRadius: 10, background: '#111827', color: '#fff', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, textDecoration: 'none', textAlign: 'center' }}>
              {link.label}
            </Link>
          )}
          </div>
        </div>
      )}
    </motion.section>
  )
}

/** The escalations that need the unit head's acknowledgment: the paper measures how long that takes (p.12), so this card sits at
 * the top of the page whenever something is open. Nothing is drawn when nothing is open; a failed read is said out loud, with
 * another try, instead of looking like "none", and a failed Acknowledge says so under its own row. */
function EscalationsCard({ state }: { state: ReturnType<typeof useEscalations> }) {
  const headingId = useId()
  const body = escalationsBody(state.escalations, state.failed)
  if (body === 'none') return null
  const open = openEscalations(state.escalations ?? [])

  return (
    <motion.section custom={1.5} variants={fadeRise} initial="hidden" animate="visible" aria-labelledby={headingId}
      style={{ background: '#fff', borderRadius: 20, border: '1px solid #e2e8f0', padding: 24, boxShadow: '0 2px 4px rgba(0,0,0,0.02)', marginBottom: 16 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <div aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10, background: '#fff5f5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Siren size={18} color="#c53030" />
        </div>
        <h2 id={headingId} style={{ margin: 0, fontFamily: 'Poppins,sans-serif', fontSize: 15, fontWeight: 800, color: '#1f3151' }}>Escalations Requiring Attention</h2>
      </div>
      {body === 'failed' ? (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '12px 14px', borderRadius: 12, background: '#fffbea', border: '1px solid #f6e05e' }}>
          <span style={{ fontSize: 13, color: '#92400e', fontWeight: 600, lineHeight: 1.45 }}>{ESCALATIONS_FAILED}</span>
          <button type="button" onClick={state.retry} disabled={state.retrying} style={{ minHeight: 44, padding: '0 18px', borderRadius: 999, border: '1px solid #cbd5e0', background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, cursor: state.retrying ? 'default' : 'pointer', opacity: state.retrying ? 0.6 : 1 }}>{state.retrying ? 'Trying…' : 'Try again'}</button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {open.map(esc => (
            <div key={esc.id}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px', background: '#f8fafc', borderRadius: 12, border: '1px solid #e2e8f0' }}>
                <div aria-hidden="true" style={{ width: 38, height: 38, borderRadius: 10, background: '#fff', border: '1px solid #feb2b2', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 800, color: '#c53030' }}>
                  {esc.employee.fullName.split(' ').map(n => n[0]).join('').slice(0, 2)}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#1f3151' }}>{esc.employee.fullName}</div>
                  <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2, lineHeight: 1.4 }}>{esc.event.message}</div>
                </div>
                {esc.status === 'ACKNOWLEDGED' ? (
                  <span style={{ background: '#fffbea', color: '#92400e', borderRadius: 999, padding: '6px 14px', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', flexShrink: 0, whiteSpace: 'nowrap' }}>Acknowledged</span>
                ) : (
                  <motion.button
                    type="button"
                    onClick={() => state.acknowledge(esc.id)}
                    disabled={state.acknowledging === esc.id}
                    aria-label={`Acknowledge escalation for ${esc.employee.fullName}`}
                    whileHover={{ filter: 'brightness(1.1)' }}
                    whileTap={{ scale: 0.97 }}
                    style={{ background: '#111827', color: '#fff', border: 'none', borderRadius: 10, padding: '10px 16px', minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, cursor: state.acknowledging === esc.id ? 'default' : 'pointer', flexShrink: 0, whiteSpace: 'nowrap', opacity: state.acknowledging === esc.id ? 0.6 : 1 }}
                  >
                    {state.acknowledging === esc.id ? 'Acknowledging…' : 'Acknowledge'}
                  </motion.button>
                )}
              </div>
              {state.ackError?.id === esc.id && (
                <p role="alert" style={{ margin: '8px 4px 0', fontSize: 12, fontWeight: 600, color: '#c53030', lineHeight: 1.45 }}>{state.ackError.message}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </motion.section>
  )
}

/** What to tell the person when a call failed. The server's own message is shown when it is a plain statement they can act on
 * (for example "This account is not active"); anything else gets a neutral line instead of a raw status text. */
function failureMessage(err: unknown, whatFailed: string) {
  if (err instanceof ApiConnectionError) return `${whatFailed} The connection is slow or unavailable. Please check your signal and try again.`
  if (err instanceof ApiError && (err.status === 401 || err.status === 403) && err.message) return err.message
  return `${whatFailed} Something went wrong on our side. Please try again in a moment.`
}

const REPORTS = [
  { key: 'delinquency', label: 'Departmental Delinquency Log', path: '/reports/delinquency' },
  { key: 'clearance-summary', label: 'Institutional Clearance Summary', path: '/reports/clearance-summary' },
  { key: 'biological-matrix', label: 'Biological Exposure & Prophylaxis Matrix', path: '/reports/biological-matrix' },
] as const

function ReportsExportCard() {
  const [exporting, setExporting] = useState<string | null>(null)
  const [exported, setExported] = useState<string | null>(null)
  const [exportError, setExportError] = useState('')

  const handleExport = async (path: string, key: string, label: string) => {
    setExporting(key)
    setExportError('')
    try {
      const rows = await api.get<Record<string, unknown>[]>(path)
      const csv = toCsv(rows)
      const blob = new Blob([csv], { type: 'text/csv' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${label.replace(/\s+/g, '_')}.csv`
      a.click()
      URL.revokeObjectURL(url)
      setExported(key)
      setTimeout(() => setExported(null), 2200)
    } catch (err) {
      // Used to fail silently: the button just went back to "Export CSV" and nothing said the file was never made.
      setExportError(failureMessage(err, `${label} could not be exported.`))
    } finally {
      setExporting(null)
    }
  }

  return (
    <motion.div custom={5} variants={fadeRise} initial="hidden" animate="visible"
      style={{ background: '#fff', borderRadius: 20, border: '1px solid #e2e8f0', padding: 24, boxShadow: '0 2px 4px rgba(0,0,0,0.02)', marginBottom: 24 }}
    >
      <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 15, fontWeight: 800, color: '#1f3151', marginBottom: 16 }}>Reports</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {REPORTS.map(report => (
          <div key={report.key} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px', background: '#f8fafc', borderRadius: 12, border: '1px solid #e2e8f0' }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: '#ebf8ff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <FileText size={18} color="#4299e1" />
            </div>
            <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: '#1f3151' }}>{report.label}</div>
            <motion.button
              onClick={() => handleExport(report.path, report.key, report.label)}
              disabled={exporting === report.key}
              whileHover={{ filter: 'brightness(1.1)' }}
              whileTap={{ scale: 0.97 }}
              style={{ background: '#111827', color: '#fff', border: 'none', borderRadius: 10, padding: '10px 16px', minHeight: 44, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, cursor: exporting === report.key ? 'default' : 'pointer', flexShrink: 0, whiteSpace: 'nowrap', opacity: exporting === report.key ? 0.6 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <AnimatePresence mode="wait">
                {exported === report.key ? (
                  <motion.span key="done" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Check size={13} /> Exported
                  </motion.span>
                ) : (
                  <motion.span key="idle" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Download size={13} /> {exporting === report.key ? 'Exporting…' : 'Export CSV'}
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
          </div>
        ))}
      </div>
      {exportError && (
        <div role="alert" style={{ marginTop: 12, background: '#fff5f5', border: '1px solid #feb2b2', color: '#9b1c1c', borderRadius: 12, padding: '12px 16px', fontSize: 13, fontWeight: 600 }}>
          {exportError}
        </div>
      )}
    </motion.div>
  )
}

/** Thin arc over a grey track, so 0 of 3 still reads as a ring; the arc's gap is centered on 9 o'clock at 75%, as in the
 * mockup. The numbers are there at once, and only the arc draws itself in (instantly for reduced motion, see globals.css). */
function AnimatedRing({ verified, total, percent, caption, size = 163, fluid = false }: { verified: number; total: number; percent: number; caption: string; size?: number; fluid?: boolean }) {
  const stroke = 5
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const [offset, setOffset] = useState(circ)
  useEffect(() => {
    const timer = setTimeout(() => setOffset(circ * (1 - percent / 100)), 300)
    return () => clearTimeout(timer)
  }, [circ, percent])
  return (
    // fluid: the mockup's 163px ring at 1440 (11.3vw) scales with the card instead of staying fixed.
    <div {...ringProgress(verified, total)} style={{ position: 'relative', width: fluid ? 'clamp(140px, 11.3vw, 240px)' : size, aspectRatio: '1', margin: '0 auto', flexShrink: 0 }}>
      <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} aria-hidden="true" style={{ display: 'block' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e8edf3" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#008d46" strokeWidth={stroke}
          strokeDasharray={`${circ}`} strokeDashoffset={offset}
          transform={`rotate(-135 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dashoffset 1.2s cubic-bezier(0.22,1,0.36,1)' }} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins,sans-serif' }}>
        <div style={{ fontSize: fluid ? 'clamp(26px, 2.22vw, 48px)' : 32, fontWeight: 700, color: '#2e3137', lineHeight: 1.06 }}>{verified}/{total}</div>
        <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b', letterSpacing: '0.02em', lineHeight: '14px' }}>{caption}</div>
      </div>
    </div>
  )
}

function StatusDot({ verified }: { verified: boolean }) {
  return verified ? (
    <span style={{ width: 16, height: 16, borderRadius: '50%', background: '#4b7b3c', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      <Check size={10} color="#fff" strokeWidth={3.5} />
    </span>
  ) : (
    <svg width="16" height="16" viewBox="0 0 16 16" style={{ flexShrink: 0 }} aria-hidden="true">
      <circle cx="8" cy="8" r="8" fill="#e1a13c" />
      <path d="M8 4.2V8.3L10.6 9.6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  )
}

/** One screening requirement. When a document can be sent for it, the whole row opens the upload page for that kind. */
function ScreeningChecklistRow({ item, onSend }: { item: ScreeningChecklistItem; onSend: (category: ScreeningChecklistItem['key']) => void }) {
  // `done` is the green look. A Hep B titer that was approved but needs a follow-up counts in the ring yet is drawn amber.
  const { done: verified, label } = screeningRowLook(item)
  const ink = verified ? '#101010' : '#7b381b'
  const style = { display: 'block', width: '100%', padding: 0, textAlign: 'left', borderRadius: 8, border: `1px solid ${verified ? '#e8edf3' : '#f6e2a3'}`, background: verified ? '#f7f9fc' : '#fffbe8', fontFamily: 'Poppins,sans-serif' } as const
  // Spans, not divs: the same content sits inside a button when the row can be tapped.
  const body = (
    <>
      <span style={{ display: 'flex', alignItems: 'center', gap: 11, minHeight: 42, padding: '4px 14px 4px 16px' }}>
        <StatusDot verified={verified} />
        <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 400, lineHeight: 1.35, color: ink }}>{item.label}</span>
        <span style={{ fontSize: 12, fontWeight: 600, color: verified ? '#006042' : ink, flexShrink: 0 }}>{label}</span>
        {item.canSubmit && <ChevronRight size={16} color={ink} aria-hidden="true" style={{ flexShrink: 0, marginLeft: -4 }} />}
      </span>
      {/* Why a document was rejected, in the reviewer's own words, so the person knows what to fix before resubmitting. */}
      {!verified && item.reason && (
        <span style={{ display: 'block', padding: '0 14px 8px 43px', fontSize: 12, lineHeight: 1.4, color: ink, overflowWrap: 'anywhere' }}>Reason: {item.reason}</span>
      )}
    </>
  )
  if (!item.canSubmit) return <div style={style}>{body}</div>
  return (
    <button type="button" onClick={() => onSend(item.key)} style={{ ...style, cursor: 'pointer' }}>
      {body}
      <span className="sr-only">, send this document</span>
    </button>
  )
}


function TrendBars({ data }: { data: MonthlyPoint[] }) {
  const max = Math.max(1, ...data.map(d => d.value))
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 100 }}>
        {data.map((d, i) => (
          <div key={i} style={{ flex: 1, height: '100%', display: 'flex', alignItems: 'flex-end' }}>
            <motion.div
              initial={{ height: 0 }}
              animate={{ height: `${(d.value / max) * 100}%` }}
              transition={{ duration: 0.6, delay: i * 0.06, ease: [0.22, 1, 0.36, 1] }}
              style={{ width: '100%', background: '#4299e1', borderRadius: 6, minHeight: 4 }}
            />
          </div>
        ))}
      </div>
      {/* Twelve three-letter labels do not fit on a 360px phone (they pushed the page sideways), so below 380px each month is
          shown as its first letter; the full name stays available to screen readers. */}
      <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
        {data.map((d, i) => (
          <div key={i} style={{ flex: 1, minWidth: 0, textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#5f6b7d' }}>
            <span className="sr-only">{d.label}</span>
            <span aria-hidden="true" className="min-[380px]:hidden">{d.label.slice(0, 1)}</span>
            <span aria-hidden="true" className="hidden min-[380px]:inline">{d.label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Traffic-light colours that read on the dark status card. */
const TONE_COLOR: Record<Tone, string> = { green: '#64d09e', yellow: '#e1a13c', red: '#fc8181', grey: '#cbd5e0' }

function StatusChip({ card }: { card: ClearanceCard }) {
  if (!card.chip) return null
  const color = TONE_COLOR[card.tone]
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minHeight: 28, padding: '0 14px', borderRadius: 999, background: '#121c2e', border: `1px solid ${color}`, color, fontSize: 12, fontWeight: 700 }}>
      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />
      {card.chip}
    </span>
  )
}

/** What to do now, in the traffic-light colour, with the reviewer's reason when a result was sent back. */
function StatusMessage({ card, fontSize }: { card: ClearanceCard; fontSize: number }) {
  if (!card.message) return null
  return (
    <div style={{ fontSize, fontWeight: 700, lineHeight: 1.5, color: TONE_COLOR[card.tone] }}>
      {card.message}
      {card.reason && <div style={{ fontWeight: 500, color: '#cbd5e0', overflowWrap: 'anywhere' }}>Reason: {card.reason}</div>}
    </div>
  )
}

/** The banner's "pending requirements" (paper, staff screen): every item still owed, or a clear "nothing". */
function PendingList({ pending }: { pending: ReturnType<typeof pendingRequirements> }) {
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <h2 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#fff7f6' }}>
        {pending.length === 0 ? 'No pending requirements' : pending.length === 1 ? 'Pending Health Requirement' : 'Pending Health Requirements'}
      </h2>
      {pending.length === 0 ? (
        <div style={{ fontSize: 12, color: '#a8bccb', marginTop: 2 }}>Everything on your checklist is up to date.</div>
      ) : (
        <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0, fontSize: 12, lineHeight: 1.5, color: '#a8bccb' }}>
          {pending.map(item => (
            <li key={item.key}><span style={{ color: '#fff', fontWeight: 600 }}>{item.label}:</span> {item.note}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The person's own dates still ahead: next vaccine dose, open post-exposure follow-up. Drawn only when there are some. */
function ComingUp({ lines }: { lines: UpcomingLine[] }) {
  return (
    <div>
      <h2 style={{ margin: 0, fontSize: 12, fontWeight: 600, letterSpacing: '0.03em', textTransform: 'uppercase', color: '#a8bccb' }}>Coming Up</h2>
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {lines.map(line => (
          <li key={line.key} style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.5, color: line.late ? TONE_COLOR.red : '#cbd5e0' }}>
            <CalendarDays size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <span><span style={{ color: '#fff', fontWeight: 600 }}>{line.label}:</span> {line.text}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function monthlyStats(data: MonthlyPoint[]) {
  if (data.length === 0) {
    return { highest: { label: '—', value: 0 }, lowest: { label: '—', value: 0 }, average: 0 }
  }
  const highest = data.reduce((a, b) => (b.value > a.value ? b : a))
  const lowest = data.reduce((a, b) => (b.value < a.value ? b : a))
  const average = Math.round(data.reduce((sum, d) => sum + d.value, 0) / data.length)
  return { highest, lowest, average }
}

/** The phone's Clearance Rate comparison: this cycle against the previous one, in words, the same as the desktop card
 * (lib/clearance-trend.ts). It used to be this month against last month, with no words. */
function PhoneTrend({ rate, previous }: { rate: number; previous: number | null }) {
  const trend = clearanceTrend(rate, previous)
  if (!trend) return <span style={{ fontSize: 12, color: '#cbd5e0' }}>{NO_PREVIOUS_CYCLE}</span>
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, color: trend.up ? '#68d391' : '#fc8181' }}>
      {trend.up ? <TrendingUp size={12} aria-hidden="true" /> : <TrendingDown size={12} aria-hidden="true" />} {trend.text}{' '}
      <span style={{ fontWeight: 500, color: '#cbd5e0' }}>{trend.label}</span>
    </span>
  )
}

export default function Dashboard() {
  const router = useRouter()
  // Read before the first paint: this screen is only mounted on the client once the auth guard has passed, and the skeleton
  // below has to be the right role's shape from the very first frame.
  const [role] = useState<'staff' | 'admin'>(() => getRole())
  const [showAnalytics, setShowAnalytics] = useState(false)
  // Read with the role: a unit head's page has the department tiles, and the skeleton must have the same shape.
  const [isUnitHead] = useState(() => getPreciseRole() === 'UNIT_HEAD')
  // A unit head's escalations: loaded with a visible failure and a way to try again (lib/useEscalations.ts).
  const escalations = useEscalations(isUnitHead)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const loadedAt = useRef(0)

  // A failed load used to be swallowed, which left the grey skeleton on screen for ever with no way out.
  useEffect(() => {
    let cancelled = false
    setLoadError('')
    api
      .get<Overview>('/dashboard/overview')
      .then((data) => { if (!cancelled) { loadedAt.current = Date.now(); setOverview(data) } })
      .catch((err) => { if (!cancelled) setLoadError(failureMessage(err, 'The dashboard could not be loaded.')) })
    return () => { cancelled = true }
  }, [loadAttempt])

  // Anyone who left the tab open sees what changed on coming back: a staff member a document approved or a dose recorded, an
  // administrator the new uploads and overdue people. (It used to be staff only, so an administrator's page went stale.)
  useEffect(() => {
    let cancelled = false
    const comeBack = () => {
      if (document.visibilityState !== 'visible' || !loadedAt.current || !shouldReloadDashboard(loadedAt.current, Date.now())) return
      loadedAt.current = Date.now()
      // A reload that fails keeps what is on screen.
      api.get<Overview>('/dashboard/overview').then((data) => { if (!cancelled) setOverview(data) }).catch(() => {})
    }
    document.addEventListener('visibilitychange', comeBack)
    window.addEventListener('focus', comeBack)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', comeBack)
      window.removeEventListener('focus', comeBack)
    }
  }, [])

  // Opening or closing Detailed Analytics swaps the whole page, so it starts at the top. It used to open already scrolled down, with
  // the heading and the Back button above the top of the screen.
  useEffect(() => { document.getElementById('main-content')?.scrollTo(0, 0) }, [showAnalytics])

  if (!overview && loadError) {
    return (
      <div role="alert" style={{ background: '#fff', border: '1px solid #feb2b2', borderRadius: 20, padding: '32px 24px', maxWidth: 560, margin: '32px auto', textAlign: 'center', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
        <AlertCircle size={28} color="#c53030" aria-hidden="true" />
        <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 16, fontWeight: 800, color: '#1f3151', marginTop: 10 }}>We could not load your dashboard</div>
        <p style={{ fontSize: 13, color: '#4a5568', lineHeight: 1.55, margin: '8px 0 18px' }}>{loadError}</p>
        <button type="button" onClick={() => setLoadAttempt((n) => n + 1)} style={{ minHeight: 44, padding: '0 22px', border: 'none', borderRadius: 999, background: '#008541', color: '#fff', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>Try again</button>
      </div>
    )
  }
  // A unit head's page also waits (for at most a few seconds) for the escalations: the card goes at the very top, and one that
  // popped in later would push everything down under the reader's eyes.
  if (!overview || !escalations.ready) {
    return <DashboardSkeleton role={role} unitHead={isUnitHead} />
  }
  const adminData = overview.role === 'admin' ? overview : null
  const staffData = overview.role === 'staff' ? overview : null
  const card = clearanceCard(staffData?.clearance, staffData?.nextDue?.date ?? null)
  const pending = pendingRequirements(staffData?.screeningProgress.items ?? [])
  const canSend = somethingToSend(staffData?.screeningProgress.items ?? [])
  const coming = upcomingDates(staffData?.upcoming)
  const sendFor = (category: ScreeningChecklistItem['key']) => router.push(uploadPath(category))
  // The paper asks for a completion percentage on the ring; it sits under the count, in the same word the rows use.
  const ringCaption = `${staffData?.screeningProgress.percent ?? 0}% VERIFIED`
  const adminMonthly = adminData?.annualClearanceProgress.monthlyBreakdown ?? []
  const adminStats = monthlyStats(adminMonthly)

  return (
    <>
      {/* Mobile-native dashboard (phones, < sm) */}
      <div className="sm:hidden">
        {role === 'admin' ? (
          showAnalytics ? (
            <div>
              <motion.button
                custom={0}
                variants={fadeRise}
                initial="hidden"
                animate="visible"
                onClick={() => setShowAnalytics(false)}
                style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#2b6cb0', fontSize: 13, fontWeight: 800, letterSpacing: '0.02em', textTransform: 'uppercase', padding: 0, minHeight: 44, marginBottom: 20 }}
              >
                <ChevronLeft size={16} /> Back to Dashboard
              </motion.button>

              <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ marginBottom: 16 }}>
                <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: '#1f3151', margin: 0 }}>Detailed Analytics</h1>
                <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', marginTop: 2 }}>Annual Clearance Progress · FY {new Date().getFullYear()}</div>
              </motion.div>

              <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 20, padding: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                  <span style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Annual Clearance Progress</span>
                  <BarChart3 size={18} color="#4299e1" style={{ flexShrink: 0 }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 20 }}>
                  <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 26, fontWeight: 800, color: '#1f3151' }}>{adminData?.annualClearanceProgress.rate ?? 0}%</span>
                  <span style={{ fontSize: 12, color: '#5f6b7d' }}>of FY {new Date().getFullYear()}</span>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 120 }}>
                  {adminMonthly.map((d, i) => (
                    <div key={d.label} style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
                      <span className="sr-only min-[380px]:not-sr-only" style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', marginBottom: 6 }}>{d.value}%</span>
                      <motion.div
                        initial={{ height: 0 }}
                        animate={{ height: `${(d.value / Math.max(1, adminStats.highest.value)) * 100}%` }}
                        transition={{ duration: 0.6, delay: i * 0.06, ease: [0.22, 1, 0.36, 1] }}
                        style={{ width: '100%', background: '#4299e1', borderRadius: 6, minHeight: 4 }}
                      />
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  {adminMonthly.map(d => (
                    <div key={d.label} style={{ flex: 1, minWidth: 0, textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#5f6b7d' }}>
                      <span className="sr-only">{d.label}</span>
                      <span aria-hidden="true" className="min-[380px]:hidden">{d.label.charAt(0)}</span>
                      <span aria-hidden="true" className="hidden min-[380px]:inline">{d.label}</span>
                    </div>
                  ))}
                </div>
              </motion.div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 16 }}>
                {[
                  // 18px figures are "normal" text to WCAG (large starts at 24px, or 18.66px bold), so they need 4.5:1 on white:
                  // #008d46 is 4.29 and #e53e3e is 4.13. The desktop figures are 24px and keep the brand colours.
                  { label: 'Highest', month: adminStats.highest.label, value: `${adminStats.highest.value}%`, color: '#047857' },
                  { label: 'Average', month: null, value: `${adminStats.average}%`, color: '#2b6cb0' },
                  { label: 'Lowest', month: adminStats.lowest.label, value: `${adminStats.lowest.value}%`, color: '#c53030' },
                ].map((s, i) => (
                  <motion.div key={s.label} custom={3 + i} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 16, padding: '14px 12px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', textAlign: 'center' }}>
                    <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 4 }}>{s.label}</div>
                    <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 18, fontWeight: 800, color: s.color }}>{s.value}</div>
                    {s.month && <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, marginTop: 2 }}>{s.month}</div>}
                  </motion.div>
                ))}
              </div>

              <motion.div custom={6} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 20, padding: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: 16 }}>Monthly Breakdown</div>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {adminMonthly.map((d, i) => {
                    const prev = i > 0 ? adminMonthly[i - 1].value : null
                    const delta = prev !== null ? d.value - prev : null
                    return (
                      <div key={d.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderTop: i > 0 ? '1px solid #e2e8f0' : 'none' }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#1f3151' }}>{d.label}</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          {delta !== null && (
                            <span style={{ display: 'flex', alignItems: 'center', gap: 2, fontSize: 12, fontWeight: 700, color: delta >= 0 ? '#047857' : '#c53030' }}>
                              {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}%
                            </span>
                          )}
                          <span style={{ fontSize: 13, fontWeight: 800, color: '#1f3151', minWidth: 32, textAlign: 'right' }}>{d.value}%</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </motion.div>
            </div>
          ) : (
          <>
            <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
              <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: '#1f3151', margin: 0 }}>Hospital Metrics</h1>
              <span style={{ background: '#ebf8ff', color: '#2b6cb0', borderRadius: 999, padding: '6px 12px', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', whiteSpace: 'nowrap', flexShrink: 0 }}>Live Sync</span>
            </motion.div>

            <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ background: 'linear-gradient(135deg, #1f3151 0%, #1c4b6e 100%)', borderRadius: 20, padding: 20, color: '#fff', marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#cbd5e0' }}>Hospital Compliance</span>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#4ade80', flexShrink: 0 }} />
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 14 }}>
                <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 26, fontWeight: 800 }}>{adminData?.hospitalCompliance.rate ?? 0}%</span>
                <PhoneTrend rate={adminData?.hospitalCompliance.rate ?? 0} previous={adminData?.previousCycleRate ?? null} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <div style={{ flex: 1, height: 6, background: 'rgba(255,255,255,0.15)', borderRadius: 999, overflow: 'hidden' }}>
                  <div style={{ width: `${adminData?.hospitalCompliance.rate ?? 0}%`, height: '100%', background: 'linear-gradient(to right, #4ade80, #00b06b)', borderRadius: 999 }} />
                </div>
              </div>
              <div style={{ fontSize: 12, color: '#cbd5e0' }}>Goal: {adminData?.hospitalCompliance.targetPercent ?? DEFAULT_TARGET_PERCENT}% Occupational Safety Standard · {targetStatus(adminData?.hospitalCompliance.rate ?? 0, adminData?.hospitalCompliance.targetPercent ?? DEFAULT_TARGET_PERCENT).text}</div>
            </motion.div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                <Users size={18} color="#4299e1" />
                <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', marginTop: 8 }}>Total Personnel</div>
                <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: '#2b6cb0', marginTop: 4 }}>{adminData?.totalPersonnel ?? 0}</div>
              </motion.div>
              <motion.div custom={3} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                <AlertCircle size={18} color="#e53e3e" />
                <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', marginTop: 8 }}>Critical Cases</div>
                <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: '#e53e3e', marginTop: 4 }}>{adminData?.criticalCases ?? 0}</div>
              </motion.div>
            </div>

            {adminData && <AdminPhoneOverview data={adminData} />}

            <ReportsExportCard />

            <motion.div custom={4} variants={fadeRise} initial="hidden" animate="visible" style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: 12 }}>
              Hospital Trends
            </motion.div>

            <motion.div custom={5} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 20, padding: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Annual Clearance Progress</span>
                <BarChart3 size={18} color="#4299e1" style={{ flexShrink: 0 }} />
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 16 }}>
                <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, color: '#1f3151' }}>{adminData?.annualClearanceProgress.rate ?? 0}%</span>
                <span style={{ fontSize: 12, color: '#5f6b7d' }}>of FY {new Date().getFullYear()}</span>
              </div>
              <TrendBars data={adminMonthly} />
              <button
                onClick={() => setShowAnalytics(true)}
                style={{ width: '100%', marginTop: 20, padding: '14px 0', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#111827', color: '#fff', border: 'none', borderRadius: 12, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer' }}
              >
                View Detailed Analytics
              </button>
            </motion.div>
          </>
          )
        ) : (
          <>
            <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible"
              style={{ borderRadius: 20, overflow: 'hidden', background: 'linear-gradient(135deg, #0c4f38 0%, #1f3151 100%)', padding: 20, color: '#fff', marginBottom: 16 }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,0.12)', borderRadius: 999, padding: '5px 12px', fontSize: 11, fontWeight: 700, marginBottom: 14 }}>
                <ShieldCheck size={12} color="#4ade80" /> #1 hospital for our heroes
              </span>
              <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 22, fontWeight: 800, lineHeight: 1.25, margin: 0, marginBottom: 14 }}>
                My <span style={{ color: '#4ade80' }}>Health Clearance</span>{' '}&amp; Screening Center
              </h1>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,0.1)', borderRadius: 999, padding: '6px 12px', fontSize: 11, fontWeight: 700 }}>
                  <Clock size={12} /> Birth-Month APE Cycle
                </span>
              </div>
            </motion.div>

            {isUnitHead && <EscalationsCard state={escalations} />}
            {isUnitHead && <SectionPanel section={staffData?.section} departmentName={staffData?.department.name ?? ''} onRetry={() => setLoadAttempt((n) => n + 1)} />}

            <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ background: 'linear-gradient(135deg, #1f3151 0%, #1c4b6e 100%)', borderRadius: 20, padding: 20, color: '#fff', marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 8, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontFamily: 'Public Sans,sans-serif', background: '#111827', borderRadius: 999, padding: '5px 12px', fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>Surveillance Cycle: {card.cycleYear}</h2>
                <StatusChip card={card} />
              </div>
              <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#cbd5e0', marginBottom: 6 }}>{card.dateLabel}</div>
              <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 26, fontWeight: 800, marginBottom: 10 }}>{card.date ? formatFullDate(card.date) : '—'}</div>
              <div style={{ marginBottom: 14 }}><StatusMessage card={card} fontSize={13} /></div>
              {coming.length > 0 && <div style={{ marginBottom: 14 }}><ComingUp lines={coming} /></div>}
              <div style={{ background: '#16233c', borderRadius: 10, padding: '12px 14px', display: 'flex' }}>
                <PendingList pending={pending} />
              </div>
            </motion.div>

            <motion.div custom={4} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 20, border: '1px solid #e2e8f0', padding: 20, boxShadow: '0 2px 4px rgba(0,0,0,0.02)', marginBottom: 16 }}>
              <h2 style={{ margin: '0 0 12px', fontFamily: 'Poppins,sans-serif', fontSize: 15, fontWeight: 800, color: '#1f3151' }}>My Screening Progress</h2>
              <AnimatedRing
                size={140}
                percent={staffData?.screeningProgress.percent ?? 0}
                verified={staffData?.screeningProgress.verifiedCount ?? 0}
                total={staffData?.screeningProgress.total ?? 3}
                caption={ringCaption}
              />
              <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(staffData?.screeningProgress.items ?? []).map(item => <ScreeningChecklistRow key={item.key} item={item} onSend={sendFor} />)}
              </div>
              {canSend && (
                <button onClick={() => router.push('/upload')}
                  style={{ width: '100%', minHeight: 44, marginTop: 12, background: '#111827', color: '#fff', border: 'none', borderRadius: 10, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                >
                  <Upload size={14} /> Submit Missing Document
                </button>
              )}
            </motion.div>
          </>
        )}
      </div>

      {/* Tablet / desktop dashboard */}
      <div className="hidden sm:block" style={{ maxWidth: role === 'admin' && showAnalytics ? 1100 : undefined, margin: '0 auto' }}>
        {role === 'admin' ? (
          showAnalytics ? (
            <div style={{ maxWidth: 700 }}>
              <motion.button
                custom={0}
                variants={fadeRise}
                initial="hidden"
                animate="visible"
                onClick={() => setShowAnalytics(false)}
                style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#2b6cb0', fontSize: 13, fontWeight: 800, letterSpacing: '0.02em', textTransform: 'uppercase', padding: 0, minHeight: 44, marginBottom: 24 }}
              >
                <ChevronLeft size={16} /> Back to Dashboard
              </motion.button>

              <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ marginBottom: 24 }}>
                <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 24, fontWeight: 800, color: '#1f3151', marginBottom: 4 }}>Detailed Analytics</h1>
                <p style={{ fontSize: 13, color: '#5f6b7d', margin: 0 }}>Annual Clearance Progress · FY {new Date().getFullYear()}</p>
              </motion.div>

              <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: 32, boxShadow: '0 4px 12px rgba(0,0,0,0.05)', marginBottom: 24 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                  <span style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Annual Clearance Progress</span>
                  <BarChart3 size={20} color="#4299e1" style={{ flexShrink: 0 }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 24 }}>
                  <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 32, fontWeight: 800, color: '#1f3151' }}>{adminData?.annualClearanceProgress.rate ?? 0}%</span>
                  <span style={{ fontSize: 12, color: '#5f6b7d' }}>of FY {new Date().getFullYear()}</span>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, height: 160 }}>
                  {adminMonthly.map((d, i) => (
                    <div key={d.label} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', marginBottom: 8 }}>{d.value}%</span>
                      <motion.div
                        initial={{ height: 0 }}
                        animate={{ height: `${(d.value / Math.max(1, adminStats.highest.value)) * 100}%` }}
                        transition={{ duration: 0.6, delay: i * 0.06, ease: [0.22, 1, 0.36, 1] }}
                        style={{ width: '100%', background: '#4299e1', borderRadius: 8, minHeight: 4 }}
                      />
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 12, marginTop: 10 }}>
                  {adminMonthly.map(d => (
                    <div key={d.label} style={{ flex: 1, textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#5f6b7d' }}>{d.label}</div>
                  ))}
                </div>
              </motion.div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16, marginBottom: 24 }}>
                {[
                  { label: 'Highest', month: adminStats.highest.label, value: `${adminStats.highest.value}%`, color: '#008d46' },
                  { label: 'Average', month: null, value: `${adminStats.average}%`, color: '#2b6cb0' },
                  { label: 'Lowest', month: adminStats.lowest.label, value: `${adminStats.lowest.value}%`, color: '#e53e3e' },
                ].map((s, i) => (
                  <motion.div key={s.label} custom={3 + i} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 16, padding: '20px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', textAlign: 'center' }}>
                    <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 6 }}>{s.label}</div>
                    <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 24, fontWeight: 800, color: s.color }}>{s.value}</div>
                    {s.month && <div style={{ fontSize: 12, color: '#5f6b7d', fontWeight: 700, marginTop: 4 }}>{s.month}</div>}
                  </motion.div>
                ))}
              </div>

              <motion.div custom={6} variants={fadeRise} initial="hidden" animate="visible" style={{ background: '#fff', borderRadius: 24, padding: 32, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#1f3151', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: 20 }}>Monthly Breakdown</div>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {adminMonthly.map((d, i) => {
                    const prev = i > 0 ? adminMonthly[i - 1].value : null
                    const delta = prev !== null ? d.value - prev : null
                    return (
                      <div key={d.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 0', borderTop: i > 0 ? '1px solid #e2e8f0' : 'none' }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: '#1f3151' }}>{d.label}</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          {delta !== null && (
                            <span style={{ display: 'flex', alignItems: 'center', gap: 2, fontSize: 12, fontWeight: 700, color: delta >= 0 ? '#047857' : '#c53030' }}>
                              {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}%
                            </span>
                          )}
                          <span style={{ fontSize: 14, fontWeight: 800, color: '#1f3151', minWidth: 36, textAlign: 'right' }}>{d.value}%</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </motion.div>
            </div>
          ) : adminData ? (
            <AdminLanding data={adminData} onShowAnalytics={() => setShowAnalytics(true)} moreContent={<ReportsExportCard />} />
          ) : null
        ) : (
        // Breaks out of <main>'s padding so the hero can continue the header's gradient edge to
        // edge — in the mockup the header and hero are one unbroken band, not a card on a page.
        <div className="sm:-mx-6 sm:-mt-6 lg:-mx-12 lg:-mt-12" style={{ fontFamily: 'Poppins,sans-serif' }}>
          <HeroBand
            title={<>My <span style={{ color: '#80d4aa' }}>Health Clearance</span><br />&amp; Screening Center</>}
            description="View your personal annual physical exam status, submit diagnostic files (Chest X-Rays, Hep B titers), and check pending clearance approvals."
            chips={[{ icon: CalendarDays, text: 'Birth-Month APE Cycle' }]}
          />

          <div className="px-6 lg:px-[2.7vw]" style={{ paddingTop: 'clamp(24px, 2.9vw, 60px)' }}>
            {isUnitHead && <EscalationsCard state={escalations} />}
            {isUnitHead && <SectionPanel section={staffData?.section} departmentName={staffData?.department.name ?? ''} onRetry={() => setLoadAttempt((n) => n + 1)} />}
            {/* 3:2 on small laptops so the progress card's checklist labels don't truncate; the mockup's 2:1 from xl up. */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-6 xl:gap-[2.7vw]">
              <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible"
                style={{ borderRadius: 18, padding: 'clamp(22px, 2vw, 32px) clamp(20px, 2.8vw, 40px)', color: '#fff', display: 'flex', flexDirection: 'column', background: 'radial-gradient(farthest-side at 100% 0%, #0c6246 0%, #134747 50%, #1b2a47 92%) #1b2a47' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <h2 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', height: 28, padding: '0 16px', borderRadius: 999, background: '#121c2e', fontSize: 11, fontWeight: 700, letterSpacing: '0.02em', textTransform: 'uppercase' }}>
                    Surveillance Cycle: {card.cycleYear}
                  </h2>
                  <StatusChip card={card} />
                </div>
                <div style={{ marginTop: 'clamp(24px, 3vw, 44px)', fontSize: 12, fontWeight: 500, letterSpacing: '0.03em', textTransform: 'uppercase', color: '#8aa1b3' }}>{card.dateLabel}</div>
                <div style={{ fontSize: 'clamp(28px, 2.5vw, 56px)', fontWeight: 700, lineHeight: 1.17, letterSpacing: '-0.01em', marginTop: 2 }}>{card.date ? formatFullDate(card.date) : '—'}</div>
                <div style={{ marginTop: 10 }}><StatusMessage card={card} fontSize={14} /></div>
                {coming.length > 0 && <div style={{ marginTop: 24 }}><ComingUp lines={coming} /></div>}
                {/* The pending list sits at the foot of the card, so the card ends level with the progress card. */}
                <div style={{ flex: 1, minHeight: 24 }} />
                <div style={{ background: '#16233c', borderRadius: 10, padding: '14px 20px 14px 16px', display: 'flex', alignItems: 'center', gap: 14 }}>
                  <span aria-hidden="true" style={{ width: 44, height: 44, borderRadius: '50%', background: '#1b2a48', border: '1px solid rgba(255,255,255,0.04)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    {pending.length === 0 ? <CheckCircle2 size={20} color="#64d09e" strokeWidth={2} /> : <AlertTriangle size={20} color="#e1a13c" strokeWidth={2} />}
                  </span>
                  <PendingList pending={pending} />
                </div>
              </motion.div>

              <motion.div custom={3} variants={fadeRise} initial="hidden" animate="visible"
                style={{ background: '#fff', borderRadius: 20, border: '1px solid #edf0f3', padding: '22px 22px 30px', boxShadow: '0 1px 3px rgba(16,24,40,0.05)', display: 'flex', flexDirection: 'column' }}
              >
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#111827' }}>My Screening Progress</h2>
                <div style={{ height: 1, background: '#f0f2f5', marginTop: 14, marginBottom: 26 }} />
                <AnimatedRing
                  fluid
                  percent={staffData?.screeningProgress.percent ?? 0}
                  verified={staffData?.screeningProgress.verifiedCount ?? 0}
                  total={staffData?.screeningProgress.total ?? 3}
                  caption={ringCaption}
                />
                <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {(staffData?.screeningProgress.items ?? []).map(item => <ScreeningChecklistRow key={item.key} item={item} onSend={sendFor} />)}
                </div>
                {canSend && (
                  <motion.button onClick={() => router.push('/upload')}
                    whileHover={{ filter: 'brightness(1.25)' }} whileTap={{ scale: 0.98 }}
                    // The mockup's slim button for a mouse; a full 44px target on tablets and touch screens.
                    className="max-lg:min-h-11 pointer-coarse:min-h-11"
                    style={{ marginTop: 14, width: '100%', height: 34, background: '#111625', color: '#fff', border: 'none', borderRadius: 7, fontFamily: 'Poppins,sans-serif', fontSize: 14, fontWeight: 500, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}
                  >
                    <Upload size={16} color="#80d4aa" /> Submit Missing Document
                  </motion.button>
                )}
              </motion.div>
            </div>
          </div>
        </div>
        )}
      </div>
    </>
  )
}
