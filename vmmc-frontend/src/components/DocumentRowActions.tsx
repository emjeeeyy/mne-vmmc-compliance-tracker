'use client'

import { isOpenRejection, type HistoryDoc } from '@/lib/document-history'
import ViewFileButton from './ViewFileButton'

/** A rejection that is history (an older one, or one a newer upload already answered): quiet grey, not red. */
export const QUIET_REJECTED = { bg: '#f1f5f9', color: '#4a5568', border: '#cbd5e0' } as const

/** What a person can do with one of their uploads: look at the file they sent, and, if it was sent back and is still
 * owed, send it again. Shared by "My Clearance & Logs" and the Submit page's Recent Submissions. */
export default function DocumentRowActions({ doc, onSendAgain, minHeight = 44 }: { doc: HistoryDoc; onSendAgain: () => void; minHeight?: number }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
      {isOpenRejection(doc) && (
        <button
          type="button"
          onClick={onSendAgain}
          style={{ minHeight, padding: '0 16px', background: '#006042', color: '#fff', border: 'none', borderRadius: 8, fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
        >
          Send again
        </button>
      )}
      <ViewFileButton documentId={doc.id} minHeight={minHeight} />
    </div>
  )
}
