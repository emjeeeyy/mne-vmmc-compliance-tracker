import type { TagTone } from '@/lib/section-registry'

const LOOK = {
  green: { bg: '#e6f9ee', color: '#006b36', border: '#9ae6b4' },
  // #92400e, not the palette's #b7791f: that one is 3.5:1 on this pale amber and axe fails it (found 10 December 2026); this is 6.8:1.
  amber: { bg: '#fffbea', color: '#92400e', border: '#f6e05e' },
  red: { bg: '#fff5f5', color: '#c53030', border: '#feb2b2' },
} as const

/** The small pill that says where a person stands: Cleared, Due Soon, Overdue or Critical (the paper's unit head screen asks for
 * one on every personnel card). The words say it; the colour only repeats them. Used by the registry cards and the dashboard list. */
export default function ToneTag({ label, tone }: { label: string; tone: TagTone }) {
  const look = LOOK[tone]
  return (
    <span style={{ background: look.bg, color: look.color, border: `1px solid ${look.border}`, borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>
      {label}
    </span>
  )
}
