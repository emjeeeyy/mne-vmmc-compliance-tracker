/**
 * The Clearance Rate card's comparison, for the phone and the desktop alike. The phone used to show the change from last month to this
 * one (the last two points of the monthly chart) with no words, while the desktop showed this cycle against the previous cycle, so one
 * card gave two numbers. There is one meaning now: the rate this cycle against the rate of the previous cycle.
 */
export const NO_PREVIOUS_CYCLE = 'No previous cycle on file'

export interface ClearanceTrend {
  delta: number
  /** No change counts as not worse. */
  up: boolean
  text: string
  label: string
}

/** `null` when there is no previous cycle to compare with. */
export function clearanceTrend(rate: number, previousCycleRate: number | null): ClearanceTrend | null {
  if (previousCycleRate === null) return null
  const delta = rate - previousCycleRate
  const up = delta >= 0
  return { delta, up, text: `${up ? '+' : '−'} ${Math.abs(delta)}%`, label: 'vs Previous Cycle' }
}
