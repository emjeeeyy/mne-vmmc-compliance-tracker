import { PAGE_SIZE, readPages } from './read-pages';

const rows = (count: number) => Array.from({ length: count }, (_, i) => i);
const source = (total: number) => jest.fn((from: number, to: number) => Promise.resolve({ data: rows(total).slice(from, to + 1), error: null }));

describe('readPages', () => {
  it('asks once when everything fits in one answer', async () => {
    const page = source(3);

    await expect(readPages(page)).resolves.toEqual([0, 1, 2]);

    expect(page.mock.calls).toEqual([[0, PAGE_SIZE - 1]]);
  });

  it('goes on past the limit until a short page', async () => {
    const page = source(2 * PAGE_SIZE + 5);

    await expect(readPages(page)).resolves.toEqual(rows(2 * PAGE_SIZE + 5));

    expect(page).toHaveBeenCalledTimes(3);
  });

  it('asks once more after a page that is exactly full', async () => {
    const page = source(PAGE_SIZE);

    await expect(readPages(page)).resolves.toHaveLength(PAGE_SIZE);

    expect(page).toHaveBeenCalledTimes(2);
  });

  it('throws rather than answer with part of the list', async () => {
    const page = jest.fn((from: number) =>
      Promise.resolve(from === 0 ? { data: rows(PAGE_SIZE), error: null } : { data: null, error: { message: 'db down' } }),
    );

    await expect(readPages(page)).rejects.toEqual({ message: 'db down' });
  });
});
