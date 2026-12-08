'use client'

import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Check, type LucideIcon } from 'lucide-react'
import { fadeRise } from '@/lib/motion'
import { SkeletonBlock, SKELETON_ON_DARK } from './Skeleton'

export interface HeroChip { icon: LucideIcon; text: string }

// The band's own box. The real hero and its skeleton both use these, so the skeleton cannot drift from the page it stands in for.
const BAND_STYLE = { background: 'linear-gradient(90deg, #1b2a47 0%, #265d4c 100%)', color: '#fff' } as const
const BAND_GRID_CLASS = 'grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-10 lg:gap-[2.8vw] items-center px-6 lg:px-[2.7vw]'
const BAND_GRID_STYLE = { paddingTop: 'clamp(16px, 1.6vw, 36px)', paddingBottom: 'clamp(32px, 3.8vw, 80px)' } as const
const TITLE_SIZE = 'clamp(28px, 2.57vw, 60px)'
const DESCRIPTION_SIZE = 'clamp(13px, 0.92vw, 19px)'

/** The hero while the page's data is still loading: the same band, the same grid and the same line heights, with grey bars where
 * the badge, the two title lines, the description, the chips and the building photo go. */
export function HeroBandSkeleton({ chipWidths = [150, 168] }: { chipWidths?: number[] }) {
  return (
    <div style={BAND_STYLE}>
      <div className={BAND_GRID_CLASS} style={BAND_GRID_STYLE}>
        <div>
          <SkeletonBlock width={236} height={24} radius={999} style={{ background: SKELETON_ON_DARK }} />
          <div style={{ margin: 'clamp(20px, 2.6vw, 56px) 0 0', display: 'flex', flexDirection: 'column', gap: 0 }}>
            {['72%', '58%'].map(w => (
              <div key={w} style={{ height: `calc(${TITLE_SIZE} * 1.19)`, display: 'flex', alignItems: 'center' }}>
                <SkeletonBlock width={w} height="72%" radius={8} style={{ background: SKELETON_ON_DARK }} />
              </div>
            ))}
          </div>
          <div style={{ maxWidth: '32em', margin: '16px 0 0', display: 'flex', flexDirection: 'column' }}>
            {['100%', '96%', '58%'].map(w => (
              <div key={w} style={{ height: `calc(${DESCRIPTION_SIZE} * 1.55)`, display: 'flex', alignItems: 'center' }}>
                <SkeletonBlock width={w} height="62%" radius={6} style={{ background: SKELETON_ON_DARK }} />
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 28 }}>
            {chipWidths.map(w => <SkeletonBlock key={w} width={w} height={32} radius={10} style={{ background: SKELETON_ON_DARK }} />)}
          </div>
        </div>
        <div className="hidden lg:block">
          <SkeletonBlock width="100%" height="auto" radius={16} style={{ aspectRatio: '760 / 300', background: SKELETON_ON_DARK }} />
        </div>
      </div>
    </div>
  )
}

/** The gradient band at the top of the staff and admin landing pages. It continues the header's own
 * gradient, so the two read as one unbroken band; callers wrap it in the negative-margin breakout that
 * cancels <main>'s padding. Side margins are the mockup's own proportion (22/820 of its frame), not a
 * centered max-width column. */
export default function HeroBand({ title, description, chips }: { title: ReactNode; description: string; chips: HeroChip[] }) {
  return (
    <div style={BAND_STYLE}>
      <div className={BAND_GRID_CLASS} style={BAND_GRID_STYLE}>
        <motion.div custom={0} variants={fadeRise} initial="hidden" animate="visible">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, height: 24, padding: '0 12px 0 8px', borderRadius: 999, background: '#265e4c', border: '1px solid rgba(128,212,170,0.22)', color: '#94e7d5', fontSize: 11, fontWeight: 500 }}>
            <span style={{ width: 13, height: 13, borderRadius: '50%', background: '#e1a13c', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Check size={8} color="#265e4c" strokeWidth={4} />
            </span>
            The #1 hospital for our nation&apos;s heroes
          </span>
          <h1 style={{ fontSize: TITLE_SIZE, fontWeight: 700, lineHeight: 1.19, margin: 'clamp(20px, 2.6vw, 56px) 0 0', letterSpacing: '-0.005em' }}>{title}</h1>
          <p style={{ fontSize: DESCRIPTION_SIZE, lineHeight: 1.55, color: '#c3cbd6', maxWidth: '32em', margin: '16px 0 0' }}>{description}</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 28 }}>
            {chips.map(({ icon: Icon, text }) => (
              <span key={text} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 32, padding: '0 14px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)', color: '#b9c1cd', fontSize: 12, fontWeight: 500 }}>
                <Icon size={17} color="#80d4aa" fill="#80d4aa" aria-hidden="true" /> {text}
              </span>
            ))}
          </div>
        </motion.div>
        <motion.div custom={1} variants={fadeRise} initial="hidden" animate="visible" className="hidden lg:block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/vmmc_building.webp" alt="Veterans Memorial Medical Center" style={{ display: 'block', width: '100%', aspectRatio: '760 / 300', objectFit: 'cover', borderRadius: 16 }} />
        </motion.div>
      </div>
    </div>
  )
}
