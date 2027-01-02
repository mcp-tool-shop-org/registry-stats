import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { dailyToRange30 } from '../src/providers/npm.js';

interface FetchStatsModule {
  fetchAllRegistries: (
    registryLists: Record<string, string[]>,
    prevLeaderboard: Record<string, any>,
    trackError: (scope: string, message: string) => void,
    opts: Record<string, any>,
    maintainer?: string,
  ) => Promise<Record<string, any[]>>;
  buildLeaderboard: (allPackages: any[]) => any[];
  serializeStatsPayload: (payload: Record<string, any>) => string;
}

const statsMock = Object.assign(vi.fn(), {
  bulk: vi.fn(),
  range: vi.fn(),
  bulkRange: vi.fn(),
  mine: vi.fn(),
  discover: vi.fn(),
});

const MOCK_KEY = '__rstatsFetchStatsPipelineMock__';
let tmpDir = '';
let mod: FetchStatsModule;

beforeAll(async () => {
  (globalThis as Record<string, unknown>)[MOCK_KEY] = {
    stats: statsMock,
    calc: {},
    createCache: () => ({ get: () => undefined, set: () => {} }),
    inferPortfolio: vi.fn(),
    dailyToRange30,
  };

  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rstats-fetch-stats-test-'));
  const mockPath = path.join(tmpDir, 'mock-rstats.mjs');
  await fs.writeFile(
    mockPath,
    `const m = globalThis.${MOCK_KEY};\n` +
      `export const { stats, calc, createCache, inferPortfolio, dailyToRange30 } = m;\n`,
    'utf8',
  );

  const scriptPath = path.resolve(process.cwd(), 'site', 'scripts', 'fetch-stats.mjs');
  const rawSource = await fs.readFile(scriptPath, 'utf8');
  const rewritten = rawSource.replace(
    'from "@mcptoolshop/registry-stats"',
    `from ${JSON.stringify(pathToFileURL(mockPath).href)}`,
  );
  if (rewritten === rawSource) {
    throw new Error('Expected @mcptoolshop/registry-stats import in site/scripts/fetch-stats.mjs');
  }

  const copyPath = path.join(tmpDir, 'fetch-stats-under-test.mjs');
  await fs.writeFile(copyPath, rewritten, 'utf8');
  mod = (await import(pathToFileURL(copyPath).href)) as FetchStatsModule;
});

