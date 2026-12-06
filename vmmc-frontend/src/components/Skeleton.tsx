'use client'

import { motion } from 'framer-motion'
import type { CSSProperties } from 'react'

/** The block colour on a dark gradient panel (the staff hero, the deadline card, the admin compliance card), so a
 * skeleton of a dark card is dark too instead of flashing a white box and then swapping to a dark one. */
export const SKELETON_ON_DARK = 'rgba(255,255,255,0.16)'

/** Pulsing placeholder block — the shared building block for all skeleton loading states.
 * Uses framer-motion (not Tailwind's animate-pulse) to match this app's established
 * convention: visual styling lives in inline style, Tailwind className is breakpoint-only. */
export function SkeletonBlock({ width = '100%', height = 16, radius = 8, style = {} }: { width?: number | string; height?: number | string; radius?: number; style?: CSSProperties }) {
  return (
    <motion.div
      aria-hidden="true"
      animate={{ opacity: [0.5, 1, 0.5] }}
      transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
      style={{ width, height, borderRadius: radius, background: '#e2e8f0', flexShrink: 0, ...style }}
    />
  )
}

/** A line of text: a box as tall as the real line (so the card or row it sits in is as tall) with a slimmer bar centred in it.
 * `tone` swaps the bar colour, e.g. `{ background: SKELETON_ON_DARK }` on a dark card. */
export function SkeletonLine({ width, line, bar, style, tone }: { width: number | string; line: number; bar: number; style?: CSSProperties; tone?: CSSProperties }) {
  return (
    <div style={{ height: line, display: 'flex', alignItems: 'center', ...style }}>
      <SkeletonBlock width={width} height={bar} radius={6} style={tone} />
    </div>
  )
}

/** Wraps a whole skeleton so a screen reader hears one "Loading" instead of nothing, and so the page is marked busy. */
export function SkeletonRegion({ label, className, style, children }: { label: string; className?: string; style?: CSSProperties; children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={className} style={style}>
      {children}
    </div>
  )
}

/** Matches this app's dominant list-row shape (icon/avatar box + title + meta line + trailing badge) —
 * see FRONTEND_STANDARDS.md section 5. Reused for any staff-directory-style list.
 * Sized like the admin phone directory row it stands in for (a white 40px circle, name + "DEPT • ID", status pill). */
export function SkeletonListRow() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#fff', borderRadius: 16, padding: 14, boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 12 }}>
      <SkeletonBlock width={40} height={40} radius={999} />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <SkeletonBlock width="55%" height={13} />
        <SkeletonBlock width="38%" height={12} />
      </div>
      <SkeletonBlock width={72} height={24} radius={999} />
    </div>
  )
}

/** A list row with a 40px icon square, a title line, a second line and something at the end: the shape of the upload screen's
 * "Recent Submissions" rows and the admin phone's review queue. `phone` is the white card the phone draws; `bordered` is the
 * desktop's grey-bordered row; `pill-and-date` is the queue's second line (a small pill, then the date). */
export function SkeletonIconRow({ variant = 'phone', second = 'line', end = 'icon' }: { variant?: 'phone' | 'bordered'; second?: 'line' | 'pill-and-date'; end?: 'icon' | 'badge' }) {
  const box: CSSProperties = variant === 'phone'
    ? { gap: 14, padding: 14, background: '#fff', borderRadius: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 12 }
    : { gap: 14, padding: '12px 16px', border: '1px solid #ebebeb', borderRadius: 12, background: '#fafcfd' }
  return (
    <div aria-hidden="true" style={{ display: 'flex', alignItems: 'center', ...box }}>
      <SkeletonBlock width={40} height={40} radius={10} />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <SkeletonBlock width="52%" height={13} />
        {second === 'pill-and-date'
          ? <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><SkeletonBlock width={84} height={20} radius={999} /><SkeletonBlock width={72} height={12} /></div>
          : <SkeletonBlock width="38%" height={12} />}
      </div>
      {end === 'badge' ? <SkeletonBlock width={88} height={26} radius={999} /> : <SkeletonBlock width={18} height={18} radius={6} />}
    </div>
  )
}

