'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { Bell, ChevronDown, CircleUserRound, LogOut } from 'lucide-react'
import { api } from '@/lib/api'
import { getInitials, jobTitleUpdate, updateUser } from '@/lib/auth'
import { useDismiss } from '@/lib/useDismiss'

const itemStyle = {
  width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', minHeight: 44, background: 'none', border: 'none',
  cursor: 'pointer', fontSize: 13, fontWeight: 700, fontFamily: 'Public Sans, sans-serif', textAlign: 'left', borderRadius: 10,
  textDecoration: 'none', transition: 'background 0.15s',
} as const

/**
 * The name pill in the header and the menu under it: who is signed in (name, employee ID, section), the two pages a person
 * reaches from here most often, and Logout. The employee ID used to be visible only on the dashboard card and the phone
 * header, and people need it when they call HR.
 *
 * The section's NAME is not in the session (only its id is), so it is read from `GET /me/profile` each time the menu opens.
 * If that fails, or an older backend does not send it, the line is simply left out.
 *
 * The same read also refreshes the job title in the pill: the session keeps the title from the last sign-in, so after an
 * administrator approved a title change the pill showed the old one until the person signed in again.
 */
export default function ProfileMenu({
  role,
  fullName,
  jobTitle,
  employeeId,
  open,
  onToggle,
  onClose,
  onLogout,
}: {
  role: 'staff' | 'admin'
  fullName: string
  jobTitle: string
  employeeId: string
  open: boolean
  onToggle: () => void
  onClose: () => void
  onLogout: () => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const [section, setSection] = useState('')
  // The title the pill shows right now, readable from inside the effect below without making it run again on every change.
  const shownTitle = useRef(jobTitle)
  shownTitle.current = jobTitle

  useDismiss(open, onClose, containerRef, triggerRef)

  useEffect(() => {
    if (!open) return
    let active = true
    api
      .get<{ departmentName?: string | null; jobTitle?: string | null }>('/me/profile')
      .then((data) => {
        if (!active) return
        setSection(data?.departmentName ?? '')
        const change = jobTitleUpdate(shownTitle.current, data?.jobTitle)
        if (change) updateUser(change)
      })
      .catch(() => {
        // Deliberate: the section line is a nicety, so a failed read just leaves it out (or keeps the last one we had).
      })
    return () => {
      active = false
    }
  }, [open])

  const hover = (on: boolean, color: string) => (event: React.SyntheticEvent<HTMLElement>) => {
    event.currentTarget.style.background = on ? color : 'none'
  }

  return (
    <div ref={containerRef} style={{ position: 'relative', minWidth: 0 }}>
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        style={{ background: '#173d32', borderRadius: 999, display: 'flex', alignItems: 'center', gap: 10, height: 48, padding: '0 14px 0 5px', cursor: 'pointer', border: '1.5px solid #097542', fontFamily: 'Poppins,sans-serif', maxWidth: '100%', minWidth: 0 }}
      >
        <div aria-hidden="true" style={{ width: 36, height: 36, borderRadius: '50%', background: role === 'admin' ? 'linear-gradient(135deg, #2b6cb0 0%, #1b2a47 100%)' : 'linear-gradient(135deg, #1b2a47 0%, #29623a 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14, color: '#fff', flexShrink: 0 }}>{getInitials(fullName)}</div>
        {/* Always visible. The cap per range is the room the right column actually has there, so an unusually
            long name gets an ellipsis (full name on hover) instead of pushing the pill off-screen. */}
        <div className="hidden sm:block max-w-[140px] min-[1440px]:max-[1599px]:max-w-[150px] min-[1600px]:max-w-[220px]" style={{ textAlign: 'left', minWidth: 0, flex: '0 1 auto' }}>
          <div title={fullName} style={{ color: '#fff', fontSize: 14, fontWeight: 700, lineHeight: '18px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{fullName}</div>
          <div style={{ color: role === 'admin' ? '#63b3ed' : '#6cb693', fontSize: 12, fontWeight: 400, lineHeight: '15px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{jobTitle}</div>
        </div>
        {/* No aria-label: the button is named by its own words, so what a voice-control user sees is what it is called
            (WCAG 2.5.3). This menu is only shown from 640px up; phones have their own header. */}
        <span className="sr-only">, account menu</span>
        <motion.div animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.2 }} style={{ display: 'flex', marginLeft: 4 }}>
          <ChevronDown size={16} color="#fff" />
        </motion.div>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            id={menuId}
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            style={{ position: 'absolute', top: 'calc(100% + 8px)', right: 0, width: 248, maxWidth: '85vw', background: '#fff', borderRadius: 16, boxShadow: '0 12px 32px rgba(0,0,0,0.15)', border: '1px solid #e2e8f0', padding: 8, zIndex: 60 }}
          >
            <div style={{ padding: '10px 14px 12px', borderBottom: '1px solid #eef2f6', marginBottom: 6 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#1f3151', fontFamily: 'Poppins, sans-serif', overflowWrap: 'anywhere' }}>{fullName}</div>
              <div style={{ fontSize: 13, color: '#4a5568', marginTop: 2 }}>Employee ID: {employeeId}</div>
              {section && <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>{section}</div>}
            </div>
            <Link href="/profile" onClick={onClose} style={{ ...itemStyle, color: '#1f3151' }} onMouseEnter={hover(true, '#f4f7fb')} onMouseLeave={hover(false, '')}>
              <CircleUserRound size={16} strokeWidth={2.5} />
              Profile
            </Link>
            <Link href="/notifications" onClick={onClose} style={{ ...itemStyle, color: '#1f3151' }} onMouseEnter={hover(true, '#f4f7fb')} onMouseLeave={hover(false, '')}>
              <Bell size={16} strokeWidth={2.5} />
              Notifications
            </Link>
            <button type="button" onClick={onLogout} style={{ ...itemStyle, color: '#b42318' }} onMouseEnter={hover(true, '#fff5f5')} onMouseLeave={hover(false, '')}>
              <LogOut size={16} strokeWidth={2.5} />
              Logout
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
