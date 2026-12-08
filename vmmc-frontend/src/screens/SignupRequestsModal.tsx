'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, Check } from 'lucide-react'
import { api } from '@/lib/api'
import { acceptedText, readRequests, requestFacts, type SignupRequest } from '@/lib/signup-requests'
import type { EmploymentType } from '@/lib/signup'
import { apiMessage, CloseButton, Field, focusRing, inputStyle, ModalShell, primaryButton, secondaryButton, SelectBox } from './RegistryModals'

const dangerButton = { ...secondaryButton, background: '#fff5f5', border: '1px solid #fecdca', color: '#b42318' } as const

/** One waiting request: what they sent, the Employee ID and staff type to give them, and Accept or Reject. */
function RequestCard({ request, onBusy, onDecided }: {
  request: SignupRequest
  onBusy: (busy: boolean) => void
  onDecided: (message: string, added: boolean) => void
}) {
  const uid = useId()
  const [type, setType] = useState<EmploymentType>(request.employmentType)
  // Left alone, the box follows the kind chosen; once typed in, it keeps what was typed.
  const [typed, setTyped] = useState<string | null>(null)
  const employeeId = typed ?? request.suggestedIds[type]
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null)
  const [error, setError] = useState('')
  const reasonRef = useRef<HTMLInputElement>(null)

  useEffect(() => { if (rejecting) reasonRef.current?.focus() }, [rejecting])

  const send = async (what: 'accept' | 'reject') => {
    if (busy) return
    setError('')
    setBusy(what)
    onBusy(true)
    try {
      if (what === 'accept') {
        const result = await api.patch<{ employeeId: string }>(`/signup-requests/${request.id}/approve`, { employeeId: employeeId.trim(), employmentType: type })
        onDecided(acceptedText(request.fullName, result.employeeId), true)
      } else {
        await api.patch(`/signup-requests/${request.id}/reject`, reason.trim() ? { reason: reason.trim() } : {})
        onDecided(`${request.fullName}’s request was rejected. We emailed them.`, false)
      }
    } catch (err) {
      setError(apiMessage(err, 'That did not go through. Please try again.'))
    } finally {
      setBusy(null)
      onBusy(false)
    }
  }

  return (
    <li style={{ border: '1px solid #e2e8f0', borderRadius: 14, padding: 16 }}>
      <h3 style={{ fontSize: 14, fontWeight: 700, color: '#111827', margin: 0, overflowWrap: 'anywhere' }}>{request.fullName}</h3>
      <p style={{ fontSize: 13, color: '#55667e', margin: '2px 0 0', overflowWrap: 'anywhere' }}>{request.email}</p>
      <dl style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 20px', margin: '10px 0 0' }}>
        {requestFacts(request).map(([label, value]) => (
          <div key={label} style={{ display: 'flex', gap: 6, fontSize: 13, minWidth: 0 }}>
            <dt style={{ color: '#5f6b7d' }}>{label}</dt>
            <dd style={{ margin: 0, color: '#111827', fontWeight: 500, overflowWrap: 'anywhere' }}>{value}</dd>
          </div>
        ))}
      </dl>

      {request.alreadyOnList ? (
        <p style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '12px 0 0', padding: '10px 14px', borderRadius: 10, background: '#fffaf0', border: '1px solid #feebc8', color: '#764000', fontSize: 13, lineHeight: 1.5 }}>
          <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
          <span>This email is already on the staff list as {request.alreadyOnList}. Reject this request: they can create their account with it.</span>
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" style={{ marginTop: 12 }}>
          <Field label="Staff type" htmlFor={`${uid}-type`}>
            <SelectBox id={`${uid}-type`} value={type} onChange={(v) => { setType(v as EmploymentType); setTyped(null); setError('') }}>
              <option value="PERMANENT">Permanent</option>
              <option value="COS">COS</option>
            </SelectBox>
          </Field>
          <Field label="Employee ID to give them" htmlFor={`${uid}-id`}>
            <input id={`${uid}-id`} value={employeeId} onChange={(e) => { setTyped(e.target.value); setError('') }} autoComplete="off" spellCheck={false} className={focusRing} style={inputStyle} />
          </Field>
        </div>
      )}

      {rejecting && (
        <div style={{ marginTop: 12 }}>
          <Field label="Reason (optional, they will read it)" htmlFor={`${uid}-reason`}>
            <input ref={reasonRef} id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" className={focusRing} style={inputStyle} />
          </Field>
        </div>
      )}

      {error && <p role="alert" style={{ fontSize: 13, fontWeight: 600, color: '#b42318', lineHeight: 1.5, margin: '10px 0 0' }}>{error}</p>}

      <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
        {rejecting ? (
          <>
            <button type="button" onClick={() => { setRejecting(false); setError('') }} disabled={busy !== null} style={secondaryButton}>Keep waiting</button>
            <button type="button" onClick={() => send('reject')} disabled={busy !== null} aria-label={`Reject request from ${request.fullName}`} style={{ ...dangerButton, opacity: busy ? 0.6 : 1 }}>
              {busy === 'reject' ? 'Rejecting…' : 'Reject request'}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => { setRejecting(true); setError('') }} disabled={busy !== null} aria-label={`Reject ${request.fullName}`} style={dangerButton}>Reject</button>
            {!request.alreadyOnList && (
              <button type="button" onClick={() => send('accept')} disabled={busy !== null} aria-label={`Accept ${request.fullName}`} style={{ ...primaryButton, opacity: busy ? 0.6 : 1 }}>
                {busy === 'accept' ? 'Accepting…' : 'Accept'}
              </button>
            )}
          </>
        )}
      </div>
    </li>
  )
}

