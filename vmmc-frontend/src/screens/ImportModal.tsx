'use client'

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { AlertTriangle, Check, Download, Info } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import {
  examsToCheckText,
  fileProblem,
  importButtonLabel,
  importedMessage,
  kindPath,
  moreText,
  problemLocation,
  readReport,
  reportCounts,
  reportFromError,
  reportHeadline,
  templateCsv,
  templateFileName,
  windowText,
  type ImportCheckReport,
  type ImportCommitResult,
  type ImportKind,
  type ImportKindInfo,
  type ImportPreviewRow,
  type ImportProblem,
} from '@/lib/import-check'
import { apiMessage, CloseButton, Field, focusRing, inputStyle, ModalShell, primaryButton, secondaryButton, SelectBox } from './RegistryModals'

const GREEN = '#006042'

const fileInputClass = `${focusRing} file:mr-3 file:min-h-[44px] file:cursor-pointer file:rounded-[10px] file:border file:border-solid file:border-[#e2e6ec] file:bg-[#f7f9fc] file:px-5 file:text-[13px] file:font-semibold file:text-[#374151]`

type Tone = 'error' | 'warning' | 'note'
const TONE: Record<Tone, { bg: string; border: string; fg: string }> = {
  error: { bg: '#fff5f5', border: '#fed7d7', fg: '#b42318' },
  warning: { bg: '#fffaf0', border: '#feebc8', fg: '#764000' },
  note: { bg: '#f4f7fb', border: '#e2e6ec', fg: '#374151' },
}

const sectionTitle: CSSProperties = { fontSize: 13, fontWeight: 600, color: '#374151', letterSpacing: '0.03em', textTransform: 'uppercase', margin: 0 }

function downloadTemplate(info: ImportKindInfo) {
  const blob = new Blob([templateCsv(info.columns)], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = templateFileName(info.kind)
  a.click()
  URL.revokeObjectURL(url)
}

function ProblemList({ title, items, more, tone }: { title: string; items: ImportProblem[]; more: string | null; tone: Tone }) {
  const id = useId()
  if (items.length === 0 && !more) return null
  const colors = TONE[tone]
  return (
    <section aria-labelledby={id}>
      <h3 id={id} style={{ ...sectionTitle, color: colors.fg }}>{title}</h3>
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.map((p, i) => (
          <li key={`${p.line ?? 'f'}-${p.column ?? ''}-${i}`} style={{ background: colors.bg, border: `1px solid ${colors.border}`, borderRadius: 10, padding: '10px 14px', fontSize: 13, lineHeight: 1.5 }}>
            <strong style={{ display: 'block', fontWeight: 600, color: '#111827' }}>{problemLocation(p)}</strong>
            <span style={{ color: colors.fg, overflowWrap: 'anywhere' }}>{p.message}</span>
          </li>
        ))}
      </ul>
      {more && <p style={{ fontSize: 13, color: '#55667e', lineHeight: 1.5, margin: '8px 0 0' }}>{more}</p>}
    </section>
  )
}

/** Rows of the file in words: who, what, and the line it is on. */
function RowList({ title, hint, rows, more }: { title: string; hint: string; rows: ImportPreviewRow[]; more?: string | null }) {
  const id = useId()
  if (rows.length === 0) return null
  return (
    <section aria-labelledby={id}>
      <h3 id={id} style={sectionTitle}>{title}</h3>
      <p style={{ fontSize: 13, color: '#55667e', margin: '4px 0 0' }}>{hint}</p>
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((row) => (
          <li key={row.line} style={{ border: '1px solid #e2e6ec', borderRadius: 10, padding: '10px 14px', fontSize: 13, lineHeight: 1.5 }}>
            <strong style={{ fontWeight: 600, color: '#111827' }}>{row.person}</strong>
            <span style={{ color: '#55667e', overflowWrap: 'anywhere' }}> · {row.summary} · line {row.line}</span>
          </li>
        ))}
      </ul>
      {more && <p style={{ fontSize: 13, color: '#55667e', lineHeight: 1.5, margin: '8px 0 0' }}>{more}</p>}
    </section>
  )
}

