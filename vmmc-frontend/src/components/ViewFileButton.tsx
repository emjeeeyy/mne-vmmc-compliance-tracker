'use client'

import { useState } from 'react'
import { api } from '@/lib/api'

/** "View my file": opens the file a person uploaded, in a new tab, through the short-lived link the server hands out
 * (the same one the reviewer's preview uses; the server only gives it to the owner and the people who review it).
 *
 * The tab is opened first, inside the tap, and pointed at the link once it arrives: a browser blocks a tab that is opened
 * after a wait, which is how a phone would have refused it. Its `opener` is cut so the file's page cannot reach back
 * into this one. */
export default function ViewFileButton({ documentId, minHeight = 44, label = 'View my file' }: { documentId: string; minHeight?: number; label?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const open = async () => {
    if (busy) return
    setError('')
    const tab = window.open('', '_blank')
    if (!tab) {
      setError('Your browser blocked the new tab. Allow pop-ups for this site and try again.')
      return
    }
    tab.opener = null
    tab.document.title = 'Opening your file…'
    setBusy(true)
    try {
      const { url } = await api.get<{ url: string }>(`/documents/${documentId}/file-url`)
      tab.location.href = url
    } catch {
      tab.close()
      setError('We could not open the file. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
      <button
        type="button"
        onClick={open}
        disabled={busy}
        style={{ minHeight, padding: '0 14px', background: '#fff', color: '#1f3151', border: '1px solid #cbd5e0', borderRadius: 8, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1, whiteSpace: 'nowrap' }}
      >
        {busy ? 'Opening…' : label}
      </button>
      {error && <span role="alert" style={{ fontSize: 12, color: '#b42318', lineHeight: 1.35 }}>{error}</span>}
    </span>
  )
}
