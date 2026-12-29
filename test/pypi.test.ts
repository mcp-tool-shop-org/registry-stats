import { describe, it, expect, vi, afterEach } from 'vitest';
import { stats } from '../src/index.js';
import { pypi } from '../src/providers/pypi.js';

const LIVE = process.env.LIVE_API === '1';
const liveIt = LIVE ? it : it.skip;

const originalFetch = globalThis.fetch;

function mockFetch(handler: (url: string) => Promise<{ status: number; body?: unknown }>) {
  globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const resp = await handler(url);
    return {
      ok: resp.status >= 200 && resp.status < 300,
      status: resp.status,
      statusText: `Status ${resp.status}`,
      headers: { get: () => null },
      json: async () => resp.body,
    } as unknown as Response;
  });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('pypi provider (mocked)', () => {
  it('uses one overall request for sparse 1/7/30-day UTC windows', async () => {
    const day = (age: number) => new Date(Date.now() - age * 86400000).toISOString().slice(0, 10);
    const data = [31, 30, 8, 7, 1, 0].map(age => ({ category: 'without_mirrors', date: day(age), downloads: age + 1 }));
    data.push({ category: 'with_mirrors', date: day(1), downloads: 9000 });
    mockFetch(async () => ({ status: 200, body: { data } }));
    const result = await pypi.getStats('requests');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(globalThis.fetch).mock.calls[0][0]).toContain('/overall?mirrors=false');
    expect(result).toMatchObject({ package: 'requests', registry: 'pypi',
      downloads: { total: 83, lastMonth: 50, lastWeek: 10, lastDay: 2 } });
    expect(result!.fetchedAt).toBeTruthy();
    console.log('PROOF PyPI requests 1, UTC day/week/month 2/10/50');
  });

  it('keeps a real zero total and ignores non-daily rows for windows', async () => {
    mockFetch(async () => ({ status: 200, body: { data: [{ category: 'without_mirrors', date: null, downloads: 0 }] } }));
    expect((await pypi.getStats('empty-pkg'))?.downloads.total).toBe(0);
  });

  it('keeps recent downloads when the overall request fails', async () => {
    mockFetch(async url => url.includes('/overall') ? { status: 400 } :
      { status: 200, body: { data: { last_day: 3, last_week: 9, last_month: 40 } } });
    const result = await pypi.getStats('requests');
    expect(result?.downloads).toEqual({ lastDay: 3, lastWeek: 9, lastMonth: 40 });
  }, 10000);

  it('getStats returns null when the series returns 404', async () => {
    mockFetch(async () => ({ status: 404 }));
    const result = await pypi.getStats('nonexistent-pkg');
    expect(result).toBeNull();
  });

  it('getRange returns filtered daily data within date range', async () => {
    mockFetch(async () => ({
      status: 200,
      body: {
        data: [
          { category: 'without_mirrors', date: '2025-01-01', downloads: 100 },
          { category: 'without_mirrors', date: '2025-01-02', downloads: 200 },
          { category: 'without_mirrors', date: '2025-01-03', downloads: 300 },
          { category: 'without_mirrors', date: '2025-01-10', downloads: 999 },
          { category: 'with_mirrors', date: '2025-01-01', downloads: 500 },
          { category: 'without_mirrors', date: null, downloads: 400 },
        ],
        package: 'requests',
        type: 'overall_downloads',
      },
    }));

    const data = await pypi.getRange!('requests', '2025-01-01', '2025-01-03');
    expect(data.length).toBe(3);
    expect(data[0]).toEqual({ date: '2025-01-01', downloads: 100 });
    expect(data[1]).toEqual({ date: '2025-01-02', downloads: 200 });
    expect(data[2]).toEqual({ date: '2025-01-03', downloads: 300 });
  });

  it('getRange rejects a range that is not a day or runs backwards', async () => {
    mockFetch(async () => ({
      status: 200,
      body: { data: [], package: 'requests', type: 'overall_downloads' },
    }));
    await expect(pypi.getRange!('requests', 'not-a-date', '2025-01-01')).rejects.toThrow(/Invalid date range/);
    await expect(pypi.getRange!('requests', '2025-02-31', '2025-03-01')).rejects.toThrow(/Invalid date range/);
    await expect(pypi.getRange!('requests', '2025-06-01', '2025-01-01')).rejects.toThrow(/Invalid date range/);
  }, 15000);

  it('getRange returns empty array when API returns 404', async () => {
    mockFetch(async () => ({ status: 404 }));
    const data = await pypi.getRange!('nonexistent', '2025-01-01', '2025-01-07');
    expect(data).toEqual([]);
  });

  it('URL-encodes package name in API path', async () => {
    mockFetch(async (url) => {
      expect(url).toContain(encodeURIComponent('../../etc/passwd'));
      return { status: 404 };
    });

    await pypi.getStats('../../etc/passwd');
  });
});

describe('pypi provider (live)', () => {
  liveIt('fetches stats for a known package', async () => {
    const result = await stats('pypi', 'requests');
    expect(result).not.toBeNull();
    expect(result!.registry).toBe('pypi');
    expect(result!.downloads.lastWeek).toBeGreaterThan(0);
    expect(result!.fetchedAt).toBeTruthy();
  }, 15000);

  liveIt('returns null for nonexistent package', async () => {
    const result = await stats('pypi', 'this-package-does-not-exist-xyz-123-abc');
    expect(result).toBeNull();
  }, 15000);
});
