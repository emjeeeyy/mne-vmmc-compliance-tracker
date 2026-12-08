/** The database answers at most this many rows per request (supabase/config.toml, max_rows). */
export const PAGE_SIZE = 1000;

/**
 * A long list, read a page at a time. Reading several years of compliance records at once reaches the limit with far fewer
 * staff than one year did, and a cut-off list is silent: the people past it would simply not be checked or shown.
 * `page` builds a fresh query for the rows `from` to `to`, in a stable order. Throws when a page cannot be read.
 */
export async function readPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    all.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return all;
  }
}
