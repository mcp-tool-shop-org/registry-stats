import { afterEach, expect, it, vi } from 'vitest';
import { createCache, registerProvider, stats } from '../src/index.js';

afterEach(() => { vi.unstubAllGlobals(); });

it('coalesces concurrent HTTP misses separately per cache, operation and date window', async () => {
  const opts = { cache: createCache() };
  const fetcher = vi.fn(async () => Response.json({ downloads: [{ day: '2026-01-01', downloads: 8 }] }));
  vi.stubGlobal('fetch', fetcher);
  const batch = Array.from({ length: 12 }, () => stats('npm', 'sample', opts));
  const ranges = Array.from({ length: 12 }, () => stats.range('npm', 'sample', '2026-01-01', '2026-01-02', opts));
  const rows = await Promise.all([...batch, ...ranges]);
  expect(rows[0]).toMatchObject({ downloads: { lastDay: 8 } });
  expect(rows[12]).toHaveLength(1);
  expect(fetcher).toHaveBeenCalledTimes(2);
  console.log('PROOF 24 concurrent misses, upstream HTTP calls', fetcher.mock.calls.length);
  await stats.range('npm', 'sample', '2026-01-01', '2026-01-03', opts);
  await stats('npm', 'sample', { cache: createCache() });
  expect(fetcher).toHaveBeenCalledTimes(4);
}, 12000);

it('isolates subscriber cancellation and clears rejected flights', async () => {
  const cache = createCache();
  const getStats = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(null);
  registerProvider({ name: 'waiting', getStats });
  const controller = new AbortController();
  const one = stats('waiting', 'item', { cache, signal: controller.signal });
  const two = stats('waiting', 'item', { cache });
  controller.abort();
  await expect(one).rejects.toThrow(/aborted/);
  expect(await two).toBeNull();
  expect(getStats).toHaveBeenCalledTimes(1);
  await expect(stats('waiting', 'item', { cache })).rejects.toThrow('offline');
  expect(await stats('waiting', 'item', { cache })).toBeNull();
  expect(getStats).toHaveBeenCalledTimes(3);
  const last = new AbortController();
  getStats.mockImplementationOnce((_, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => reject(new Error('cancelled')));
  }));
  const pending = stats('waiting', 'item', { cache, signal: last.signal });
  last.abort();
  await expect(pending).rejects.toThrow(/aborted/);
  expect(getStats.mock.calls[3][1].signal.aborted).toBe(true);
});

it('overlaps npm periods with scoped requests while retaining input order', async () => {
  let active = 0, peak = 0;
  vi.stubGlobal('fetch', vi.fn(async input => {
    peak = Math.max(++active, peak);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return Response.json(String(input).includes('/point/')
      ? { package: 'plain', downloads: 5 }
      : { downloads: [{ day: '2026-01-01', downloads: 8 }] });
  }));
  const rows = await stats.bulk('npm', ['plain', '@scope/pkg'], { concurrency: 4 });
  expect(rows.map(row => row?.downloads.lastDay)).toEqual([5, 8]);
  expect(peak).toBeGreaterThanOrEqual(3);
  console.log('PROOF npm period request peak', peak);
});
