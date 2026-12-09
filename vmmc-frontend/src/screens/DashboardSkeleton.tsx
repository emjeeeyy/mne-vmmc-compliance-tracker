'use client'

import type { CSSProperties, ReactNode } from 'react'
import { SkeletonBlock, SkeletonDonut, SkeletonLegend, SkeletonLine as Line, SkeletonRegion, SkeletonStatTile, SkeletonTableRows, SKELETON_ON_DARK, type SkeletonColumn } from '@/components/Skeleton'
import { HeroBandSkeleton } from '@/components/HeroBand'

/** What the dashboard shows while its one request is in flight.
 *
 * It is not a generic placeholder: there is one per role and per screen size, each drawing the same boxes the loaded page will
 * (same radii, padding, gradients, grid classes and line heights), so nothing jumps when the numbers arrive. The role is read
 * from the stored session before the first paint (this screen is only ever mounted on the client, after the auth guard has
 * passed), so an admin never sees a staff-shaped skeleton for a moment first.
 *
 * Keep it in step with Dashboard.tsx and AdminLanding.tsx: when a card there changes shape, change its skeleton here. */

const dark: CSSProperties = { background: SKELETON_ON_DARK }

const phoneCard = { background: '#fff', borderRadius: 20, padding: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.04)', marginBottom: 16 } as const
const deskCard = { background: '#fff', borderRadius: 18, boxShadow: '0 3px 6px rgba(15,23,42,0.14)', border: '1px solid #eef1f5' } as const

/** One of the three checklist rows (APE, Hep B titer, immunization): a status dot, the label, the state. */
function ChecklistRowSkeleton() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 11, minHeight: 44, padding: '0 14px 0 16px', borderRadius: 8, border: '1px solid #e8edf3', background: '#f7f9fc' }}>
      <SkeletonBlock width={16} height={16} radius={999} />
      <SkeletonBlock width="46%" height={12} />
      <div style={{ flex: 1 }} />
      <SkeletonBlock width={52} height={12} />
    </div>
  )
}

