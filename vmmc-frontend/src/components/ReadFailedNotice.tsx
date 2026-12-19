/** A read that failed must not look like an empty answer: this says so and offers "Try again" (a 44px button). Used wherever a list or a
 * figure would otherwise read "No …" or "0" because the request did not come back. */
export function ReadFailedNotice({ message, onRetry, align = 'center' }: { message: string; onRetry: () => void; align?: 'center' | 'start' }) {
  return (
    <div style={{ textAlign: align === 'center' ? 'center' : 'left', padding: '12px 0' }}>
      <p role="alert" style={{ fontSize: 13, fontWeight: 700, color: '#b42318', margin: '0 0 8px' }}>{message}</p>
      <button type="button" onClick={onRetry} style={{ minHeight: 44, padding: '0 18px', border: '1px solid #d5dce6', borderRadius: 10, background: '#fff', color: '#1f3151', fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Try again</button>
    </div>
  )
}
