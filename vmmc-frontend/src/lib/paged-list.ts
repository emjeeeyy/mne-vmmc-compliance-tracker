/**
 * A list that grows with "Load more" (the System Activity list in Profile, for every role) also needs a way back: after a few pages
 * it is far longer than the page it sits in, and there was no way to shorten it. The first page and the cursor that follows it are
 * remembered when it is first read, so "Show less" can go back to exactly that point and "Load more" carries on from there.
 */
export interface FirstPage<C> {
  count: number
  cursor: C | null
}

export function canShowLess(loaded: number, firstPage: FirstPage<unknown> | null): boolean {
  return firstPage !== null && loaded > firstPage.count
}

export function showLess<T, C>(items: T[], firstPage: FirstPage<C>): { items: T[]; cursor: C | null } {
  return { items: items.slice(0, firstPage.count), cursor: firstPage.cursor }
}