/** The compliance ratio donut's outline, drawn with the same geometry as the real chart (a 200-unit viewBox, radius 84, a 22-unit
 * stroke), so the ring sits at the same size and inset instead of filling its box. */
export function SkeletonDonut() {
  return (
    <div aria-hidden="true" style={{ width: 'min(100%, 340px)', aspectRatio: '1', margin: '18px auto 0' }}>
      <motion.svg viewBox="0 0 200 200" width="100%" height="100%" style={{ display: 'block' }} animate={{ opacity: [0.5, 1, 0.5] }} transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}>
        <circle cx="100" cy="100" r="84" fill="none" stroke="#e2e8f0" strokeWidth="22" />
      </motion.svg>
    </div>
  )
}

/** A chart legend: a swatch and a label per item, centred and wrapping onto further rows at the same widths the real legend does. */
export function SkeletonLegend({ widths }: { widths: number[] }) {
  return (
    <div aria-hidden="true" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px 22px', marginTop: 18 }}>
      {widths.map((w, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, height: 20 }}>
          <SkeletonBlock width={18} height={10} radius={2} />
          <SkeletonBlock width={w} height={12} />
        </div>
      ))}
    </div>
  )
}

/** A generic rounded card placeholder — for stat cards, summary cards, chart panels, etc. */
export function SkeletonCard({ height = 120, style = {} }: { height?: number | string; style?: CSSProperties }) {
  return (
    <div style={{ background: '#fff', borderRadius: 20, border: '1px solid #e2e8f0', padding: 20, boxShadow: '0 2px 4px rgba(0,0,0,0.02)', ...style }}>
      <SkeletonBlock width="40%" height={11} style={{ marginBottom: 14 }} />
      <SkeletonBlock width="60%" height={22} style={{ marginBottom: 10 }} />
      <SkeletonBlock width="100%" height={height} radius={12} />
    </div>
  )
}

/** The phone's small stat tile (icon, uppercase label, big number), the same box the dashboards and the overview use. */
export function SkeletonStatTile({ caption = false }: { caption?: boolean }) {
  return (
    <div style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.04)', minWidth: 0 }}>
      <SkeletonBlock width={18} height={18} radius={6} />
      {/* Line boxes as tall as the real text lines (an 18px label line, the 22px Poppins number's 33px line), so the tile is as tall. */}
      {/* With a caption the tile is one of the overview's "Due Soon (15 Days)" pair, whose label takes two lines on a phone. */}
      <div style={{ height: caption ? 36 : 18, marginTop: 8, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: caption ? 6 : 0 }}>
        <SkeletonBlock width="70%" height={12} />
        {caption && <SkeletonBlock width="34%" height={12} />}
      </div>
      <div style={{ height: 33, marginTop: 4, display: 'flex', alignItems: 'center' }}><SkeletonBlock width="36%" height={22} /></div>
      {/* The caption under the number runs to two lines in a tile this narrow. */}
      {caption && (
        <div style={{ marginTop: 2 }}>
          <div style={{ height: 18, display: 'flex', alignItems: 'center' }}><SkeletonBlock width="88%" height={12} /></div>
          <div style={{ height: 18, display: 'flex', alignItems: 'center' }}><SkeletonBlock width="46%" height={12} /></div>
        </div>
      )}
    </div>
  )
}

/** The staff directory card on desktop and tablet (Compliance.tsx's StaffCard): the 10px status arch on top, name and
 * department pill, ID and role, the two result rows, and the exam date beside the PDF button. */
export function SkeletonStaffCard() {
  return (
    <div style={{ background: '#fff', borderRadius: 24, boxShadow: '0 4px 12px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <div style={{ position: 'absolute', top: -1, left: -1, right: -1, bottom: -1, borderTop: '10px solid #e2e8f0', borderRadius: 24, pointerEvents: 'none' }} />
      <div style={{ padding: '32px 24px 24px', position: 'relative' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
          <SkeletonBlock width="58%" height={22} />
          <SkeletonBlock width={56} height={24} radius={999} />
        </div>
        <SkeletonBlock width="34%" height={13} style={{ marginBottom: 6 }} />
        <SkeletonBlock width="26%" height={13} style={{ marginBottom: 20 }} />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderRadius: 12, padding: '10px 14px', marginBottom: 12 }}>
          <SkeletonBlock width="34%" height={12} />
          <SkeletonBlock width={72} height={24} radius={999} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderRadius: 12, padding: '10px 14px', marginBottom: 24 }}>
          <SkeletonBlock width="30%" height={12} />
          <SkeletonBlock width={72} height={24} radius={999} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <SkeletonBlock width={70} height={12} />
            <SkeletonBlock width={90} height={12} />
          </div>
          <SkeletonBlock width={112} height={44} radius={10} />
        </div>
      </div>
    </div>
  )
}

