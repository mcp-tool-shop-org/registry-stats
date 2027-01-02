import { describe, it, expect, vi, afterEach } from 'vitest';
import { stats, createCache } from '../src/index.js';
import { vscode, vscodeBulkQuery } from '../src/providers/vscode.js';

const LIVE = process.env.LIVE_API === '1';
const liveIt = LIVE ? it : it.skip;

const originalFetch = globalThis.fetch;

function mockFetch(handler: (url: string, init?: RequestInit) => Promise<{ status: number; body?: unknown }>) {
  globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const resp = await handler(url, init);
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

describe('vscode provider (mocked)', () => {
  it('getStats returns structured result for valid extension', async () => {
    let posted: { filters?: { criteria?: { filterType?: number; value?: string }[] }[]; flags?: number } | undefined;
    mockFetch(async (_url, init) => {
      posted = JSON.parse(String(init?.body));
      return {
        status: 200,
        body: {
          results: [{
            extensions: [{
              extensionName: 'prettier-vscode',
              publisher: { publisherName: 'esbenp' },
              displayName: 'Prettier',
              statistics: [
                { statisticName: 'install', value: 30000000 },
                { statisticName: 'averagerating', value: 4.5 },
                { statisticName: 'ratingcount', value: 1000 },
              ],
            }],
          }],
        },
      };
    });

    const result = await vscode.getStats('esbenp.prettier-vscode');
    expect(posted?.filters?.[0]?.criteria?.[0]?.filterType).toBe(7);
    expect(posted?.filters?.[0]?.criteria?.[0]?.value).toBe('esbenp.prettier-vscode');
    expect((posted?.flags ?? 0) & 0x100).toBe(0x100);
    expect(result).not.toBeNull();
    expect(result!.registry).toBe('vscode');
    expect(result!.package).toBe('esbenp.prettier-vscode');
    expect(result!.downloads.total).toBe(30000000);
    expect(result!.extra?.rating).toBe(4.5);
  });

  it('getStats returns null for nonexistent extension', async () => {
    mockFetch(async () => ({
      status: 200,
      body: { results: [{ extensions: [] }] },
    }));

    const result = await vscode.getStats('nonexistent.extension');
    expect(result).toBeNull();
  });

  it('getStats returns null when the first hit is a different extension', async () => {
    let posted: { filters?: { criteria?: { value?: string }[] }[]; flags?: number } | undefined;
    mockFetch(async (_url, init) => {
      posted = JSON.parse(String(init?.body));
      return {
        status: 200,
        body: {
          results: [{
            extensions: [{
              extensionName: 'other',
              publisher: { publisherName: 'someone' },
              displayName: 'Other',
              statistics: [{ statisticName: 'install', value: 9 }],
            }],
          }],
        },
      };
    });

    const result = await vscode.getStats('esbenp.prettier-vscode');
    expect(posted?.filters?.[0]?.criteria?.[0]?.value).toBe('esbenp.prettier-vscode');
    expect((posted?.flags ?? 0) & 0x100).toBe(0x100);
    expect(result).toBeNull();
  });

  it('getStats keeps a case-insensitive id match', async () => {
    mockFetch(async () => ({
      status: 200,
      body: {
        results: [{
          extensions: [{
            extensionName: 'prettier-vscode',
            publisher: { publisherName: 'esbenp' },
            displayName: 'Prettier',
            statistics: [{ statisticName: 'install', value: 12 }],
          }],
        }],
      },
    }));

    const result = await vscode.getStats('Esbenp.Prettier-VSCode');
    expect(result).not.toBeNull();
    expect(result!.package).toBe('esbenp.prettier-vscode');
    expect(result!.downloads.total).toBe(12);
  });

  // engine-B02: a malformed extension shape with no `publisher` must not
  // throw a raw TypeError (reading publisherName of undefined) — return null.
  it('getStats returns null for an extension missing the publisher field', async () => {
    mockFetch(async () => ({
      status: 200,
      body: {
        results: [{
          extensions: [{
            extensionName: 'broken-ext',
            // publisher intentionally omitted
            displayName: 'Broken',
            statistics: [{ statisticName: 'install', value: 5 }],
          }],
        }],
      },
    }));

    const result = await vscode.getStats('someone.broken-ext');
    expect(result).toBeNull();
  });

  it('returns null when the marketplace rejects the query with 400', async () => {
    mockFetch(async () => ({ status: 400, body: { message: 'bad query' } }));
    await expect(vscode.getStats('not a query')).resolves.toBeNull();
  });

  it('vscodeBulkQuery batches up to 50 extensions in one POST and maps case-insensitively', async () => {
    const calls: any[] = [];
    mockFetch(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push(body);
      return {
        status: 200,
        body: {
          results: [{
            extensions: [
              {
                extensionName: 'ext-b',
                publisher: { publisherName: 'pub' },
                displayName: 'Ext B',
                statistics: [{ statisticName: 'install', value: 200 }],
              },
              {
                extensionName: 'ext-a',
                publisher: { publisherName: 'pub' },
                displayName: 'Ext A',
                statistics: [{ statisticName: 'install', value: 100 }],
              },
              {
                extensionName: 'broken-no-pub',
                displayName: 'Broken',
                statistics: [{ statisticName: 'install', value: 999 }],
              },
            ],
          }],
        },
      };
    });

    const empty = await vscodeBulkQuery([]);
    expect(empty.size).toBe(0);
    expect(calls).toHaveLength(0);

    const map = await vscodeBulkQuery(['Pub.Ext-A', 'pub.ext-b', 'pub.missing']);
    expect(calls).toHaveLength(1);
    expect(calls[0].filters[0].criteria).toEqual([
      { filterType: 7, value: 'Pub.Ext-A' },
      { filterType: 7, value: 'pub.ext-b' },
      { filterType: 7, value: 'pub.missing' },
    ]);
    expect(calls[0].filters[0].pageSize).toBe(3);
    expect(map.get('pub.ext-a')?.downloads.total).toBe(100);
    expect(map.get('pub.ext-b')?.downloads.total).toBe(200);
    expect(map.has('pub.missing')).toBe(false);
  });

  it('vscodeBulkQuery chunks 51 extensions into two POSTs and skips 400 batches', async () => {
    const sizes: number[] = [];
    mockFetch(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const criteria = body.filters[0].criteria as { value: string }[];
      sizes.push(criteria.length);
      if (sizes.length === 2) {
        return { status: 400, body: { message: 'bad batch' } };
      }
      return {
        status: 200,
        body: {
          results: [{
            extensions: criteria.map((c) => {
              const [publisherName, extensionName] = c.value.split('.');
              return {
                extensionName,
                publisher: { publisherName },
                displayName: extensionName,
                statistics: [{ statisticName: 'install', value: 1 }],
              };
            }),
          }],
        },
      };
    });

    const names = Array.from({ length: 51 }, (_, i) => `pub.ext-${i}`);
    const map = await vscodeBulkQuery(names);
    expect(sizes).toEqual([50, 1]);
    expect(map.size).toBe(50);
  });

  it('stats.bulk("vscode", ...) uses one batched POST, preserves order, and respects cache', async () => {
    let fetchCount = 0;
    mockFetch(async (_url, init) => {
      fetchCount++;
      const body = JSON.parse(String(init?.body));
      const criteria = body.filters[0].criteria as { value: string }[];
      return {
        status: 200,
        body: {
          results: [{
            extensions: criteria
              .filter((c) => c.value !== 'pub.missing')
              .map((c) => {
                const [publisherName, extensionName] = c.value.split('.');
                return {
                  extensionName,
                  publisher: { publisherName },
                  displayName: extensionName,
                  statistics: [{ statisticName: 'install', value: extensionName === 'first' ? 10 : 20 }],
                };
              }),
          }],
        },
      };
    });

    const cache = createCache();
    const first = await stats.bulk('vscode', ['pub.first', 'pub.missing', 'pub.second'], { cache });
    expect(fetchCount).toBe(1);
    expect(first.map((r) => r?.downloads.total ?? null)).toEqual([10, null, 20]);

    // Second call hits cache for found entries and only queries the uncached miss
    const second = await stats.bulk('vscode', ['pub.second', 'pub.first'], { cache });
    expect(fetchCount).toBe(1);
    expect(second.map((r) => r?.downloads.total ?? null)).toEqual([20, 10]);

    // Partial cache hit + non-retryable error records error on .errors and preserves cached entries
    mockFetch(async () => ({ status: 403, body: { message: 'forbidden' } }));
    const partial = await stats.bulk('vscode', ['pub.first', 'pub.uncached'], { cache });
    expect(partial[0]?.downloads.total).toBe(10);
    expect(partial[1]).toBeNull();
    expect(partial.errors?.length).toBe(1);

    // Uncached-only error rejects
    await expect(stats.bulk('vscode', ['pub.uncached1', 'pub.uncached2'])).rejects.toThrow(/Status 403/);
  });
});

describe('vscode provider (live)', () => {
  liveIt('fetches stats for a known extension', async () => {
    const result = await stats('vscode', 'esbenp.prettier-vscode');
    expect(result).not.toBeNull();
    expect(result!.registry).toBe('vscode');
    expect(result!.downloads.total).toBeGreaterThan(0);
    expect(result!.extra?.rating).toBeDefined();
    expect(result!.fetchedAt).toBeTruthy();
  }, 15000);

  liveIt('returns null for nonexistent extension', async () => {
    const result = await stats('vscode', 'nonexistent.extension-xyz-123');
    expect(result).toBeNull();
  }, 15000);
});
