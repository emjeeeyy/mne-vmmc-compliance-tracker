'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import {
  NOTIFICATIONS_READ_EVENT,
  NOTIFICATION_REFRESH_MS,
  shouldRefreshNotifications,
  unreadCount,
  type NotificationItem,
} from '@/lib/notifications'

/**
 * The header bell's data. It used to be loaded once per page change, so someone sitting on the dashboard never saw a new
 * notice ("your document was approved") until they clicked to another page. Now it also asks again about once a minute
 * while the page is in view, and straight away when the person comes back to the tab.
 *
 * `loadError` is true when the LAST ask failed. The bell then says so instead of "No notifications yet", which would be
 * false: an empty list and an unreachable server are different things.
 */
export function useNotifications(pathname: string | null) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [loadError, setLoadError] = useState(false)
  const [markError, setMarkError] = useState('')
  const latest = useRef(0)
  const lastStartedAt = useRef<number | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /** `force` skips the "not twice within 5 seconds" rule (a page change, a retry, "marked as read" elsewhere). */
  const refresh = useCallback((force: boolean) => {
    const now = Date.now()
    if (!force && !shouldRefreshNotifications(lastStartedAt.current, now)) return
    lastStartedAt.current = now
    const request = ++latest.current
    api
      .get<NotificationItem[]>('/me/notifications')
      .then((data) => {
        // Only the newest answer counts: a slow older one must not overwrite a newer list.
        if (!mounted.current || request !== latest.current) return
        setNotifications(data ?? [])
        setLoadError(false)
      })
      .catch(() => {
        if (mounted.current && request === latest.current) setLoadError(true)
      })
  }, [])

  // Every page change.
  useEffect(() => {
    refresh(true)
  }, [pathname, refresh])

  // While the page stays open: a timer that only asks when the tab is in view, and coming back to the tab.
  useEffect(() => {
    const inView = () => document.visibilityState === 'visible'
    const timer = window.setInterval(() => {
      if (inView()) refresh(false)
    }, NOTIFICATION_REFRESH_MS)
    const comeBack = () => {
      if (inView()) refresh(false)
    }
    const readElsewhere = () => refresh(true)
    document.addEventListener('visibilitychange', comeBack)
    window.addEventListener('focus', comeBack)
    window.addEventListener(NOTIFICATIONS_READ_EVENT, readElsewhere)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', comeBack)
      window.removeEventListener('focus', comeBack)
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, readElsewhere)
    }
  }, [refresh])

  const markAllRead = useCallback(async () => {
    try {
      const result = await api.patch<{ readAt: string }>('/me/notifications/read')
      setNotifications((current) => current.map((n) => ({ ...n, readAt: n.readAt ?? result.readAt })))
      setMarkError('')
      window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT))
    } catch {
      setMarkError('Could not mark notifications as read. Try again on the Notifications page.')
    }
  }, [])

  const retry = useCallback(() => refresh(true), [refresh])

  return { notifications, unread: unreadCount(notifications), loadError, markError, markAllRead, retry }
}

export type NotificationsState = ReturnType<typeof useNotifications>