export function SignupRequestsModal({ onClose, onChanged }: {
  onClose: () => void
  /** After a decision: how many are still waiting, and whether someone joined the staff list. */
  onChanged: (waiting: number, added: boolean) => void
}) {
  const titleId = useId()
  const [requests, setRequests] = useState<SignupRequest[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loadKey, setLoadKey] = useState(0)
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState(false)
  const doneRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    let cancelled = false
    setLoadError('')
    api.get<unknown>('/signup-requests')
      .then((raw) => { if (!cancelled) setRequests(readRequests(raw)) })
      .catch((err) => { if (!cancelled) setLoadError(apiMessage(err, 'The requests could not be loaded.')) })
    return () => { cancelled = true }
  }, [loadKey])

  // The card that was pressed is gone, so the outcome takes the focus.
  useEffect(() => { if (done) doneRef.current?.focus() }, [done])

  const decided = (id: string, message: string, added: boolean) => {
    const left = (requests ?? []).filter((r) => r.id !== id)
    setRequests(left)
    setDone(message)
    onChanged(left.length, added)
    // The suggested Employee IDs of the rest have moved on.
    if (added && left.length > 0) setLoadKey((k) => k + 1)
  }

  return (
    <ModalShell labelId={titleId} onClose={onClose} maxWidth={640} busy={busy}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, paddingBottom: 14, borderBottom: '1px solid #eef1f5' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 id={titleId} style={{ fontSize: 18, fontWeight: 700, color: '#111827', margin: 0, lineHeight: 1.3 }}>Sign-up Requests</h2>
          <p style={{ fontSize: 13, color: '#55667e', margin: '3px 0 0', lineHeight: 1.5 }}>People who were not on the staff list and asked to be added. Check each one against hospital records. Accepting adds them as staff.</p>
        </div>
        <CloseButton onClick={onClose} disabled={busy} />
      </div>

      {done && (
        <p ref={doneRef} tabIndex={-1} role="status" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, fontWeight: 600, color: '#00643a', lineHeight: 1.5, margin: '14px 0 0', outline: 'none' }}>
          <Check size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} /> <span>{done}</span>
        </p>
      )}
      {loadError && (
        <p role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 13, fontWeight: 600, color: '#b42318', margin: '14px 0 0' }}>
          {loadError}
          <button type="button" onClick={() => setLoadKey((k) => k + 1)} style={{ ...secondaryButton, padding: '0 16px' }}>Try again</button>
        </p>
      )}
      {!requests && !loadError && <p role="status" style={{ fontSize: 13, color: '#55667e', margin: '14px 0 0' }}>Loading…</p>}
      {requests && requests.length === 0 && <p style={{ fontSize: 13, color: '#55667e', margin: '14px 0 0' }}>Nobody is waiting.</p>}
      {requests && requests.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '14px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {requests.map((r) => (
            <RequestCard key={r.id} request={r} onBusy={setBusy} onDecided={(message, added) => decided(r.id, message, added)} />
          ))}
        </ul>
      )}
    </ModalShell>
  )
}
