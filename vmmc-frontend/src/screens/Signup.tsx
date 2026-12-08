'use client'

import Link from 'next/link'
import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { ArrowLeft, BriefcaseBusiness, Building2, CheckCircle2, ChevronDown, Eye, EyeOff } from 'lucide-react'
import VmmcSeal from '@/components/VmmcSeal'
import OtpInput from '@/components/OtpInput'
import { api, ApiError, ApiConnectionError } from '@/lib/api'
import {
  EMPTY_REQUEST, nextStep, passwordProblem, requestBody, requestProblem, typeMismatchNotice,
  type CodeResult, type EmploymentType, type JoinPass, type RequestForm, type SignupProof,
} from '@/lib/signup'
import { todayInManila } from '@/lib/format'

/** Sign-up in three steps: ask for a code, prove the email with it, choose a password. Someone who is not on the staff
 * list sends their details instead of choosing a password, and an administrator answers by email. */
type Step = 'details' | 'code' | 'password' | 'done' | 'request' | 'sent' | 'waiting'

const RESEND_COOLDOWN_SECONDS = 30

const TITLES: Record<Step, string> = {
  details: 'Create your account',
  code: 'Check your email',
  password: 'Choose your password',
  done: 'Account ready',
  request: 'Ask to be added',
  sent: 'Request sent',
  waiting: 'Request waiting',
}

const TYPE_CHOICES = [
  { value: 'PERMANENT' as const, name: 'Permanent Staff', format: 'VMMC-YY-NNNN', Icon: Building2 },
  { value: 'COS' as const, name: 'COS Staff', format: 'VMMC-COS-YY-NNNN', Icon: BriefcaseBusiness },
]