/** The progress ring's outline, drawn as a ring (not a filled disc) so it reads as the ring it becomes. */
function RingSkeleton({ size, fluid }: { size?: number; fluid?: boolean }) {
  const box = fluid ? 'clamp(140px, 11.3vw, 240px)' : size
  return (
    <div style={{ width: box, aspectRatio: '1', margin: '0 auto' }}>
      <SkeletonBlock width="100%" height="100%" radius={999} style={{ background: 'transparent', border: '6px solid #e2e8f0', boxSizing: 'border-box' }} />
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------------------------

/** A unit head's section panel (Dashboard.tsx `SectionPanel`), at the sizes measured on the real one with two overdue people: a 42px header,
 * three 72px tiles and a sentence, then the list (a row is 124px on a phone, where its tag and date wrap, and 98px from 640 up) and the link. */
function SectionPanelSkeleton() {
  return (
    <div style={{ background: '#fff', borderRadius: 20, border: '1px solid #e2e8f0', padding: 20, boxShadow: '0 2px 4px rgba(0,0,0,0.02)', marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <SkeletonBlock width={36} height={36} radius={10} />
        <div>
          <Line width={96} line={22.5} bar={15} />
          <Line width={128} line={18} bar={12} style={{ marginTop: 2 }} />
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-5 lg:gap-8">
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
            <SkeletonBlock height={72} radius={14} />
            <SkeletonBlock height={72} radius={14} />
            <SkeletonBlock height={72} radius={14} />
          </div>
          <Line width="56%" line={18} bar={12} style={{ marginTop: 12 }} />
        </div>
        <div>
          <Line width={92} line={18} bar={12} style={{ marginBottom: 10 }} />
          <div className="h-[123.5px] sm:h-[97.5px]" style={{ marginBottom: 8 }}><SkeletonBlock height="100%" radius={12} /></div>
          <div className="h-[123.5px] sm:h-[97.5px]"><SkeletonBlock height="100%" radius={12} /></div>
          <SkeletonBlock height={44} radius={10} style={{ marginTop: 14 }} />
        </div>
      </div>
    </div>
  )
}

function StaffPhone({ unitHead }: { unitHead: boolean }) {
  return (
    <div className="sm:hidden">
      {/* Hero */}
      <div style={{ borderRadius: 20, background: 'linear-gradient(135deg, #0c4f38 0%, #1f3151 100%)', padding: 20, marginBottom: 16 }}>
        <SkeletonBlock width={172} height={26} radius={999} style={{ ...dark, marginBottom: 14 }} />
        <div style={{ marginBottom: 14 }}>
          <Line width="78%" line={27.5} bar={20} tone={dark} />
          <Line width="54%" line={27.5} bar={20} tone={dark} />
        </div>
        <SkeletonBlock width={156} height={28} radius={999} style={dark} />
      </div>

      {/* The unit head's section panel */}
      {unitHead && <SectionPanelSkeleton />}

      {/* Deadline */}
      <div style={{ background: 'linear-gradient(135deg, #1f3151 0%, #1c4b6e 100%)', borderRadius: 20, padding: 20, marginBottom: 16 }}>
        {/* The two pills are as wide as the real ones, so they wrap onto two rows at exactly the phone widths the real ones do. */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
          <SkeletonBlock width={190} height={26} radius={999} style={dark} />
          <SkeletonBlock width={120} height={26} radius={999} style={dark} />
        </div>
        <Line width="62%" line={18} bar={12} tone={dark} style={{ marginBottom: 6 }} />
        <Line width="58%" line={39} bar={26} tone={dark} style={{ marginBottom: 14 }} />
        {/* The cycle sentence is long enough to take two lines on a phone. */}
        <div style={{ marginBottom: 14 }}>
          <Line width="94%" line={18} bar={12} tone={dark} />
          <Line width="46%" line={18} bar={12} tone={dark} />
        </div>
        {/* Pending requirements */}
        <div style={{ background: '#16233c', borderRadius: 10, padding: '12px 14px' }}>
          <SkeletonBlock width="62%" height={13} style={{ ...dark, marginBottom: 8 }} />
          <SkeletonBlock width="88%" height={12} style={dark} />
        </div>
      </div>

      {/* Screening progress */}
      <div style={{ background: '#fff', borderRadius: 20, border: '1px solid #e2e8f0', padding: 20, boxShadow: '0 2px 4px rgba(0,0,0,0.02)', marginBottom: 16 }}>
        <SkeletonBlock width={150} height={17} style={{ marginBottom: 12 }} />
        <RingSkeleton size={140} />
        <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <ChecklistRowSkeleton /><ChecklistRowSkeleton /><ChecklistRowSkeleton />
        </div>
        <SkeletonBlock height={44} radius={10} style={{ marginTop: 12 }} />
      </div>
    </div>
  )
}

function StaffDesktop({ unitHead }: { unitHead: boolean }) {
  return (
    <div className="hidden sm:block">
      <div className="sm:-mx-6 sm:-mt-6 lg:-mx-12 lg:-mt-12" style={{ fontFamily: 'Poppins,sans-serif' }}>
        <HeroBandSkeleton chipWidths={[170]} />
        <div className="px-6 lg:px-[2.7vw]" style={{ paddingTop: 'clamp(24px, 2.9vw, 60px)' }}>
          {unitHead && <SectionPanelSkeleton />}
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-6 xl:gap-[2.7vw]">
            {/* Deadline card */}
            <div style={{ borderRadius: 18, padding: 'clamp(22px, 2vw, 32px) clamp(20px, 2.8vw, 40px)', display: 'flex', flexDirection: 'column', background: 'radial-gradient(farthest-side at 100% 0%, #0c6246 0%, #134747 50%, #1b2a47 92%) #1b2a47' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <SkeletonBlock width={196} height={28} radius={999} style={dark} />
                <SkeletonBlock width={142} height={28} radius={999} style={dark} />
              </div>
              <Line width="34%" line={18} bar={12} tone={dark} style={{ marginTop: 'clamp(24px, 3vw, 44px)' }} />
              <div style={{ height: 'calc(clamp(28px, 2.5vw, 56px) * 1.17)', display: 'flex', alignItems: 'center', marginTop: 2 }}>
                <SkeletonBlock width="46%" height="72%" radius={8} style={dark} />
              </div>
              <Line width="58%" line={20} bar={12} tone={dark} style={{ marginTop: 10 }} />
              <div style={{ flex: 1, minHeight: 24 }} />
              <div style={{ background: '#16233c', borderRadius: 10, padding: '14px 20px 14px 16px', display: 'flex', alignItems: 'center', gap: 14 }}>
                <SkeletonBlock width={44} height={44} radius={999} style={dark} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <SkeletonBlock width="38%" height={13} style={{ ...dark, marginBottom: 7 }} />
                  <SkeletonBlock width="56%" height={12} style={dark} />
                </div>
              </div>
            </div>

            {/* Screening progress */}
            <div style={{ background: '#fff', borderRadius: 20, border: '1px solid #edf0f3', padding: '22px 22px 30px', boxShadow: '0 1px 3px rgba(16,24,40,0.05)', display: 'flex', flexDirection: 'column' }}>
              <SkeletonBlock width={170} height={18} />
              <div style={{ height: 1, background: '#f0f2f5', marginTop: 14, marginBottom: 26 }} />
              <RingSkeleton fluid />
              <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <ChecklistRowSkeleton /><ChecklistRowSkeleton /><ChecklistRowSkeleton />
              </div>
              <SkeletonBlock height={34} radius={7} style={{ marginTop: 14 }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------------------------------------------

function AdminPhone() {
  return (
    <div className="sm:hidden">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
        <Line width={176} line={33} bar={22} />
        <SkeletonBlock width={92} height={30} radius={999} />
      </div>

      {/* Hospital compliance */}
      <div style={{ background: 'linear-gradient(135deg, #1f3151 0%, #1c4b6e 100%)', borderRadius: 20, padding: 20, marginBottom: 16 }}>
        <Line width="52%" line={18} bar={12} tone={dark} style={{ marginBottom: 8 }} />
        <Line width="30%" line={39} bar={26} tone={dark} style={{ marginBottom: 14 }} />
        <SkeletonBlock height={6} radius={999} style={{ ...dark, marginBottom: 14 }} />
        <Line width="92%" line={18} bar={12} tone={dark} />
        <Line width="46%" line={18} bar={12} tone={dark} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        <SkeletonStatTile /><SkeletonStatTile />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 24 }}>
        <SkeletonStatTile caption /><SkeletonStatTile caption />
      </div>

      {/* Department clearance: one stacked bar per department, its three counts in words under the bar, then the legend */}
      <div style={phoneCard}>
        <Line width="62%" line={18} bar={12} />
        <Line width="80%" line={18} bar={12} style={{ marginTop: 2 }} />
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {[0, 1, 2, 3, 4].map(i => (
            <div key={i}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, height: 20 }}>
                <SkeletonBlock width="34%" height={13} />
                <SkeletonBlock width={58} height={12} />
              </div>
              <SkeletonBlock height={10} radius={5} style={{ marginTop: 2 }} />
              <Line width="68%" line={18} bar={12} style={{ marginTop: 8 }} />
            </div>
          ))}
        </div>
        <SkeletonLegend widths={[120, 115, 158]} />
      </div>

      {/* Compliance ratio donut, its legend and the target line */}
      <div style={phoneCard}>
        <Line width="54%" line={18} bar={12} />
        <Line width="72%" line={18} bar={12} style={{ marginTop: 2 }} />
        <SkeletonDonut />
        <SkeletonLegend widths={[112, 81, 114]} />
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #eef1f5', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, height: 33 }}>
          <SkeletonBlock width="30%" height={13} /><SkeletonBlock width="40%" height={13} />
        </div>
      </div>

      {/* Follow-up list, as cards */}
      <div style={{ ...deskCard, overflow: 'hidden', marginBottom: 16 }}>
        <div style={{ padding: '22px 24px 16px' }}>
          <Line width="86%" line={24} bar={16} />
          <Line width="62%" line={24} bar={16} />
          <Line width="94%" line={20} bar={12} style={{ marginTop: 2 }} />
          <Line width="48%" line={20} bar={12} />
          <SkeletonBlock width={128} height={30} radius={8} style={{ marginTop: 10 }} />
        </div>
        <div style={{ padding: '0 16px 16px', display: 'grid', gap: 12 }}>
          {[0, 1].map(i => (
            <div key={i} style={{ border: '1px solid #eef1f5', borderRadius: 14, padding: 16, background: '#fafcfd' }}>
              <Line width="48%" line={21} bar={15} />
              <Line width="74%" line={18} bar={12} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
                <SkeletonBlock width={88} height={26} radius={999} /><SkeletonBlock width={120} height={13} />
              </div>
              <SkeletonBlock width={132} height={44} radius={7} style={{ marginTop: 12 }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function AdminStatTileSkeleton() {
  return (
    <div style={{ ...deskCard, borderRadius: 16, padding: '18px 22px 16px', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <Line width="66%" line={18} bar={12} />
          <div style={{ height: 'calc(clamp(30px, 2.5vw, 44px) * 1.15)', display: 'flex', alignItems: 'center', marginTop: 4 }}>
            <SkeletonBlock width="38%" height="76%" radius={8} />
          </div>
        </div>
        <SkeletonBlock width={52} height={52} radius={14} />
      </div>
      <Line width="64%" line={18} bar={12} style={{ marginTop: 10 }} />
    </div>
  )
}

/** The title block every desktop admin card opens with (heading, one sentence under it, a hairline). */
function CardHeaderSkeleton({ right }: { right?: ReactNode }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Line width="62%" line={24} bar={16} />
          <Line width="82%" line={20} bar={12} style={{ marginTop: 2 }} />
        </div>
        {right}
      </div>
      <div style={{ height: 1, background: '#f0f2f5', marginTop: 14 }} />
    </div>
  )
}

const FOLLOW_UP_SKELETON_COLUMNS: SkeletonColumn[] = [
  { width: '23%', kind: 'two-line' },
  { width: '13%', kind: 'line', align: 'center' },
  { width: '16%', kind: 'pill', align: 'center' },
  { width: '18%', kind: 'line', align: 'center' },
  { width: '14%', kind: 'pill', align: 'center' },
  { width: '16%', kind: 'button', align: 'center' },
]

function AdminDesktop() {
  const barHeights = [86, 64, 48, 40, 30]
  return (
    <div className="hidden sm:block">
      <div className="sm:-mx-6 sm:-mt-6 lg:-mx-12 lg:-mt-12" style={{ fontFamily: 'Poppins,sans-serif' }}>
        <HeroBandSkeleton />
        <div className="px-6 lg:px-[2.7vw]" style={{ paddingTop: 'clamp(24px, 2.9vw, 60px)', paddingBottom: 24 }}>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-6">
            {[0, 1, 2, 3].map(i => <AdminStatTileSkeleton key={i} />)}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-6" style={{ marginTop: 24 }}>
            {/* Department bars */}
            <div style={{ ...deskCard, padding: '22px 24px 24px' }}>
              <CardHeaderSkeleton right={<SkeletonBlock width={70} height={28} radius={8} />} />
              <div style={{ display: 'grid', gridTemplateColumns: '34px minmax(0, 1fr)', marginTop: 18 }}>
                <div />
                <div style={{ position: 'relative', height: 'clamp(240px, 19vw, 340px)', borderBottom: '1px solid #c9d1db', display: 'flex' }}>
                  {barHeights.map((h, i) => (
                    <div key={i} style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'center', alignItems: 'flex-end' }}>
                      <SkeletonBlock width="70%" height={`${h}%`} radius={4} style={{ maxWidth: 112, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }} />
                    </div>
                  ))}
                </div>
                <div />
                <div style={{ display: 'flex', marginTop: 8 }}>
                  {barHeights.map((_, i) => <div key={i} style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'center', height: 18, alignItems: 'center' }}><SkeletonBlock width="56%" height={12} /></div>)}
                </div>
              </div>
              <SkeletonLegend widths={[120, 115, 158]} />
            </div>

            {/* Compliance ratio */}
            <div style={{ ...deskCard, padding: '22px 24px 24px' }}>
              <CardHeaderSkeleton />
              <SkeletonDonut />
              <SkeletonLegend widths={[112, 81, 114]} />
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #eef1f5', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, height: 33 }}>
                <SkeletonBlock width="30%" height={13} /><SkeletonBlock width="40%" height={13} />
              </div>
            </div>
          </div>

          {/* Follow-up list: the table from xl, cards below it, like the real card */}
          <div style={{ ...deskCard, overflow: 'hidden', marginTop: 24 }}>
            <div style={{ padding: '22px 24px 16px' }}>
              <Line width={340} line={24} bar={16} />
              <Line width={300} line={20} bar={12} style={{ marginTop: 2 }} />
            </div>
            <div className="hidden xl:block">
              <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                <colgroup>{FOLLOW_UP_SKELETON_COLUMNS.map((c, i) => <col key={i} style={{ width: c.width }} />)}</colgroup>
                <thead>
                  <tr style={{ background: '#f4f7fb', height: 50 }}>
                    {FOLLOW_UP_SKELETON_COLUMNS.map((c, i) => (
                      <th key={i} style={{ padding: i === 0 ? '0 12px 0 24px' : '0 12px', textAlign: c.align ?? 'left' }}>
                        <div style={{ display: 'flex', justifyContent: c.align === 'center' ? 'center' : 'flex-start' }}><SkeletonBlock width={72} height={12} /></div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <SkeletonTableRows columns={FOLLOW_UP_SKELETON_COLUMNS} rows={3} rowHeight={66} firstPadding="8px 12px 8px 24px" />
                </tbody>
              </table>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 xl:hidden" style={{ padding: '0 16px 16px' }}>
              {[0, 1].map(i => (
                <div key={i} style={{ border: '1px solid #eef1f5', borderRadius: 14, padding: 16, background: '#fafcfd' }}>
                  <SkeletonBlock width="48%" height={15} />
                  <SkeletonBlock width="72%" height={12} style={{ marginTop: 6 }} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
                    <SkeletonBlock width={88} height={26} radius={999} /><SkeletonBlock width={120} height={13} />
                  </div>
                  <SkeletonBlock width={132} height={44} radius={7} style={{ marginTop: 12 }} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function DashboardSkeleton({ role, unitHead = false }: { role: 'staff' | 'admin'; unitHead?: boolean }) {
  return (
    <SkeletonRegion label="Loading your dashboard">
      {role === 'admin' ? <><AdminPhone /><AdminDesktop /></> : <><StaffPhone unitHead={unitHead} /><StaffDesktop unitHead={unitHead} /></>}
    </SkeletonRegion>
  )
}