/** The unit head's phone card (Compliance.tsx's MobileStaffCard): coloured left edge, initials square, name and
 * "ID • role", the two result boxes, and the full-width PDF button. */
export function SkeletonMobileStaffCard() {
  return (
    <div style={{ background: '#fff', borderRadius: 20, borderLeft: '5px solid #e2e8f0', boxShadow: '0 4px 12px rgba(0,0,0,0.05)', padding: 16, marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
        <SkeletonBlock width={40} height={40} radius={12} />
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SkeletonBlock width="62%" height={16} />
          <SkeletonBlock width="48%" height={12} />
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
        {[0, 1].map(i => (
          <div key={i} style={{ background: '#f8fafc', borderRadius: 12, padding: '10px 12px' }}>
            <SkeletonBlock width="60%" height={12} style={{ marginBottom: 6 }} />
            <SkeletonBlock width="42%" height={12} />
          </div>
        ))}
      </div>
      <SkeletonBlock height={44} radius={12} />
    </div>
  )
}

/** How one cell of a skeleton table row looks: a single text line, two stacked lines (name over ID), or a pill/button. */
export type SkeletonCellKind = 'line' | 'two-line' | 'pill' | 'button'

export interface SkeletonColumn {
  /** The same width the real <col> uses, so the skeleton columns sit exactly where the loaded ones will. */
  width: string
  align?: 'left' | 'center'
  kind: SkeletonCellKind
}

function SkeletonCell({ kind, align, index }: { kind: SkeletonCellKind; align: 'left' | 'center'; index: number }) {
  const justify = align === 'center' ? 'center' : 'flex-start'
  // A little variation between rows so a column does not look like a stamped bar.
  const lineWidth = `${[78, 62, 70, 54][index % 4]}%`
  if (kind === 'two-line') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <SkeletonBlock width={lineWidth} height={14} />
        <SkeletonBlock width="46%" height={12} />
      </div>
    )
  }
  if (kind === 'pill') return <div style={{ display: 'flex', justifyContent: justify }}><SkeletonBlock width={88} height={26} radius={999} /></div>
  if (kind === 'button') return <div style={{ display: 'flex', justifyContent: justify }}><SkeletonBlock width={116} height={40} radius={8} /></div>
  return <div style={{ display: 'flex', justifyContent: justify }}><SkeletonBlock width={align === 'center' ? '60%' : lineWidth} height={13} /></div>
}

/** The body rows of a skeleton table. Every column gets its own shape in the same cell padding and row height as the real
 * rows, so the header, the column lines and the row heights do not move when the data arrives. */
export function SkeletonTableRows({ columns, rows = 4, rowHeight, firstPadding = '10px 12px 10px 22px', cellPadding = '0 12px' }: {
  columns: SkeletonColumn[]; rows?: number; rowHeight: number; firstPadding?: string; cellPadding?: string
}) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} style={{ height: rowHeight, borderTop: '1px solid #eef1f5' }} aria-hidden="true">
          {columns.map((c, i) => (
            <td key={i} style={{ padding: i === 0 ? firstPadding : cellPadding, textAlign: c.align ?? 'left', verticalAlign: 'middle' }}>
              <SkeletonCell kind={c.kind} align={c.align ?? 'left'} index={r + i} />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

/** A bordered white card as the list screens draw them below laptop width (the history, review and registry cards). */
export function SkeletonBorderedCard({ height, children }: { height: number; children: React.ReactNode }) {
  return (
    <div aria-hidden="true" style={{ minHeight: height, background: '#fff', borderRadius: 14, border: '1px solid #e5e9f0', padding: 16 }}>
      {children}
    </div>
  )
}
