'use client'

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import OtpInput from '@/components/OtpInput'

const RESEND_COOLDOWN_SECONDS = 30

interface EmailCodeStepProps {
  /** The address the code was just emailed to. */
  sentTo: string
  minutes: number
  code: string
  onCode: (value: string) => void
  /** Why the last attempt failed, or ''. */
  error: string
  /** The code is being checked. */
  busy: boolean
  onConfirm: () => void
  /** Asks for a new code. Resolves true when one was sent. */
  onResend: () => Promise<boolean>
  onBack: () => void
}

/**
 * The second half of changing the sign-in email: the person types the code that was sent to the NEW address. Only then is
 * the address changed (see POST /me/email-change/confirm), so a mistyped address can never lock anyone out.
 */
export default function EmailCodeStep({ sentTo, minutes, code, onCode, error, busy, onConfirm, onResend, onBack }: Readonly<EmailCodeStepProps>) {
  // The cooldown is a fixed deadline, not "count down one tick at a time": a phone browser pauses timers while the person
  // is in their email app, and a tick-counter would still say "in 22s" long after 30s had really passed.
  const [resendAt, setResendAt] = useState(() => Date.now() + RESEND_COOLDOWN_SECONDS * 1000)
  const [now, setNow] = useState(() => Date.now())
  const [resending, setResending] = useState(false)
  const [resent, setResent] = useState(false)
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000))

  useEffect(() => {
    if (resendAt <= Date.now()) return
    const sync = () => {
      const t = Date.now()
      setNow(t)
      if (t >= resendAt) clearInterval(timer)
    }
    const timer = setInterval(sync, 1000)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [resendAt])

  const resendBlocked = resending || busy || resendIn > 0
  const handleResend = async () => {
    if (resendBlocked) return
    setResending(true)
    setResent(false)
    const sent = await onResend()
    setResending(false)
    if (sent) {
      const t = Date.now()
      setNow(t)
      setResendAt(t + RESEND_COOLDOWN_SECONDS * 1000)
      setResent(true)
      onCode('')
    }
  }

  let resendLabel = 'Send a new code'
  if (resending) resendLabel = 'Sending…'
  else if (resendIn > 0) resendLabel = `Send a new code in ${resendIn}s`

  return (
    <div>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#1f3151', lineHeight: 1.5, margin: '0 0 6px' }}>Confirm your new email address</p>
      <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.5, margin: '0 0 16px' }}>
        We sent a 6-digit code to
        <strong style={{ display: 'block', color: '#1f3151', fontSize: 13, margin: '2px 0', overflowWrap: 'anywhere' }}>{sentTo}</strong>
        It expires in {minutes} minutes. Your sign-in email changes only after you enter it.
      </p>

      <div style={{ marginBottom: 14 }}>
        <OtpInput value={code} onChange={onCode} onEnter={onConfirm} invalid={!!error} disabled={busy} label="Email confirmation code" labelHidden autoFocus />
      </div>

      {error && <p role="alert" style={{ fontSize: 12, fontWeight: 700, color: '#c53030', margin: '0 0 12px', lineHeight: 1.5 }}>{error}</p>}

      <button
        type="button"
        onClick={onConfirm}
        disabled={busy || code.length !== 6}
        style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, minHeight: 44, background: '#008541', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700, cursor: busy || code.length !== 6 ? 'default' : 'pointer', opacity: busy || code.length !== 6 ? 0.6 : 1 }}
      >
        {busy ? 'Confirming…' : <><Check size={15} aria-hidden="true" /> Confirm and Save</>}
      </button>

      <div style={{ textAlign: 'center', marginTop: 8 }}>
        <p style={{ fontSize: 12, color: '#5f6b7d', lineHeight: 1.5, margin: 0 }}>Nothing arrived? Check the spelling above and your spam folder.</p>
        <button
          type="button"
          onClick={handleResend}
          disabled={resendBlocked}
          style={{ background: 'none', border: 'none', padding: '0 12px', minHeight: 44, cursor: resendBlocked ? 'default' : 'pointer', color: resendBlocked ? '#5f6b7d' : '#047857', fontSize: 12, fontWeight: 700, textDecoration: resendBlocked ? 'none' : 'underline' }}
        >
          {resendLabel}
        </button>
        <p role="status" style={{ fontSize: 12, fontWeight: 700, color: '#047857', lineHeight: 1.5, margin: 0 }}>
          {resent ? 'A new code was sent. Use the newest email; the earlier code no longer works.' : ''}
        </p>
      </div>

      <button
        type="button"
        onClick={onBack}
        disabled={busy}
        style={{ width: '100%', background: 'none', border: 'none', cursor: busy ? 'default' : 'pointer', color: '#047857', fontSize: 12, fontWeight: 700, textDecoration: 'underline', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      >
        ← Back to change the address
      </button>
    </div>
  )
}
