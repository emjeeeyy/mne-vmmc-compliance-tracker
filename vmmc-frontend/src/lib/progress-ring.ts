/** What a screen reader hears for the progress ring: a progress bar that says how many items are verified. */
export function ringProgress(verified: number, total: number) {
  const now = Math.max(0, Math.min(verified, total))
  return {
    role: 'progressbar',
    'aria-label': 'My screening progress',
    'aria-valuemin': 0,
    'aria-valuemax': total,
    'aria-valuenow': now,
    'aria-valuetext': `${now} of ${total} verified`,
  } as const
}