afterAll(async () => {
  delete (globalThis as Record<string, unknown>)[MOCK_KEY];
  if (tmpDir) {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

beforeEach(() => {
  vi.clearAllMocks();
});

function makeDaily(values: number[]) {
  return values.map((downloads, i) => ({
    date: `2026-01-${String(i + 1).padStart(2, '0')}`,
    downloads,
  }));
}

describe('fetch-stats pipeline optimizations', () => {
  it('shares both npm phases and keeps other registries on one phase', async () => {
    const timers = new Map<AbortSignal, number>();
    const clock = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const signal = new AbortController().signal;
      timers.set(signal, ms);
      return signal;
    });
    const combine = vi.spyOn(AbortSignal, 'any').mockImplementation(signals => signals[1]);
    try {
      statsMock.discover.mockResolvedValueOnce(['two']);
      statsMock.bulk.mockImplementation(async (_, names) =>
        Object.assign(names.map(() => null), { errors: [{ statusCode: 429 }] }));
      const track = vi.fn();
      await mod.fetchAllRegistries({ npm: ['one'], pypi: ['other'] }, {}, track, {}, 'owner');
      const budgets = Object.fromEntries(statsMock.bulk.mock.calls.map(([r, , opts]) => [r, timers.get(opts.signal)]));
      expect(budgets).toEqual({ npm: 720000, pypi: 360000 });
      expect(timers.get(statsMock.discover.mock.calls[0][1].signal)).toBe(360000);
      expect(track).toHaveBeenCalledWith('npm.bulk', 'Request failed (status 429)');
      console.log('PROOF phase budgets in ms', budgets, 'partial failure reported');
    } finally {
      combine.mockRestore();
      clock.mockRestore();
    }
  });

  it('runs discovery alongside PyPI and fetches the npm union once', async () => {
    let release!: (names: string[]) => void;
    statsMock.discover.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    statsMock.bulk.mockImplementation(async (_, names) => names.map(() => null));
    const track = vi.fn();
    const pending = mod.fetchAllRegistries({ npm: ['one'], pypi: ['other'] }, {}, track, {}, 'owner');
    expect(statsMock.bulk.mock.calls[0][0]).toBe('pypi');
    release(['two', 'one']);
    await pending;
    expect(statsMock.bulk).toHaveBeenCalledTimes(2);
    expect(statsMock.bulk.mock.calls[1].slice(0, 2)).toEqual(['npm', ['one', 'two']]);
    expect(statsMock.mine).not.toHaveBeenCalled();
    console.log('PROOF site PyPI started before discovery completed, npm bulk 1, mine 0');
    statsMock.discover.mockRejectedValueOnce(new Error('offline'));
    await mod.fetchAllRegistries({ npm: ['one'] }, {}, track, {}, 'owner');
    expect(track).toHaveBeenCalledWith('npm.discovery', 'offline');
    expect(statsMock.bulk.mock.calls[2][1]).toEqual(['one']);
  });

  it('fetches independent registries in parallel and preserves deterministic key order', async () => {
    const events: string[] = [];
    let releaseNpm!: () => void;
    let releasePypi!: () => void;

    statsMock.bulk.mockImplementation((registry: string) => {
      events.push(`start:${registry}`);
      if (registry === 'npm') {
        return new Promise((resolve) => {
          releaseNpm = () => {
            events.push('end:npm');
            resolve([
              {
                registry: 'npm',
                package: '@scope/pkg',
                downloads: { lastDay: 10, lastWeek: 70, lastMonth: 300 },
                extra: { daily: makeDaily(Array.from({ length: 30 }, () => 10)) },
                fetchedAt: '2026-01-30T00:00:00.000Z',
              },
            ]);
          };
        });
      }
      if (registry === 'pypi') {
        return new Promise((resolve) => {
          releasePypi = () => {
            events.push('end:pypi');
            resolve([
              {
                registry: 'pypi',
                package: 'demo-py',
                downloads: { lastDay: 5, lastWeek: 35, lastMonth: 150 },
                extra: null,
                fetchedAt: '2026-01-30T00:00:00.000Z',
              },
            ]);
          };
        });
      }
      return Promise.resolve([]);
    });

    const trackError = vi.fn();
    const pending = mod.fetchAllRegistries(
      { npm: ['@scope/pkg'], pypi: ['demo-py'] },
      {},
      trackError,
      {},
    );

    // Both registry branches must start before either resolves.
    await Promise.resolve();
    expect(events).toEqual(['start:npm', 'start:pypi']);

    // Resolve pypi first — key order in perRegistry must still match manifest order.
    releasePypi();
    await Promise.resolve();
    releaseNpm();

    const perRegistry = await pending;
    expect(Object.keys(perRegistry)).toEqual(['npm', 'pypi']);
    expect(statsMock.range).not.toHaveBeenCalled();
    expect(trackError).not.toHaveBeenCalled();
  });

  it('reuses extra.daily for scoped npm packages and only calls stats.range for fresh unscoped misses', async () => {
    const scopedDaily = Array.from({ length: 20 }, (_, i) => (i >= 13 ? 20 : i >= 6 ? 10 : 5));
    const unscopedDaily = Array.from({ length: 30 }, (_, i) => ({
      date: `2026-01-${String(i + 1).padStart(2, '0')}`,
      downloads: i >= 23 ? 15 : 5,
    }));

    statsMock.bulk.mockResolvedValue([
      {
        registry: 'npm',
        package: '@scope/scoped',
        downloads: { lastDay: 20, lastWeek: 140, lastMonth: 245 },
        extra: { daily: makeDaily(scopedDaily) },
        fetchedAt: '2026-01-20T00:00:00.000Z',
      },
      {
        registry: 'npm',
        package: 'unscoped-pkg',
        downloads: { lastDay: 15, lastWeek: 105, lastMonth: 220 },
        extra: null,
        fetchedAt: '2026-01-30T00:00:00.000Z',
      },
      null, // stale fallback row — must NOT call stats.range
      null, // errored row — must NOT call stats.range
    ]);

    statsMock.range.mockResolvedValue(unscopedDaily);

    const prevLeaderboard = {
      'npm:stale-pkg': {
        registry: 'npm',
        name: 'stale-pkg',
        week: 50,
        month: 200,
        day: 7,
        total: 0,
        range30: Array(30).fill(7),
        trendPct: 0,
      },
    };

    const trackError = vi.fn();
    const perRegistry = await mod.fetchAllRegistries(
      { npm: ['@scope/scoped', 'unscoped-pkg', 'stale-pkg', 'missing-pkg'] },
      prevLeaderboard,
      trackError,
      {},
    );

    expect(statsMock.range).toHaveBeenCalledTimes(1);
    expect(statsMock.range).toHaveBeenCalledWith(
      'npm',
      'unscoped-pkg',
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const [scoped, unscoped, stale, missing] = perRegistry.npm;
    expect(scoped.range30).toHaveLength(30);
    expect(scoped.range30.slice(0, 10)).toEqual(Array(10).fill(0));
    expect(scoped.last7).toBe(140);
    expect(scoped.prev7).toBe(70);
    expect(scoped.delta7).toBe(70);
    expect(scoped.isNew).toBe(false);
    expect(scoped.trendPct).toBe(100);

    expect(unscoped.range30).toHaveLength(30);
    expect(unscoped.last7).toBe(105);
    expect(unscoped.prev7).toBe(35);
    expect(unscoped.delta7).toBe(70);
    expect(unscoped.isNew).toBe(false);
    expect(unscoped.trendPct).toBe(200);

    expect(stale.stale).toBe(true);
    expect(stale.range30).toEqual(Array(30).fill(7));

    expect(missing.error).toBe(true);
    expect(missing.range30).toBeNull();
  });

  it('drops unused extra from serialized leaderboard rows and minifies stats.json', () => {
    const leaderboard = mod.buildLeaderboard([
      {
        registry: 'npm',
        name: '@scope/pkg',
        week: 100,
        month: 400,
        day: 15,
        total: 0,
        trendPct: 10,
        last7: 100,
        prev7: 90,
        delta7: 10,
        range30: Array(30).fill(3),
        extra: { daily: makeDaily([1, 2, 3]) },
      },
    ]);

    expect(leaderboard).toHaveLength(1);
    expect('extra' in leaderboard[0]).toBe(false);

    const payload = {
      fetchedAt: '2026-01-30T00:00:00.000Z',
      totals: { packages: 1, week: 100, month: 400, activeRegistries: 1 },
      leaderboard,
      sparkline30: Array(30).fill(3),
      inference: { recommendations: [] },
    };

    const jsonStr = mod.serializeStatsPayload(payload);
    expect(jsonStr).toBe(JSON.stringify(payload));
    expect(jsonStr).not.toContain('\n');
    expect(jsonStr).not.toContain('  "');
  });

  it('batches multiple unscoped npm range misses via stats.bulkRange and falls back on error', async () => {
    const dailyA = makeDaily(Array.from({ length: 30 }, (_, i) => (i >= 23 ? 20 : 10)));
    const dailyB = makeDaily(Array.from({ length: 30 }, (_, i) => (i >= 23 ? 30 : 10)));

    statsMock.bulk.mockResolvedValueOnce([
      { registry: 'npm', package: 'pkg-a', downloads: { lastDay: 20, lastWeek: 140, lastMonth: 370 }, extra: null, fetchedAt: '2026-01-30T00:00:00.000Z' },
      { registry: 'npm', package: 'pkg-b', downloads: { lastDay: 30, lastWeek: 210, lastMonth: 440 }, extra: null, fetchedAt: '2026-01-30T00:00:00.000Z' },
    ]);
    statsMock.bulkRange.mockResolvedValueOnce(new Map([
      ['pkg-a', dailyA],
      ['pkg-b', dailyB],
    ]));

    const trackError = vi.fn();
    const res = await mod.fetchAllRegistries({ npm: ['pkg-a', 'pkg-b'] }, {}, trackError, {});
    expect(statsMock.bulkRange).toHaveBeenCalledTimes(1);
    expect(statsMock.bulkRange).toHaveBeenCalledWith(
      'npm',
      ['pkg-a', 'pkg-b'],
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(statsMock.range).not.toHaveBeenCalled();
    expect(res.npm[0].last7).toBe(140);
    expect(res.npm[1].last7).toBe(210);
    expect(trackError).not.toHaveBeenCalled();

    // Fallback to per-package stats.range when bulkRange throws
    statsMock.bulk.mockResolvedValueOnce([
      { registry: 'npm', package: 'pkg-c', downloads: { lastDay: 5, lastWeek: 35, lastMonth: 100 }, extra: null, fetchedAt: '2026-01-30T00:00:00.000Z' },
      { registry: 'npm', package: 'pkg-d', downloads: { lastDay: 6, lastWeek: 42, lastMonth: 120 }, extra: null, fetchedAt: '2026-01-30T00:00:00.000Z' },
    ]);
    statsMock.bulkRange.mockRejectedValueOnce(new Error('503 temporary'));
    statsMock.range.mockResolvedValue(dailyA);

    const fallback = await mod.fetchAllRegistries({ npm: ['pkg-c', 'pkg-d'] }, {}, trackError, {});
    expect(statsMock.range).toHaveBeenCalledTimes(2);
    expect(fallback.npm[0].range30).toHaveLength(30);
    expect(fallback.npm[1].range30).toHaveLength(30);
  });

  it('omits unused inference.packages from stats.json builder and caps healthScores to 12', async () => {
    const src = await fs.readFile(path.resolve(process.cwd(), 'site', 'scripts', 'fetch-stats.mjs'), 'utf8');
    expect(src).toContain('healthScores: inference.healthScores.slice(0, 12)');
    expect(src).not.toContain('packages: inference.packages.filter');
  });
});
