/**
 * Hands out a number for each read of something and says whether a given number is still the newest.
 *
 * Why it exists: the Profile page reads the person's profile and writes the answer into the Account Settings boxes. When a
 * second read started (the dev server runs every effect twice; the "Try again" button starts another), the first answer
 * could land after the person had begun typing and wipe what they typed. Only the newest read may be applied:
 *
 *   const id = reads.start()
 *   api.get(...).then((data) => { if (!reads.isLatest(id)) return; ...apply... })
 */
export interface LatestOnly {
  /** Begin a read. Every earlier read stops being the latest. */
  start: () => number
  /** True only for the read that was started last. */
  isLatest: (id: number) => boolean
}

export function createLatestOnly(): LatestOnly {
  let latest = 0
  return {
    start: () => ++latest,
    isLatest: (id) => id === latest,
  }
}
