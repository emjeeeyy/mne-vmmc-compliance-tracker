'use client'

import { MotionConfig } from 'framer-motion'

/** For someone who asked their device for less motion, the app's cards and menus stop sliding and growing (they still fade).
 * Plain CSS transitions are handled in globals.css. */
export default function MotionPreference({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}
