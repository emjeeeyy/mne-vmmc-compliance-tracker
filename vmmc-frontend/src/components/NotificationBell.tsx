'use client'

import { useId, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Bell } from 'lucide-react'
import { bellBody, notificationAction, notificationStyle, timeAgo } from '@/lib/notifications'
import type { NotificationsState } from '@/lib/useNotifications'
import { useDismiss } from '@/lib/useDismiss'
import type { PreciseRole } from '@/lib/auth'

function NotificationPanel({
  id,
  state,
  role,
  onViewAll,
  onNavigate,
}: {
  id: string
  state: NotificationsState
  /** Who is reading: an Escalation Alert leads a unit head and an administrator to different pages. */
  role: PreciseRole | null
  onViewAll: () => void
  onNavigate: (href: string) => void
}) {
  const { notifications, loadError, markError, retry } = state
  const body = bellBody(notifications, loadError)
  return (
    <motion.div
      id={id}
      role="region"
      aria-label="Notifications"
      initial={{ opacity: 0, y: -10, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.96 }}
      transition={{ duration: 0.15, ease: 'easeOut' }}
      style={{ position: 'absolute', top: 'calc(100% + 8px)', right: 0, width: 320, maxWidth: '85vw', maxHeight: 400, overflowY: 'auto', background: '#fff', borderRadius: 16, boxShadow: '0 12px 32px rgba(0,0,0,0.15)', border: '1px solid #e2e8f0', padding: 8, zIndex: 60 }}
    >
      <div style={{ fontSize: 12, fontWeight: 800, color: '#5f6b7d', letterSpacing: '0.08em', textTransform: 'uppercase', padding: '10px 12px 6px' }}>
        Notifications
      </div>
      {markError && <div role="alert" style={{ padding: '8px 12px', fontSize: 12, color: '#b42318' }}>{markError}</div>}
      {loadError && body === 'list' && (
        <div role="status" style={{ padding: '8px 12px', fontSize: 12, color: '#b42318' }}>
          Could not refresh. This list may be out of date.
        </div>
      )}
      {body === 'loading' ? (
        <div role="status" style={{ padding: '20px 12px', fontSize: 13, color: '#5f6b7d', textAlign: 'center' }}>Loading notifications…</div>
      ) : body === 'failed' ? (
        // An unreachable server is not "no notifications": say so, and let the person try again.
        <div style={{ padding: '16px 12px', textAlign: 'center' }}>
          <div role="alert" style={{ fontSize: 13, color: '#b42318', fontWeight: 600 }}>Could not load notifications.</div>
          <button
            type="button"
            onClick={retry}
            style={{ marginTop: 10, minHeight: 44, padding: '0 18px', background: '#f4f7fb', border: '1px solid #cbd5e0', borderRadius: 10, cursor: 'pointer', color: '#1f3151', fontSize: 13, fontWeight: 700, fontFamily: 'Poppins, sans-serif' }}
          >
            Try again
          </button>
        </div>
      ) : body === 'empty' ? (
        <div style={{ padding: '20px 12px', fontSize: 13, color: '#5f6b7d', textAlign: 'center' }}>No notifications yet.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {(notifications ?? []).map((n) => {
            const style = notificationStyle(n.eventType)
            const action = notificationAction(n.eventSubtype, role)
            return (
              <div key={n.id} style={{ display: 'flex', gap: 10, padding: '10px 12px', borderRadius: 10 }}>
                <div style={{ width: 8, height: 8, borderRadius: '50%', background: style.color, marginTop: 5, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: '#1f3151', fontWeight: 600, lineHeight: 1.4 }}>{n.message}</div>
                  <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 4 }}>{timeAgo(n.createdAt)}</div>
                  {action && (
                    <button type="button" onClick={() => onNavigate(action.href)} style={{ minHeight: 44, marginTop: 2, padding: 0, background: 'none', border: 'none', cursor: 'pointer', color: '#047857', fontFamily: 'Poppins, sans-serif', fontSize: 13, fontWeight: 700, textDecoration: 'underline' }}>
                      {action.label}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <button
        type="button"
        onClick={onViewAll}
        style={{ width: '100%', minHeight: 44, marginTop: 6, background: '#f4f7fb', border: 'none', borderRadius: 10, cursor: 'pointer', color: '#1f3151', fontSize: 13, fontWeight: 700, fontFamily: 'Poppins, sans-serif' }}
      >
        View all notifications
      </button>
    </motion.div>
  )
}

/**
 * The header bell: the unread badge, and the panel under it. One component for the phone header and the desktop header
 * (they used to be two copies, and the phone's copy lacked aria-expanded).
 *
 * Opening the panel counts as reading it, as before; `useNotifications` fetches the messages then and marks them.
 */
export default function NotificationBell({
  variant,
  state,
  role,
  open,
  onToggle,
  onClose,
  onViewAll,
  onNavigate,
}: {
  variant: 'phone' | 'desktop'
  state: NotificationsState
  role: PreciseRole | null
  open: boolean
  onToggle: () => void
  onClose: () => void
  onViewAll: () => void
  /** Go to a page a notice points to (closing the panel first). */
  onNavigate: (href: string) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const { unread } = state

  useDismiss(open, onClose, containerRef, triggerRef)

  const label = unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'
  const badge =
    unread > 0 ? (
      <span
        style={{
          position: 'absolute', top: -4, right: -4, minWidth: 16, height: 16, borderRadius: 999, background: '#c0262d', color: '#fff',
          fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px',
          ...(variant === 'desktop' ? { border: '2px solid #1b2a47' } : {}),
        }}
      >
        {unread > 9 ? '9+' : unread}
      </span>
    ) : null

  return (
    <div ref={containerRef} style={{ position: 'relative', flexShrink: 0 }}>
      {variant === 'phone' ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={onToggle}
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#1f3151', width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', marginRight: -4 }}
        >
          <span style={{ position: 'relative', display: 'flex' }}>
            <Bell size={20} />
            {badge}
          </span>
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={onToggle}
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          className="w-11 h-11 xl:max-[1440px]:pointer-fine:w-10 xl:max-[1440px]:pointer-fine:h-10"
          style={{ position: 'relative', background: '#173d32', border: '1.5px solid #097542', borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#fff' }}
        >
          <Bell size={16} />
          {badge}
        </button>
      )}
      <AnimatePresence>{open && <NotificationPanel id={panelId} state={state} role={role} onViewAll={onViewAll} onNavigate={onNavigate} />}</AnimatePresence>
    </div>
  )
}