const labelStyle = { display: 'block', fontSize: 12, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#1f3151', marginBottom: 6 } as const
const inputStyle = { width: '100%', padding: '14px 16px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 13, boxSizing: 'border-box', color: '#1f3151', background: '#fff' } as const
const inputClass = 'outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#006042]'
const primaryStyle = { width: '100%', padding: '15px 0', minHeight: 44, borderRadius: 12, border: 'none', background: 'linear-gradient(to right, #1f3151 0%, #29476b 40%, #0c4f38 75%, #00703f 100%)', color: '#fff', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 700 } as const
const linkStyle = { background: 'none', border: 'none', padding: '0 4px', minHeight: 44, cursor: 'pointer', color: '#047857', fontSize: 13, fontWeight: 700, textDecoration: 'underline' } as const

function errorText(err: unknown, fallback: string) {
  if (err instanceof ApiError) return err.message || fallback
  if (err instanceof ApiConnectionError) return 'Connection is slow or unavailable. Please try again.'
  return fallback
}

export default function Signup() {
  const router = useRouter()
  const [step, setStep] = useState<Step>('details')
  const [employmentType, setEmploymentType] = useState<EmploymentType | null>(null)
  const [email, setEmail] = useState('')
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false)
  const [otp, setOtp] = useState('')
  const [proof, setProof] = useState<SignupProof | null>(null)
  const [join, setJoin] = useState<JoinPass | null>(null)
  const [request, setRequest] = useState<RequestForm>(EMPTY_REQUEST)
  const [sentMessage, setSentMessage] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [employeeId, setEmployeeId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  // The cooldown keeps the time the button unlocks, not a tick count: phones pause timers while the person is in their email.
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(0)
  const [resent, setResent] = useState(false)
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000))
  const startCooldown = () => {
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
    const timer = setInterval(sync, 500)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [resendAt])

  const askForCode = () => api.post('/auth/signup', { email: email.trim(), privacyAcknowledged })

  const handleDetails = async () => {
    setError('')
    if (!employmentType) return setError('Please choose Permanent Staff or COS Staff.')
    if (!email.trim().includes('@')) return setError('Please enter a valid email address.')
    if (!privacyAcknowledged) return setError('Please read and acknowledge the Privacy Notice before creating your account.')
    if (submitting) return
    setSubmitting(true)
    try {
      await askForCode()
      setOtp('')
      setResent(false)
      startCooldown()
      setStep('code')
    } catch (err) {
      setError(errorText(err, 'Could not send the code. Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleResend = async () => {
    if (resendIn > 0 || submitting) return
    setError('')
    setSubmitting(true)
    try {
      await askForCode()
      setOtp('')
      setResent(true)
      startCooldown()
    } catch (err) {
      setError(errorText(err, 'Could not send the code. Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleCode = async () => {
    if (submitting) return
    if (otp.length !== 6) return setError('Please enter the 6-digit code.')
    setError('')
    setSubmitting(true)
    try {
      const result = await api.post<CodeResult>('/auth/signup/verify', { email: email.trim(), otp, employmentType })
      const next = nextStep(result)
      if (next === 'password') setProof(result as SignupProof)
      if (next === 'request') setJoin(result as JoinPass)
      setStep(next)
    } catch (err) {
      setError(errorText(err, 'That code is not right, or it has expired.'))
      // A refused code is useless to edit digit by digit. A dropped connection keeps what was typed.
      if (err instanceof ApiError) setOtp('')
    } finally {
      setSubmitting(false)
    }
  }

  const handlePassword = async () => {
    if (submitting || !proof) return
    const problem = passwordProblem(password, confirmation)
    if (problem) return setError(problem)
    setError('')
    setSubmitting(true)
    try {
      const result = await api.post<{ employeeId: string }>('/auth/signup/complete', { signupToken: proof.signupToken, password })
      setEmployeeId(result.employeeId)
      setStep('done')
    } catch (err) {
      setError(errorText(err, 'Unable to create the account.'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleRequest = async () => {
    if (submitting || !join) return
    const problem = requestProblem(request)
    if (problem) return setError(problem)
    setError('')
    setSubmitting(true)
    try {
      const result = await api.post<{ message: string }>('/auth/signup/request', requestBody(join.requestToken, request))
      setSentMessage(result.message)
      setStep('sent')
    } catch (err) {
      setError(errorText(err, 'Your request could not be sent. Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  const startOver = () => {
    setError('')
    setOtp('')
    setProof(null)
    setJoin(null)
    setPassword('')
    setConfirmation('')
    setStep('details')
  }

  const backButton = (
    <button type="button" onClick={() => router.push('/login')} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: 'none', border: 'none', cursor: 'pointer', color: '#1f3151', fontWeight: 700, padding: 0, minHeight: 44, marginBottom: 18 }}>
      <ArrowLeft size={16} />
      Back to sign in
    </button>
  )

  const errorMessage = error && (
    <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} style={{ fontSize: 12, fontWeight: 700, color: '#c53030', margin: '0 0 16px', textAlign: 'center', lineHeight: 1.6 }}>
      {error}
    </motion.p>
  )

  const primaryButton = (label: string, busyLabel: string) => (
    <button type="submit" disabled={submitting} style={{ ...primaryStyle, cursor: submitting ? 'default' : 'pointer', opacity: submitting ? 0.75 : 1 }}>
      {submitting ? busyLabel : label}
    </button>
  )

  const paragraph = { fontSize: 13, color: '#4a5568', lineHeight: 1.7, margin: '0 0 18px', textAlign: 'center' } as const

  // The phone and the tablet/desktop layouts both hold the form, so every id carries the layout it belongs to.
  const formBody = (layout: 'phone' | 'wide') => {
    if (step === 'details') {
      return (
        <form noValidate onSubmit={e => { e.preventDefault(); handleDetails() }}>
          <div role="group" aria-label="Type of staff" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 20 }}>
            {TYPE_CHOICES.map(({ value, name, format, Icon }) => {
              const chosen = employmentType === value
              return (
                <button key={value} type="button" aria-pressed={chosen} onClick={() => { setEmploymentType(value); setError('') }} style={{ border: chosen ? '2px solid #008d46' : '1px solid #e2e8f0', background: chosen ? '#e6f9ee' : '#fff', borderRadius: 14, padding: '18px 14px', cursor: 'pointer', color: '#1f3151', textAlign: 'left' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                    <Icon size={18} color={chosen ? '#008d46' : '#1f3151'} />
                    <span style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 700 }}>{name}</span>
                  </span>
                  <span style={{ display: 'block', fontSize: 12, color: '#4a5568' }}>{format}</span>
                </button>
              )
            })}
          </div>

          <div style={{ marginBottom: 20 }}>
            <label htmlFor={`${layout}-signup-email`} style={labelStyle}>Email address</label>
            <input id={`${layout}-signup-email`} type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@vmmc.gov.ph" aria-describedby={`${layout}-signup-email-help`} className={inputClass} style={inputStyle} />
            <div id={`${layout}-signup-email-help`} style={{ fontSize: 12, color: '#5a6678', marginTop: 8 }}>Use the email address the hospital has for you.</div>
          </div>

          <div style={{ margin: '0 0 16px' }}>
            <label htmlFor={`${layout}-signup-privacy`} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, color: '#40546b', fontSize: 13, lineHeight: 1.55, cursor: 'pointer' }}>
              <input id={`${layout}-signup-privacy`} type="checkbox" checked={privacyAcknowledged} onChange={e => { setPrivacyAcknowledged(e.target.checked); if (e.target.checked) setError('') }} style={{ width: 18, height: 18, flex: '0 0 18px', marginTop: 1, accentColor: '#008d46' }} />
              <span>I have read the Privacy Notice and acknowledge how my information is used to provide this system.</span>
            </label>
            <Link href="/privacy" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, marginLeft: 28, color: '#1d3d93', fontSize: 13, fontWeight: 700, textDecoration: 'underline' }}>
              Read the Privacy Notice
            </Link>
          </div>

          {errorMessage}
          {primaryButton('Send me a code', 'Sending…')}
        </form>
      )
    }

    if (step === 'code') {
      return (
        <form noValidate onSubmit={e => { e.preventDefault(); handleCode() }}>
          <p style={paragraph}>
            We have sent a message to <strong style={{ overflowWrap: 'anywhere' }}>{email.trim()}</strong>. Enter the 6-digit code from that email.
          </p>
          <OtpInput value={otp} onChange={v => { setOtp(v); if (error) setError('') }} onEnter={handleCode} invalid={!!error} disabled={submitting} label="Sign-up code" labelHidden autoFocus />
          <div style={{ marginTop: 16 }}>{errorMessage}</div>
          {primaryButton('Confirm code', 'Checking…')}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12, marginTop: 8 }}>
            <button type="button" onClick={handleResend} disabled={resendIn > 0 || submitting} style={{ ...linkStyle, cursor: resendIn > 0 ? 'default' : 'pointer', color: resendIn > 0 ? '#5a6678' : '#047857' }}>
              {resendIn > 0 ? `Send a new code in ${resendIn}s` : 'Send a new code'}
            </button>
            <button type="button" onClick={startOver} style={linkStyle}>Use a different email</button>
          </div>
          <p role="status" style={{ ...paragraph, fontSize: 12, margin: '8px 0 0' }}>
            {resent ? 'We have sent it again. ' : ''}Nothing arrived? Check the address, or contact the administrator.
          </p>
        </form>
      )
    }

    if (step === 'password' && proof) {
      const mismatch = typeMismatchNotice(employmentType, proof)
      const passwordField = (key: string, label: string, value: string, onChange: (v: string) => void) => (
        <div style={{ marginBottom: 16 }}>
          <label htmlFor={`${layout}-signup-${key}`} style={labelStyle}>{label}</label>
          <div style={{ position: 'relative' }}>
            <input id={`${layout}-signup-${key}`} type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={value} onChange={e => { onChange(e.target.value); if (error) setError('') }} className={inputClass} style={{ ...inputStyle, paddingRight: 48 }} />
            {key === 'password' && (
              <button type="button" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} style={{ position: 'absolute', right: 2, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', cursor: 'pointer', color: '#1f3151', padding: 0 }}>
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            )}
          </div>
        </div>
      )
      return (
        <form noValidate onSubmit={e => { e.preventDefault(); handlePassword() }}>
          <p style={paragraph}>
            {proof.employeeId ? <>Your Employee ID is <strong>{proof.employeeId}</strong>. </> : null}
            Choose a password of at least 8 characters.
          </p>
          {mismatch && (
            <p style={{ fontSize: 12, lineHeight: 1.6, color: '#764000', background: '#fffaf0', border: '1px solid #feebc8', borderRadius: 10, padding: '12px 14px', margin: '0 0 18px' }}>{mismatch}</p>
          )}
          {passwordField('password', 'New password', password, setPassword)}
          {passwordField('confirm', 'Type it again', confirmation, setConfirmation)}
          {errorMessage}
          {primaryButton('Create account', 'Creating account…')}
          <div style={{ textAlign: 'center', marginTop: 8 }}>
            <button type="button" onClick={startOver} style={linkStyle}>Start again</button>
          </div>
        </form>
      )
    }

    if (step === 'request' && join) {
      const set = (key: keyof RequestForm) => (value: string) => {
        setRequest(current => ({ ...current, [key]: value }))
        if (error) setError('')
      }
      const field = (key: keyof RequestForm, label: string, props: InputHTMLAttributes<HTMLInputElement> = {}) => (
        <div style={{ marginBottom: 16, minWidth: 0 }}>
          <label htmlFor={`${layout}-signup-${key}`} style={labelStyle}>{label}</label>
          <input id={`${layout}-signup-${key}`} {...props} value={request[key]} onChange={e => set(key)(e.target.value)} className={inputClass} style={{ ...inputStyle, minHeight: 48 }} />
        </div>
      )
      return (
        <form noValidate onSubmit={e => { e.preventDefault(); handleRequest() }}>
          <p style={paragraph}>
            <strong style={{ overflowWrap: 'anywhere' }}>{email.trim()}</strong> is not on the staff list yet. Send your details and an administrator will check them. You chose {employmentType === 'COS' ? 'COS Staff' : 'Permanent Staff'}.
          </p>
          {field('fullName', 'Full name', { autoComplete: 'name', maxLength: 100 })}
          <div style={{ marginBottom: 16 }}>
            <label htmlFor={`${layout}-signup-department`} style={labelStyle}>Department</label>
            <div style={{ position: 'relative' }}>
              <select id={`${layout}-signup-department`} value={request.departmentId} onChange={e => set('departmentId')(e.target.value)} className={inputClass} style={{ ...inputStyle, minHeight: 48, appearance: 'none', paddingRight: 40 }}>
                <option value="">Choose your department</option>
                {join.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <ChevronDown size={16} color="#1f3151" aria-hidden="true" style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            </div>
          </div>
          {field('jobTitle', 'Job title (optional)', { autoComplete: 'organization-title', maxLength: 120 })}
          <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-3">
            {field('birthDate', 'Birth date', { type: 'date', autoComplete: 'bday', max: todayInManila() })}
            {field('dateHired', 'Date hired', { type: 'date' })}
          </div>
          {field('mobileNumber', 'Mobile number (optional)', { type: 'tel', autoComplete: 'tel', placeholder: '09171234567', maxLength: 20 })}
          {errorMessage}
          {primaryButton('Send request', 'Sending…')}
          <div style={{ textAlign: 'center', marginTop: 8 }}>
            <button type="button" onClick={startOver} style={linkStyle}>Start again</button>
          </div>
        </form>
      )
    }

    const finished = (message: ReactNode) => (
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} style={{ textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
          <CheckCircle2 size={52} color="#008d46" aria-hidden="true" />
        </div>
        <p role="status" style={{ ...paragraph, fontSize: 14 }}>{message}</p>
        <button type="button" onClick={() => router.push('/login')} style={{ ...primaryStyle, cursor: 'pointer' }}>
          Go to sign in
        </button>
      </motion.div>
    )

    if (step === 'sent') return finished(sentMessage)
    if (step === 'waiting') return finished('Your request is already waiting for an administrator. We will email you when they have decided.')
    return finished(<>Log in with your Employee ID, <strong>{employeeId}</strong>, and the password you chose.</>)
  }

  const subtitle = step === 'details' ? 'Set up your account with your email. Not on the staff list yet? You can ask to be added.' : null

  return (
    <>
      {/* Mobile-native signup (phones, < sm) — matches Login.tsx/ForgotPassword.tsx's mobile treatment: no floating card, seal + wordmark directly on the gradient background. */}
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
          {backButton}

          <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <VmmcSeal size={88} />
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 18 }}>
              <span style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 800, fontSize: 24, color: '#1f3151', letterSpacing: '-0.02em' }}>VMMC</span>
              <span style={{ fontFamily: 'Poppins,sans-serif', fontWeight: 800, fontSize: 24, color: '#3a7d44', letterSpacing: '-0.02em' }}>TRACKER</span>
            </div>
            <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 20, fontWeight: 800, color: '#1f3151', textAlign: 'center', margin: '20px 0 0' }}>{TITLES[step]}</h1>
            {subtitle && <div style={{ fontSize: 13, color: '#4a5568', marginTop: 8, lineHeight: 1.6, textAlign: 'center' }}>{subtitle}</div>}
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: 0.15 }} style={{ marginTop: 28 }}>
            {formBody('phone')}
          </motion.div>
        </div>
      </div>

      {/* Tablet / desktop signup — floating card design. */}
      <div className="hidden sm:flex" style={{ minHeight: '100vh', background: 'linear-gradient(180deg, #edf5f2 0%, #ffffff 45%, #f8fafc 100%)', alignItems: 'center', justifyContent: 'center', padding: 32 }}>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} style={{ width: '100%', maxWidth: 540, background: '#fff', borderRadius: 28, boxShadow: '0 20px 60px rgba(0,0,0,0.08)', border: '1px solid #e2e8f0', padding: 32 }}>
          {backButton}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
            <VmmcSeal size={86} />
          </div>

          <div style={{ textAlign: 'center', marginBottom: 24 }}>
            <h1 style={{ fontFamily: 'Poppins,sans-serif', fontSize: 28, fontWeight: 800, color: '#1f3151', margin: 0 }}>{TITLES[step]}</h1>
            {subtitle && <div style={{ fontSize: 13, color: '#4a5568', marginTop: 8, lineHeight: 1.6 }}>{subtitle}</div>}
          </div>

          {formBody('wide')}
        </motion.div>
      </div>
    </>
  )
}
