'use client'

import { useEffect, useState } from 'react'
import { api } from './api'
import { acknowledgeFailure, ESCALATIONS_WAIT_MS, type Escalation } from './escalations'

/**
 * The unit head's escalations: loaded once, with a visible failure and a way to try again, and acknowledged one at a time.
 * (Both used to swallow their errors: a failed load looked like "no escalations", and a failed Acknowledge did nothing.)
 *
 * `escalations` is null until the first answer. `ready` is true once there is an answer or the wait ran out, so a page can wait
 * for the card (and not jump when it arrives) without a slow route holding it hostage.
 */
export function useEscalations(enabled: boolean) {
  const [escalations, setEscalations] = useState<Escalation[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [waitedLongEnough, setWaitedLongEnough] = useState(false)
  const [acknowledging, setAcknowledging] = useState<string | null>(null)
  const [ackError, setAckError] = useState<{ id: string; message: string } | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    api
      .get<Escalation[]>('/escalations')
      .then((list) => { if (!cancelled) { setEscalations(Array.isArray(list) ? list : []); setFailed(false) } })
      .catch(() => { if (!cancelled) { setEscalations((prev) => prev ?? []); setFailed(true) } })
      .finally(() => { if (!cancelled) setRetrying(false) })
    return () => { cancelled = true }
  }, [enabled, attempt])

  useEffect(() => {
    if (!enabled) return
    const timer = setTimeout(() => setWaitedLongEnough(true), ESCALATIONS_WAIT_MS)
    return () => clearTimeout(timer)
  }, [enabled])

  const retry = () => {
    setRetrying(true)
    setAttempt((n) => n + 1)
  }

  const acknowledge = async (id: string) => {
    setAcknowledging(id)
    setAckError(null)
    try {
      await api.patch(`/escalations/${id}/acknowledge`)
      setEscalations((prev) => (prev ?? []).map((e) => (e.id === id ? { ...e, status: 'ACKNOWLEDGED' } : e)))
    } catch (err) {
      setAckError({ id, message: acknowledgeFailure(err) })
    } finally {
      setAcknowledging(null)
    }
  }

  return { escalations, failed, retrying, retry, acknowledging, ackError, acknowledge, ready: !enabled || escalations !== null || waitedLongEnough }
}
