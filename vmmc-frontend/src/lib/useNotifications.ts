'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import {
  NOTIFICATIONS_READ_EVENT,
  NOTIFICATION_REFRESH_MS,
  shouldRefreshNotifications,
  type NotificationItem,
} from '@/lib/notifications'

/**
 * The header bell's data, in two parts on purpose:
 * - the NUMBER of unread notices, asked for on every page change, about once a minute while the page is in view, and when the
 *   person comes back to the tab. It carries no message and is not written to the activity log.
 * - the MESSAGES, fetched only while the panel is open, because that is the person reading them (and it is logged).
 *
 * Opening the panel does NOT mark anything as read (it used to, which hid the unread mark from a person who only glanced at it).
 * The notices are marked read when the person presses "Mark all as read" (`markAllRead`) or opens the Notifications page.
 *
 * `loadError` is true when the last fetch of the messages failed. The panel then says so instead of "No notifications yet",
 * which would be false. A count that fails keeps the last number.
 */
export function useNotifications(pathname: string | null, bellOpen: boolean) {
  const [unread, setUnread] = useState(0)
  const [notifications, setNotifications] = useState<NotificationItem[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [markError, setMarkError] = useState('')
  const [marking, setMarking] = useState(false)
  const latestCount = useRef(0)
  const latestList = useRef(0)
  const counted = useRef(0)
  const panelOpen = useRef(bellOpen)
  const lastStartedAt = useRef<number | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /** Marks every notice read on the server. Answers whether it worked (a failure shows `markError` in the panel). */
  const markAllRead = useCallback(async (): Promise<boolean> => {
    setMarking(true)
    setMarkError('')
    try {
      const result = await api.patch<{ readAt: string }>('/me/notifications/read')
      latestCount.current++ // a count asked before this one is out of date
      counted.current = 0
      setUnread(0)
      setNotifications((current) => current?.map((n) => ({ ...n, readAt: n.readAt ?? result.readAt })) ?? null)
      setMarkError('')
      window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT))
      return true
    } catch {
      if (mounted.current) setMarkError('Could not mark notifications as read. Please try again.')
      return false
    } finally {
      if (mounted.current) setMarking(false)
    }
  }, [])

  const loadMessages = useCallback(() => {
    const request = ++latestList.current
    api
      .get<NotificationItem[]>('/me/notifications')
      .then((data) => {
        // Only the newest answer counts: a slow older one must not overwrite a newer list.
        if (!mounted.current || request !== latestList.current) return
        const items = data ?? []
        setNotifications(items)
        setLoadError(false)
      })
      .catch(() => {
        if (mounted.current && request === latestList.current) setLoadError(true)
      })
  }, [])

  /** `force` skips the "not twice within 5 seconds" rule (a page change, "marked as read" elsewhere). */
  const refreshCount = useCallback((force: boolean) => {
    const now = Date.now()
    if (!force && !shouldRefreshNotifications(lastStartedAt.current, now)) return
    lastStartedAt.current = now
    const request = ++latestCount.current
    api
      .get<{ unread: number }>('/me/notifications/unread-count')
      .then((data) => {
        if (!mounted.current || request !== latestCount.current) return
        counted.current = data?.unread ?? 0
        setUnread(counted.current)
        // Something arrived while the panel is open: the person is looking, so fetch it.
        if (panelOpen.current && counted.current > 0) loadMessages()
      })
      .catch(() => {})
  }, [loadMessages])

  // Opening the panel is what fetches the messages.
  useEffect(() => {
    panelOpen.current = bellOpen
    if (bellOpen) loadMessages()
  }, [bellOpen, loadMessages])

  // Every page change.
  useEffect(() => {
    refreshCount(true)
  }, [pathname, refreshCount])

  // While the page stays open: a timer that only asks when the tab is in view, and coming back to the tab.
  useEffect(() => {
    const inView = () => document.visibilityState === 'visible'
    const timer = window.setInterval(() => {
      if (inView()) refreshCount(false)
    }, NOTIFICATION_REFRESH_MS)
    const comeBack = () => {
      if (inView()) refreshCount(false)
    }
    const readElsewhere = () => refreshCount(true)
    document.addEventListener('visibilitychange', comeBack)
    window.addEventListener('focus', comeBack)
    window.addEventListener(NOTIFICATIONS_READ_EVENT, readElsewhere)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', comeBack)
      window.removeEventListener('focus', comeBack)
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, readElsewhere)
    }
  }, [refreshCount])

  return { notifications, unread, loadError, markError, marking, markAllRead, retry: loadMessages }
}

export type NotificationsState = ReturnType<typeof useNotifications>
