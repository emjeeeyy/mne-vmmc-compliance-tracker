'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { Eye, EyeOff } from 'lucide-react'
import VmmcSeal from '@/components/VmmcSeal'
import OtpInput from '@/components/OtpInput'
import { fadeRise } from '@/lib/motion'
import { login, takeSessionEndedNotice, type AuthSession, setPasswordChangeRequired } from '@/lib/auth'
import { SESSION_ENDED_NOTICE } from '@/lib/session-ended'
import { api, ApiError, ApiConnectionError } from '@/lib/api'
import { formInputClass } from '@/lib/form-classes'
import { pageAfterLogin } from '@/lib/return-to'
import { readRememberedId, saveOrForgetId } from '@/lib/remembered-id'

interface MfaRequiredResponse {
  mfaRequired: true
  employeeId: string
  portal: 'staff' | 'admin'
}

/** How long the "Resend code" button waits after a code goes out, so a slow email isn't answered with a pile of new ones. */
const RESEND_COOLDOWN_SECONDS = 30

export default function Login() {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState<'staff' | 'admin'>('staff')
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(false)
  const [rememberFocus, setRememberFocus] = useState(false)
  const [employeeId, setEmployeeId] = useState('')
  const [password, setPassword] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [apiError, setApiError] = useState('')
  const [mfaStep, setMfaStep] = useState(false)
  const [otp, setOtp] = useState('')
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [resending, setResending] = useState(false)
  const [resentNotice, setResentNotice] = useState(false)
  // Sent back here because the session ended on its own: say so, once, instead of showing a bare sign-in page.
  const [sessionEnded, setSessionEnded] = useState(false)
  // The notice is taken (read and cleared) once. A development build runs an effect twice, and the second run must not undo the first.
  useEffect(() => { if (takeSessionEndedNotice()) setSessionEnded(true) }, [])
  // "Remember my ID": fill in the ID kept on this device by the last sign-in that ticked the box (the ID only, never a password).
  // It runs after the first paint because storage is not there during the server render.
  useEffect(() => {
    const kept = readRememberedId()
    if (!kept) return
    setEmployeeId(current => current || kept)
    setRemember(true)
  }, [])

  // The cooldown is a fixed deadline, not "count down one tick at a time": a phone browser pauses timers while the
  // person is in their email app, and a tick-counter would still say "in 22s" long after 30s had really passed.
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000))
  const startResendCooldown = () => {
    const t = Date.now()
    setNow(t)
    setResendAt(t + RESEND_COOLDOWN_SECONDS * 1000)
  }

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

  const missingFields = !employeeId.trim() || !password.trim()

  const finishLogin = (session: AuthSession) => {
    // Only a sign-in that worked changes what is remembered: a ticked box keeps the ID, an unticked one clears it.
    saveOrForgetId(remember, employeeId)
    login(session)
    if (session.mustChangePassword) {
      setPasswordChangeRequired(true)
      router.push('/first-login')
      return
    }
    router.push(pageAfterLogin())
  }

  const handleApiError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      setApiError(err.message || fallback)
    } else if (err instanceof ApiConnectionError) {
      setApiError('Connection is slow or unavailable. Please try again.')
    } else {
      setApiError('Something went wrong. Please try again.')
    }
  }

  const handleLogin = async () => {
    setAttempted(true)
    setApiError('')
    if (missingFields || submitting) return

    setSubmitting(true)
    try {
      const result = await api.post<AuthSession | MfaRequiredResponse>('/auth/login', {
        employeeId: employeeId.trim(),
        password,
        portal: activeTab,
      })
      if ('mfaRequired' in result) {
        setMfaStep(true)
        startResendCooldown()
        setResentNotice(false)
        return
      }
      finishLogin(result)
    } catch (err) {
      handleApiError(err, 'Invalid Employee ID or password. First time here? Create your account first.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleVerifyOtp = async () => {
    setApiError('')
    if (!otp.trim() || submitting) return

    setSubmitting(true)
    try {
      const session = await api.post<AuthSession>('/auth/verify-login-otp', {
        employeeId: employeeId.trim(),
        portal: activeTab,
        otp: otp.trim(),
      })
      finishLogin(session)
    } catch (err) {
      if (err instanceof ApiConnectionError) {
        // No answer came back, so the server may well have accepted this code and only the reply was lost. Telling the person
        // to type it again would fail ("already used"); the honest advice is to start over for a fresh code.
        setApiError('This is taking too long to answer. If it happens again, go back to login and request a new code.')
        return
      }
      handleApiError(err, 'Invalid or expired code.')
      // A rejected code is useless to edit digit by digit: start the boxes over.
      if (err instanceof ApiError) setOtp('')
    } finally {
      setSubmitting(false)
    }
  }

  /** Asks for a fresh code by repeating the password step. The password is still in memory from a moment ago, and
   * requiring it is the point: a resend that took only an Employee ID would let anyone flood a colleague's inbox.
   * The newest code replaces the older one, so only the latest email works. */
  const handleResend = async () => {
    if (resendIn > 0 || resending) return
    setApiError('')
    setResentNotice(false)
    setResending(true)
    try {
      const result = await api.post<AuthSession | MfaRequiredResponse>('/auth/login', {
        employeeId: employeeId.trim(),
        password,
        portal: activeTab,
      })
      if ('mfaRequired' in result) {
        setOtp('')
        startResendCooldown()
        setResentNotice(true)
        return
      }
      finishLogin(result)
    } catch (err) {
      handleApiError(err, 'Could not send a new code. Please log in again.')
    } finally {
      setResending(false)
    }
  }

  const backToLogin = () => {
    setMfaStep(false)
    setOtp('')
    setApiError('')
    setResendAt(0)
    setResentNotice(false)
  }

  const endedNotice = sessionEnded && (
    <p role="status" style={{ margin: '0 0 20px', padding: '10px 14px', background: '#fffaf0', border: '1px solid #feebc8', borderRadius: 10, fontSize: 13, fontWeight: 700, color: '#7b381b', lineHeight: 1.5 }}>
      {SESSION_ENDED_NOTICE}
    </p>
  )

  const tabRow = (
    <div style={{ display: 'flex', gap: 8, marginBottom: 28 }}>
      <button
        onClick={() => setActiveTab('staff')}
        style={{ flex: 1, padding: '12px 0', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10, border: 'none', cursor: 'pointer', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', background: activeTab === 'staff' ? 'linear-gradient(to right, #1f3151 0%, #1c4b4f 100%)' : '#f8fafc', color: activeTab === 'staff' ? '#fff' : '#5a6678', transition: 'all 0.2s' }}
      >
        Staff Login
      </button>
      <button
        onClick={() => setActiveTab('admin')}
        style={{ flex: 1, padding: '12px 0', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10, border: 'none', cursor: 'pointer', fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', background: activeTab === 'admin' ? 'linear-gradient(to right, #1f3151 0%, #1c4b4f 100%)' : '#f8fafc', color: activeTab === 'admin' ? '#fff' : '#5a6678', transition: 'all 0.2s' }}
      >
        Admin Login
      </button>
    </div>
  )

  const employeeIdField = (
    <div style={{ marginBottom: 16 }}>
      <label style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#1f3151', marginBottom: 6 }}>Employee ID</label>
      <input value={employeeId} placeholder="Enter ID number"
        // Employee IDs are all capitals (VMMC-25-0024), so whatever is typed or pasted shows as capitals: nobody has to
        // mind Caps Lock. Same length in and out, so the caret is put back where it was (setting a changed value on a
        // controlled input would otherwise throw it to the end). The backend folds case too, so this is only for the eye.
        onChange={e => {
          const input = e.currentTarget
          const { selectionStart, selectionEnd } = input
          setEmployeeId(input.value.toUpperCase())
          requestAnimationFrame(() => { if (document.activeElement === input) input.setSelectionRange(selectionStart, selectionEnd) })
        }}
        autoCapitalize="characters" autoCorrect="off" spellCheck={false}
        className={formInputClass} style={{ width: '100%', padding: '14px 16px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', transition: 'border-color 0.2s', boxSizing: 'border-box' }}
        onFocus={e => { e.currentTarget.style.borderColor = '#008d46' }}
        onBlur={e => { e.currentTarget.style.borderColor = '#e2e8f0' }}
        onKeyDown={e => { if (e.key === 'Enter') handleLogin() }}
      />
    </div>
  )

  const passwordField = (
    <div style={{ marginBottom: 20 }}>
      <label style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#1f3151', marginBottom: 6 }}>Password</label>
      <div style={{ position: 'relative' }}>
        <input type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter password"
          className={formInputClass} style={{ width: '100%', padding: '14px 40px 14px 16px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 13, fontFamily: 'Public Sans,sans-serif', color: '#1f3151', transition: 'border-color 0.2s', boxSizing: 'border-box' }}
          onFocus={e => { e.currentTarget.style.borderColor = '#008d46' }}
          onBlur={e => { e.currentTarget.style.borderColor = '#e2e8f0' }}
          onKeyDown={e => { if (e.key === 'Enter') handleLogin() }}
        />
        <button type="button" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} style={{ position: 'absolute', right: 2, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', cursor: 'pointer', color: '#1f3151', padding: 0 }}>
          {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  )

  const rememberRow = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
      <label title="Keeps your Employee ID on this device so you do not type it next time. Your password is never saved." style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#1f3151', minHeight: 44 }}>
        {/* The real checkbox sits invisibly over the drawn one so the keyboard and screen readers reach it (display:none hid it from both). */}
        <span style={{ position: 'relative', width: 14, height: 14, flexShrink: 0, borderRadius: 4, background: remember ? '#008d46' : '#fff', border: remember ? 'none' : '1px solid #cbd5e0', display: 'flex', alignItems: 'center', justifyContent: 'center', outline: rememberFocus ? '2px solid #008d46' : 'none', outlineOffset: 2 }}>
          {remember && <svg width="9" height="7" viewBox="0 0 10 8" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M1 4L3.5 6.5L9 1" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
          <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} onFocus={e => setRememberFocus(e.currentTarget.matches(':focus-visible'))} onBlur={() => setRememberFocus(false)} style={{ position: 'absolute', left: -15, top: -15, width: 44, height: 44, margin: 0, opacity: 0, cursor: 'pointer' }} />
        </span>
        Remember my ID
      </label>
      <button onClick={() => router.push('/forgot-password')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#047857', fontSize: 12, fontWeight: 700, textDecoration: 'underline', minHeight: 44, display: 'flex', alignItems: 'center' }}>Forgot Password?</button>
    </div>
  )

  const signupPrompt = (
    <div style={{ textAlign: 'center', marginBottom: 26, fontSize: 12, color: '#4a5568', fontWeight: 600 }}>
      Need an account?{' '}
      {/* On a phone the tap area is 44px tall: the padding adds the height and the negative margin gives it back, so the sentence
          does not move. Both go back to nothing from `sm`, where a mouse needs no such area. The padding is in the class,
          not in `style`, because an inline `padding` would beat it. */}
      <button onClick={() => router.push('/signup')} className="inline-block px-0 py-[13px] -my-[13px] sm:py-0 sm:my-0" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#047857', fontWeight: 800, textDecoration: 'underline' }}>
        Create one here
      </button>
    </div>
  )

  const loginError = attempted && (missingFields || apiError) && (
    <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', textAlign: 'center', marginBottom: 20, marginTop: -12 }}>
      {missingFields ? 'Please enter both your Employee ID and Password.' : apiError}
    </motion.p>
  )

  const loginButton = (
    <motion.button
      onClick={handleLogin}
      whileHover={submitting ? undefined : { scale: 1.02, filter: 'brightness(1.05)' }}
      whileTap={submitting ? undefined : { scale: 0.98 }}
      transition={{ duration: 0.15 }}
      disabled={submitting}
      style={{ width: '100%', padding: '14px 0', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(to right, #1f3151 0%, #29476b 40%, #0c4f38 75%, #00703f 100%)', color: '#fff', border: 'none', borderRadius: 10, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, cursor: submitting ? 'default' : 'pointer', marginBottom: 28, boxShadow: '0 8px 24px rgba(0,0,0,0.1)', opacity: submitting ? 0.75 : 1 }}
    >
      <AnimatePresence mode="wait">
        <motion.span key={submitting ? 'submitting' : activeTab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
          {submitting ? 'Logging in…' : `Log in as ${activeTab === 'staff' ? 'Staff' : 'Admin'}`}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  )

  const finePrint = (
    <>
      <p style={{ fontSize: 12, color: '#4a5568', textAlign: 'center', marginBottom: 32, lineHeight: 1.6, fontWeight: 500, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
        Read the{' '}
        <Link href="/privacy" className="inline-block py-[13px] -my-[13px] sm:py-0 sm:my-0" style={{ fontWeight: 800, color: '#1f3151', textDecoration: 'underline' }}>PRIVACY NOTICE</Link>
        {' '}to understand how account, health, and security information is handled.
      </p>
      <div style={{ textAlign: 'center' }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: '#3a7d44', letterSpacing: '0.1em', textTransform: 'uppercase' }}>AUTHORIZED ACCESS ONLY</span>
      </div>
    </>
  )

  const resendBlocked = resendIn > 0 || resending
  let resendLabel = 'Resend code'
  if (resending) resendLabel = 'Sending…'
  else if (resendIn > 0) resendLabel = `Resend code in ${resendIn}s`

  const otpStep = (
    <>
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 16, fontWeight: 800, color: '#1f3151', marginBottom: 8 }}>Enter Verification Code</div>
        <p style={{ fontSize: 12, color: '#5a6678', lineHeight: 1.6, margin: 0 }}>We sent a 6-digit code to the email on your account. It expires in 10 minutes.</p>
      </div>

      <div style={{ marginBottom: 20 }}>
        <OtpInput value={otp} onChange={v => { setOtp(v); if (apiError) setApiError('') }} onEnter={handleVerifyOtp} invalid={!!apiError} disabled={submitting} autoFocus />
      </div>

      {loginError}

      <motion.button
        onClick={handleVerifyOtp}
        whileHover={submitting ? undefined : { scale: 1.02, filter: 'brightness(1.05)' }}
        whileTap={submitting ? undefined : { scale: 0.98 }}
        transition={{ duration: 0.15 }}
        disabled={submitting || otp.length !== 6}
        style={{ width: '100%', padding: '14px 0', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(to right, #1f3151 0%, #29476b 40%, #0c4f38 75%, #00703f 100%)', color: '#fff', border: 'none', borderRadius: 10, fontFamily: 'Poppins,sans-serif', fontSize: 12, fontWeight: 700, cursor: submitting ? 'default' : 'pointer', marginBottom: 16, boxShadow: '0 8px 24px rgba(0,0,0,0.1)', opacity: submitting || otp.length !== 6 ? 0.6 : 1 }}
      >
        {submitting ? 'Verifying…' : 'Verify & Log In'}
      </motion.button>

      <div style={{ textAlign: 'center', marginBottom: 4 }}>
        <p style={{ fontSize: 12, color: '#5a6678', lineHeight: 1.6, margin: 0 }}>Didn&apos;t get the email? Check your spam folder, or ask for a new code.</p>
        <button
          type="button"
          onClick={handleResend}
          disabled={resendBlocked}
          style={{ background: 'none', border: 'none', padding: '0 12px', minHeight: 44, cursor: resendBlocked ? 'default' : 'pointer', color: resendBlocked ? '#5a6678' : '#047857', fontSize: 12, fontWeight: 700, textDecoration: resendBlocked ? 'none' : 'underline' }}
        >
          {resendLabel}
        </button>
        <p role="status" style={{ fontSize: 12, fontWeight: 700, color: '#047857', lineHeight: 1.5, margin: 0 }}>
          {resentNotice ? 'A new code was sent. Use the newest email; the earlier code no longer works.' : ''}
        </p>
      </div>

      <button onClick={backToLogin} style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', color: '#047857', fontSize: 12, fontWeight: 700, textDecoration: 'underline', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
        ← Back to login
      </button>
    </>
  )

  return (
    <>
      {/* Mobile-native login (phones, < sm) — distinct layout, not a reflow of the desktop card */}
      <div
        className="flex sm:hidden"
        style={{
          minHeight: '100vh',
          background: 'linear-gradient(180deg, #a9bce2 0%, #eef3f2 45%, #c6e8d2 100%)',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '56px 24px 40px',
        }}
      >
        <div style={{ width: '100%', maxWidth: 360 }}>
          <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <VmmcSeal size={104} />
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 20 }}>
              <span style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 800, fontSize: 28, color: '#1f3151', letterSpacing: '-0.02em' }}>VMMC</span>
              <span style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 800, fontSize: 28, color: '#3a7d44', letterSpacing: '-0.02em' }}>TRACKER</span>
            </div>
            <div style={{ fontSize: 12, color: '#5a6678', letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700, marginTop: 6, textAlign: 'center' }}>
              TB DOTS &amp; X-RAY COMPLIANCE
            </div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#1f3151', textAlign: 'center', lineHeight: 1.5, marginTop: 28 }}>
              Welcome to<br />VMMC TB DOTS Health Management
            </div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: 0.15 }} style={{ marginTop: 32 }}>
            {mfaStep ? otpStep : (
              <>
                {endedNotice}
                {tabRow}
                {employeeIdField}
                {passwordField}
                {rememberRow}
                {signupPrompt}
                {loginError}
                {loginButton}
                {finePrint}
              </>
            )}
          </motion.div>
        </div>
      </div>

      {/* Tablet / desktop login */}
      <div className="hidden sm:flex" style={{ flexDirection: 'column', minHeight: '100vh', background: '#fff' }}>
        <header className="px-4 sm:px-6" style={{ background: '#1c2538', height: 68, display: 'flex', alignItems: 'center', flexShrink: 0, zIndex: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <VmmcSeal size={42} />
            <div style={{ width: 1, height: 34, background: 'rgba(255,255,255,0.15)' }} />
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, lineHeight: 1.1 }}>
                <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 19, fontWeight: 800, color: '#4ade80', letterSpacing: '0.02em' }}>VMMC</span>
                <span style={{ fontFamily: 'Poppins,sans-serif', fontSize: 19, fontWeight: 800, color: '#fff', letterSpacing: '0.02em' }}>SURVEILLANCE</span>
              </div>
              <div style={{ fontSize: 12, color: '#e2e8f0', letterSpacing: '0.04em', textTransform: 'uppercase', marginTop: 4, fontWeight: 600 }}>
                TB DOTS &amp; PULMONARY COMPLIANCE REGISTRY
              </div>
            </div>
          </div>
          <div className="hidden md:block" style={{ marginLeft: 'auto', textAlign: 'right' }}>
            <div style={{ color: '#fff', fontSize: 13, fontWeight: 600, lineHeight: 1.2 }}>Veterans Memorial Medical Center</div>
            <div style={{ color: '#4ade80', fontSize: 12, fontWeight: 500, marginTop: 4 }}>Staff Personal Surveillance Dashboard</div>
          </div>
        </header>

        <div className="flex flex-col lg:flex-row" style={{ flex: 1, position: 'relative' }}>
          <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(circle at 90% 40%, rgba(160, 210, 180, 0.45) 0%, rgba(255, 255, 255, 0) 50%), radial-gradient(circle at 10% 90%, rgba(180, 215, 245, 0.6) 0%, rgba(255, 255, 255, 0) 50%), #ffffff', zIndex: 0 }} />

          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="w-full lg:flex-[0_0_60%] px-10 lg:px-20 lg:py-0"
            style={{ display: 'flex', flexDirection: 'column', zIndex: 1, paddingTop: 40, paddingBottom: 40 }}
          >
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start', paddingBottom: 40 }}>
              <motion.div className="gap-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 0.1 }} style={{ display: 'flex', alignItems: 'center', marginBottom: 40 }}>
                <VmmcSeal size={140} className="sm:!w-28 sm:!h-28 lg:!w-[140px] lg:!h-[140px]" />
                <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" style={{ textAlign: 'left' }}>
                  <div className="flex sm:items-baseline gap-2.5" style={{ marginBottom: 4 }}>
                    <span className="text-[44px] lg:text-[56px]" style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 800, color: '#1f3151', letterSpacing: '-0.02em' }}>VMMC</span>
                    <span className="text-[44px] lg:text-[56px]" style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 800, color: '#3a7d44', letterSpacing: '-0.02em' }}>TRACKER</span>
                  </div>
                  <div style={{ fontSize: 13, color: '#1f3151', letterSpacing: '0.12em', textTransform: 'uppercase', fontWeight: 700 }}>
                    TB DOTS &amp; X-RAY COMPLIANCE MANAGEMENT SYSTEM
                  </div>
                </motion.div>
              </motion.div>
              <motion.div custom={2} variants={fadeRise} initial="hidden" animate="visible" style={{ maxWidth: 540, textAlign: 'left' }}>
                <h2 className="text-[23px] lg:text-[26px]" style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 700, color: '#1f3151', marginBottom: 20, lineHeight: 1.3 }}>
                  Secure Hospital-wide Clinical Screening &amp; Surveillance Portal
                </h2>
                <p style={{ fontSize: 16, color: '#4a5568', lineHeight: 1.8 }}>
                  Designed exclusively for the clinicians, laboratory technicians, and administrators of the Veterans Memorial Medical Center. Securely monitor and review employee pulmonary compliance clearances, upload diagnostic X-Rays, and coordinate follow-up molecular testing loops instantly.
                </p>
              </motion.div>
            </div>

            <div className="hidden lg:flex" style={{ position: 'absolute', bottom: 32, left: 80, gap: 64, fontSize: 12, color: '#5a6678', whiteSpace: 'nowrap' }}>
              <span style={{ letterSpacing: '0.02em' }}>Veterans Memorial Medical Center • Department of Health</span>
              <span style={{ letterSpacing: '0.02em' }}>Data Privacy Compliant (RA 10173) • Intranet Code Active</span>
            </div>
          </motion.div>

          <div className="w-full lg:flex-1 px-10 lg:px-20 lg:py-0" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1, paddingTop: 40, paddingBottom: 40 }}>
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: 0.15 }}
              className="px-10 py-12"
              style={{ background: '#fff', borderRadius: 32, boxShadow: '0 20px 60px rgba(0,0,0,0.08), 0 4px 12px rgba(0,0,0,0.04)', width: '100%', maxWidth: 400 }}
            >
              <h2 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 24, fontWeight: 800, color: '#1f3151', marginBottom: 6 }}>Log In</h2>
              <p style={{ fontSize: 12, color: '#5a6678', marginBottom: 28, lineHeight: 1.6 }}>
                Input your secure credentials below to enter the active pulmonary compliance registry.
              </p>

              {mfaStep ? otpStep : (
                <>
                  {endedNotice}
                  {tabRow}
                  {employeeIdField}
                  {passwordField}
                  {rememberRow}
                  {signupPrompt}
                  {loginError}
                  {loginButton}
                  {finePrint}
                </>
              )}
            </motion.div>
          </div>
        </div>
      </div>
    </>
  )
}