/** What the check found, shown the same way for a check and for an import the server refused. */
function ReportView({ report }: { report: ImportCheckReport }) {
  const notesId = useId()
  const words = windowText(report.kind)
  const problems = report.errors.length > 0 || report.moreErrors > 0
  const banner = problems
    ? { bg: '#fff5f5', border: '#fed7d7', fg: '#b42318' }
    : report.canImport
      ? { bg: '#f0fff4', border: '#c6f6d5', fg: '#00643a' }
      : { bg: '#fffaf0', border: '#feebc8', fg: '#764000' }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <p role="status" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, margin: 0, padding: '12px 14px', borderRadius: 10, background: banner.bg, border: `1px solid ${banner.border}`, color: banner.fg, fontSize: 14, fontWeight: 600, lineHeight: 1.5 }}>
        {problems || !report.canImport
          ? <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          : <Check size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />}
        <span>{reportHeadline(report)}</span>
      </p>

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3" style={{ margin: 0 }}>
        {reportCounts(report).map((c) => (
          <div key={c.label} style={{ background: '#f4f7fb', borderRadius: 10, padding: '10px 14px' }}>
            <dt style={{ fontSize: 13, color: '#55667e' }}>{c.label}</dt>
            <dd style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#111827' }}>{c.value}</dd>
          </div>
        ))}
      </dl>

      <ProblemList title="Problems to correct" items={report.errors} more={moreText(report.moreErrors, 'problem')} tone="error" />
      <ProblemList title="Worth a look" items={report.warnings} more={moreText(report.moreWarnings, 'warning')} tone="warning" />
      <RowList title="Details that will be corrected" hint="Old, then new. Only people who have not signed up yet." rows={report.corrections} more={moreText(report.moreCorrections, 'correction')} />

      {report.notes.length > 0 && (
        <section aria-labelledby={notesId}>
          <h3 id={notesId} style={sectionTitle}>What the import will set off</h3>
          <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {report.notes.map((note, i) => (
              <li key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, background: TONE.note.bg, border: `1px solid ${TONE.note.border}`, borderRadius: 10, padding: '10px 14px', fontSize: 13, lineHeight: 1.5, color: TONE.note.fg }}>
                <Info size={18} color="#55667e" aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
                <span style={{ overflowWrap: 'anywhere' }}>{note}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <RowList title={words.previewTitle} hint={words.previewHint} rows={report.preview} />
    </div>
  )
}

/**
 * Loads the staff list or logbook data into the registry from a CSV file, in two steps the administrator sees: "Check file" reads it and reports
 * every problem and what would be saved, saving nothing; "Import" appears only once the check found no problem, and the server
 * checks the same file again before it saves (all of it, or none). What decides whether a row is acceptable is the server
 * (`vmmc-backend/src/imports/`); this window only sends the file and shows the answer.
 */
export function ImportModal({ initialKind, onClose, onImported }: {
  initialKind: ImportKind | null
  onClose: () => void
  onImported: (kind: ImportKind) => void
}) {
  const uid = useId()
  const titleId = `${uid}-title`
  const [kinds, setKinds] = useState<ImportKindInfo[] | null>(null)
  const [kindsError, setKindsError] = useState('')
  const [kindsKey, setKindsKey] = useState(0)
  const [kind, setKind] = useState<ImportKind>(initialKind ?? 'STAFF')
  const [file, setFile] = useState<File | null>(null)
  const [fileKey, setFileKey] = useState(0)
  const [fileError, setFileError] = useState('')
  const [report, setReport] = useState<ImportCheckReport | null>(null)
  const [result, setResult] = useState<ImportCommitResult | null>(null)
  const [busy, setBusy] = useState<'check' | 'import' | null>(null)
  const [error, setError] = useState('')
  const outcomeRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    setKindsError('')
    api.get<ImportKindInfo[]>('/imports/kinds')
      .then((list) => {
        if (cancelled) return
        const offered = Array.isArray(list) ? list : []
        setKinds(offered)
        // A server that does not offer the chosen kind yet (the two sides deploy separately): show what it does offer.
        setKind((current) => (offered.length === 0 || offered.some((k) => k.kind === current) ? current : offered[0].kind))
      })
      .catch((err) => { if (!cancelled) setKindsError(apiMessage(err, 'The import types could not be loaded.')) })
    return () => { cancelled = true }
  }, [kindsKey])

  // Move to what just came back: the result of a check or of the import is below the file chooser, off screen on a phone.
  useEffect(() => {
    if (report || result) outcomeRef.current?.focus()
  }, [report, result])

  const info = kinds?.find((k) => k.kind === kind) ?? null

  const forget = () => { setReport(null); setResult(null); setError('') }

  const chooseKind = (next: string) => { setKind(next as ImportKind); forget() }

  const chooseFile = (chosen: File | undefined) => {
    forget()
    setFileError('')
    if (!chosen) { setFile(null); return }
    const problem = fileProblem(chosen)
    if (problem) {
      setFile(null)
      setFileKey((k) => k + 1) // empties the chooser, so choosing the same file again (once corrected) is noticed
      setFileError(`${chosen.name}: ${problem}`)
      return
    }
    setFile(chosen)
  }

  const send = async (step: 'check' | 'import') => {
    if (!file || busy) return
    setBusy(step)
    setError('')
    try {
      const body = new FormData()
      body.append('file', file)
      if (step === 'check') {
        const checked = readReport(await api.post<unknown>(`/imports/check/${kindPath(kind)}`, body))
        if (!checked) { setError('The answer from the server could not be read. Please try again.'); return }
        setReport(checked)
        setResult(null)
      } else {
        const done = await api.post<ImportCommitResult>(`/imports/commit/${kindPath(kind)}`, body)
        setResult(done)
        setReport(null)
        onImported(kind)
      }
    } catch (err) {
      // A refused import carries the report it was refused on, so the same problems are shown without checking again.
      const refused = err instanceof ApiError ? reportFromError(err.body) : null
      if (refused) setReport(refused)
      setError(apiMessage(err, step === 'check' ? 'The file could not be checked. Please try again.' : 'The file could not be imported. Please try again.'))
    } finally {
      setBusy(null)
    }
  }

  // The file chooser is not on screen while the result is, so it comes back empty without being reset.
  const another = () => { setFile(null); setFileError(''); forget() }

  const words = windowText(kind)
  const toCheck = examsToCheckText(result?.examsToCheck)
  const checking = busy === 'check'
  const importing = busy === 'import'

  return (
    <ModalShell labelId={titleId} onClose={onClose} maxWidth={720} busy={busy !== null}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, paddingBottom: 14, borderBottom: '1px solid #eef1f5' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 id={titleId} style={{ fontSize: 18, fontWeight: 700, color: '#111827', margin: 0, lineHeight: 1.3 }}>Import from a File</h2>
          <p style={{ fontSize: 13, color: '#55667e', margin: '3px 0 0', lineHeight: 1.5 }}>{words.intro}</p>
        </div>
        <CloseButton onClick={onClose} disabled={busy !== null} />
      </div>

      {result ? (
        <div ref={outcomeRef} tabIndex={-1} style={{ marginTop: 18, outline: 'none' }}>
          <p role="status" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 14, color: '#00643a', fontWeight: 600, lineHeight: 1.5, margin: 0 }}>
            <Check size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{importedMessage(result)}</span>
          </p>
          {toCheck && (
            <p role="alert" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '12px 0 0', padding: '10px 14px', borderRadius: 10, background: TONE.warning.bg, border: `1px solid ${TONE.warning.border}`, color: TONE.warning.fg, fontSize: 13, fontWeight: 600, lineHeight: 1.5 }}>
              <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{toCheck}</span>
            </p>
          )}
          <p style={{ fontSize: 13, color: '#55667e', lineHeight: 1.5, margin: '10px 0 0' }}>{words.afterImport}</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 22, flexWrap: 'wrap' }}>
            <button type="button" onClick={another} style={secondaryButton}>Import another file</button>
            <button type="button" onClick={onClose} style={primaryButton}>Done</button>
          </div>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 18 }}>
            <Field label="What is in the file" htmlFor={`${uid}-kind`}>
              <SelectBox id={`${uid}-kind`} value={kind} onChange={chooseKind}>
                {kinds
                  ? kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)
                  : <option value={kind}>Loading…</option>}
              </SelectBox>
            </Field>
            {kindsError && (
              <p role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 13, fontWeight: 600, color: '#b42318', margin: 0 }}>
                {kindsError}
                <button type="button" onClick={() => setKindsKey((k) => k + 1)} style={{ ...secondaryButton, padding: '0 16px' }}>Try again</button>
              </p>
            )}

            {info && (
              <section aria-labelledby={`${uid}-columns`}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <h3 id={`${uid}-columns`} style={sectionTitle}>The file&rsquo;s columns</h3>
                  <button type="button" onClick={() => downloadTemplate(info)} style={{ ...secondaryButton, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Download size={18} aria-hidden="true" /> Download template
                  </button>
                </div>
                <p style={{ fontSize: 13, color: '#55667e', lineHeight: 1.5, margin: '6px 0 0' }}>{words.columns}</p>
                <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {info.columns.map((c) => (
                    <li key={c.name} style={{ fontSize: 13, lineHeight: 1.5, color: '#374151', overflowWrap: 'anywhere' }}>
                      <strong style={{ fontWeight: 600, color: '#111827' }}>{c.name}</strong>
                      <span style={{ color: '#55667e' }}> ({c.required ? 'required' : 'optional'})</span> {c.help}{c.example ? <span style={{ color: '#55667e' }}> For example: {c.example}</span> : null}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div>
              <label htmlFor={`${uid}-file`} style={{ display: 'block', fontSize: 13, fontWeight: 500, color: '#454545', marginBottom: 6 }}>CSV file (up to 1 MB and 2000 rows)</label>
              <input key={fileKey} id={`${uid}-file`} type="file" accept=".csv,text/csv" disabled={busy !== null}
                aria-describedby={fileError ? `${uid}-file-error` : `${uid}-file-hint`}
                onChange={(e) => chooseFile(e.target.files?.[0])}
                className={fileInputClass} style={{ ...inputStyle, padding: 6, height: 'auto', cursor: 'pointer' }}
              />
              <div id={`${uid}-file-hint`} style={{ fontSize: 13, color: '#5f6b7d', marginTop: 4, lineHeight: 1.5 }}>
                In Excel, save the sheet as &ldquo;CSV UTF-8 (Comma delimited)&rdquo;. If you change the file after choosing it, choose it again.
              </div>
              {fileError && <p id={`${uid}-file-error`} role="alert" style={{ fontSize: 13, fontWeight: 600, color: '#b42318', lineHeight: 1.5, margin: '8px 0 0' }}>{fileError}</p>}
            </div>

            {error && <p role="alert" style={{ fontSize: 13, fontWeight: 600, color: '#b42318', lineHeight: 1.5, margin: 0 }}>{error}</p>}

            {report && (
              <div ref={outcomeRef} tabIndex={-1} style={{ outline: 'none' }}>
                <ReportView report={report} />
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 22, flexWrap: 'wrap' }}>
            <button type="button" onClick={onClose} disabled={busy !== null} style={secondaryButton}>Close</button>
            <button type="button" onClick={() => send('check')} disabled={!file || busy !== null}
              style={{ ...(report?.canImport ? secondaryButton : primaryButton), opacity: !file || busy !== null ? 0.6 : 1, cursor: !file || busy !== null ? 'default' : 'pointer' }}
            >
              {checking ? 'Checking…' : report ? 'Check again' : 'Check file'}
            </button>
            {report?.canImport && (
              <button type="button" onClick={() => send('import')} disabled={busy !== null}
                style={{ ...primaryButton, background: GREEN, opacity: busy !== null ? 0.6 : 1, cursor: busy !== null ? 'default' : 'pointer' }}
              >
                {importing ? 'Importing…' : importButtonLabel(report)}
              </button>
            )}
          </div>
        </>
      )}
    </ModalShell>
  )
}
