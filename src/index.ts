import { createHash } from 'node:crypto';
import type { RegistryName, PackageStats, DailyDownloads, StatsOptions, StatsCache, RegistryProvider, ComparisonResult } from './types.js';
import { RegistryError } from './types.js';
import { npm, npmBulkPoint, npmBulkRange } from './providers/npm.js';
import { pypi } from './providers/pypi.js';
import { nuget } from './providers/nuget.js';
import { vscode, vscodeBulkQuery } from './providers/vscode.js';
import { docker } from './providers/docker.js';
import { github } from './providers/github.js';
import { fetchDirect, bindRequestSignal, currentRequestSignal } from './fetch.js';

export { calc } from './calc.js';
export type { RegistryName, PackageStats, DailyDownloads, StatsOptions, StatsCache, RegistryProvider, RateLimitConfig, Config, PackageConfig, ComparisonResult, ChartData } from './types.js';
export { RegistryError } from './types.js';
export { loadConfig, defaultConfig, starterConfig } from './config.js';
export { createHandler, serve } from './server.js';
export type { ServerOptions } from './server.js';
export { forecast, detectAnomalies, segmentTrends, detectSeasonality, computeMomentum, generateRecommendations, computeYearlyProgress, computeHealthScore, generateActionableAdvice, inferPortfolio } from './inference.js';
export { dailyToRange30, npmBulkRange } from './providers/npm.js';
export { vscodeBulkQuery } from './providers/vscode.js';
export type { ForecastPoint, Anomaly, TrendSegment, Recommendation, PackageInference, PortfolioInference, MonthlyAggregate, YearlyProgress, PackageHealthScore, ActionableAdvice } from './inference.js';

// --- Package name validation ---

/** Pattern for valid package names: alphanumeric, hyphens, dots, underscores, slashes, @ for scoped */
const VALID_PKG_NAME = /^[@a-zA-Z0-9][\w./@-]*$/;

/**
 * Validate and sanitize a package name before use in URLs.
 * Rejects names with path traversal, whitespace, or control characters.
 */
/** owner/repo with two non-empty segments. '.' and '..' are not a slug. */
function isGithubRepoSlug(pkg: string): boolean {
  const segments = pkg.split('/');
  return segments.length === 2 && segments.every((s) => s.length > 0 && s !== '.' && s !== '..');
}

/**
 * Separate cache lanes for public vs authenticated GitHub/Docker lookups.
 * The raw token is never part of the key.
 */
function cacheAuthLane(registry: string, options?: StatsOptions): string {
  const token = registry === 'github'
    ? options?.githubToken
    : registry === 'docker'
      ? options?.dockerToken
      : undefined;
  if (!token) return 'pub';
  return createHash('sha256').update(token).digest('hex').slice(0, 16);
}

function validatePackageName(pkg: string, registry: string): void {
  if (!pkg || typeof pkg !== 'string') {
    throw new RegistryError(registry, 400, `Invalid package name: must be a non-empty string`);
  }
  if (pkg.includes('..') || pkg.includes('\\')) {
    throw new RegistryError(registry, 400, `Invalid package name "${pkg}": path traversal not allowed`);
  }
  if (!VALID_PKG_NAME.test(pkg)) {
    throw new RegistryError(registry, 400, `Invalid package name "${pkg}": contains illegal characters`);
  }
}

// --- Built-in TTL cache ---

/** Create an in-memory TTL cache for stats and range results. */
function createCache(): StatsCache {
  const store = new Map<string, { value: PackageStats | DailyDownloads[]; expiresAt: number }>();
  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() > entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key, value, ttlMs) {
      const now = Date.now();
      for (const [storedKey, entry] of store) {
        if (now > entry.expiresAt) store.delete(storedKey);
      }
      store.set(key, { value, expiresAt: now + ttlMs });
      // Drop the oldest insertions if a long process keeps writing new keys.
      const maxEntries = 1000;
      while (store.size > maxEntries) {
        const oldest = store.keys().next().value;
        if (oldest === undefined) break;
        store.delete(oldest);
      }
    },
  };
}

export { createCache };

// --- Concurrency limiter ---

/** Simple promise-based concurrency limiter. Limits parallel async tasks to `concurrency`. */
function pLimit(concurrency: number) {
  const limit = Number.isFinite(concurrency) && concurrency >= 1 ? Math.floor(concurrency) : 1;
  let active = 0;
  const queue: (() => void)[] = [];

  function next() {
    if (queue.length > 0 && active < limit) {
      active++;
      queue.shift()!();
    }
  }

  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        fn().then(resolve, reject).finally(() => {
          active--;
          next();
        });
      });
      next();
    });
}

// Backed by a Map so provider names like 'constructor', 'prototype', or
// '__proto__' can never interact with the prototype chain and yield an
// unstructured TypeError on lookup.
const providers = new Map<string, RegistryProvider>([
  ['npm', npm],
  ['pypi', pypi],
  ['nuget', nuget],
  ['vscode', vscode],
  ['docker', docker],
  ['github', github],
]);

/** Built-in registry names — overwriting one warns (it's almost always a mistake). */
const BUILTIN_REGISTRIES = new Set(providers.keys());

/** Register a custom registry provider. The provider's name becomes the registry key for stats(). */
function registerProvider(provider: RegistryProvider): void {
  if (!provider || typeof provider.name !== 'string' || provider.name.trim() === '') {
    throw new Error('registerProvider: provider.name must be a non-empty string');
  }
  if (typeof provider.getStats !== 'function') {
    throw new Error(`registerProvider: provider "${provider.name}" must have a getStats function`);
  }
  if (BUILTIN_REGISTRIES.has(provider.name)) {
    console.warn(`registerProvider: overwriting built-in registry "${provider.name}"`);
  }
  providers.set(provider.name, provider);
}

/**
 * A single registry that failed during an all-registries / compare fan-out.
 * Surfaced on the additive `.errors` channel so a transient outage is
 * distinguishable from "package absent" without changing the primary shape.
 */
export interface RegistryFailure {
  registry: string;
  /** HTTP-ish status from RegistryError when available (0 if unknown). */
  statusCode?: number;
  message: string;
}

/** Result of stats.all(): a plain array of successes plus an additive errors channel. */
export interface AllStatsResult extends Array<PackageStats> {
  /** Registries that errored (vs. legitimately returning null/not-found). */
  errors?: RegistryFailure[];
}

/** Result of stats.bulk(): one slot per name, plus names that threw. */
export interface BulkStatsResult extends Array<PackageStats | null> {
  /** Thrown names only. A legitimate null (package absent) is not listed. */
  errors?: RegistryFailure[];
}

/** Result of stats.mine(): package rows plus the bulk failure channel. */
export interface MineStatsResult extends Array<PackageStats> {
  errors?: RegistryFailure[];
}

/** Result of stats.compare(): ComparisonResult plus an additive errors channel. */
export interface ComparisonWithErrors extends ComparisonResult {
  /** Registries that errored (vs. legitimately returning null/not-found). */
  errors?: RegistryFailure[];
}

/** Convert an arbitrary rejection reason into a structured RegistryFailure. */
function toRegistryFailure(registry: string, reason: unknown): RegistryFailure {
  if (reason instanceof RegistryError) {
    return { registry: reason.registry ? String(reason.registry) : registry, statusCode: reason.statusCode, message: reason.message };
  }
  if (reason instanceof Error) {
    return { registry, message: reason.message };
  }
  return { registry, message: String(reason) };
}

const DEFAULT_TTL = 300_000; // 5 minutes

/** Run fn with options.signal bound to every request, retry sleep and slot wait inside it. */
function withSignal<T>(options: StatsOptions | undefined, fn: () => Promise<T>): Promise<T> {
  return options?.signal ? bindRequestSignal(options.signal, fn) : fn();
}

interface Flight {
  controller: AbortController;
  waiters: number;
  result: Promise<unknown>;
}

const flights = new WeakMap<StatsCache, Map<string, Flight>>();

// A caller may time out independently. Stop upstream work when the last caller leaves.
async function sharedLookup<T extends PackageStats | DailyDownloads[] | null>(
  cache: StatsCache, key: string, registry: string, options: StatsOptions | undefined,
  load: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const signal = options?.signal ?? currentRequestSignal();
  const aborted = () => new RegistryError(registry, 0, 'Request aborted');
  if (signal?.aborted) throw aborted();
  const pending = flights.get(cache) ?? new Map<string, Flight>();
  flights.set(cache, pending);
  let flight = pending.get(key);
  if (!flight) {
    const controller = new AbortController();
    const result = bindRequestSignal(controller.signal, async () => {
      const value = await load(controller.signal);
      if (value && !controller.signal.aborted) cache.set(key, value, options?.cacheTtlMs ?? DEFAULT_TTL);
      return value;
    }).finally(() => {
      if (pending.get(key)?.controller === controller) pending.delete(key);
    });
    flight = { controller, result, waiters: 0 };
    pending.set(key, flight);
  }
  flight.waiters++;
  let cancel: () => void;
  try {
    const result = flight.result as Promise<T>;
    if (!signal) return await result;
    const stopped = new Promise<never>((_, reject) => {
      cancel = () => reject(aborted());
      signal.addEventListener('abort', cancel, { once: true });
    });
    return await Promise.race([result, stopped]);
  } finally {
    if (signal) signal.removeEventListener('abort', cancel!);
    if (--flight.waiters === 0 && pending.get(key) === flight) {
      pending.delete(key);
      flight.controller.abort();
    }
  }
}

/**
 * Fetch download stats for a single package from one registry.
 * Returns null if the package is not found (404).
 * Supports caching via options.cache.
 */
async function stats(
  registry: string,
  pkg: string,
  options?: StatsOptions,
): Promise<PackageStats | null> {
  validatePackageName(pkg, registry);
  const provider = providers.get(registry);
  if (!provider) {
    throw new RegistryError(registry, 400, `Unknown registry "${registry}". Use registerProvider() to add custom registries.`);
  }

  const cache = options?.cache;
  if (cache) {
    const key = `stats:${registry}:${cacheAuthLane(registry, options)}:${pkg}`;
    const cached = cache.get(key) as PackageStats | undefined;
    if (cached) return cached;
    return sharedLookup(cache, key, registry, options, signal => provider.getStats(pkg, { ...options, signal }));
  }

  return withSignal(options, () => provider.getStats(pkg, options));
}

/**
 * Fetch stats from all registered providers. Successful results are returned as
 * a plain array; registries that *errored* (vs. legitimately 404'd to null) are
 * surfaced on an additive `.errors` channel so a transient outage is not
 * mistaken for "package absent". The return type is array-compatible — existing
 * callers that treat it as PackageStats[] are unaffected.
 *
 * Fan-out goes through stats(), so options.cache uses the same
 * `stats:${registry}:<auth-lane>:${pkg}` key as a single-registry lookup.
 * The lane is `pub` or a hash of the GitHub/Docker token, never the token.
 * Only a successful PackageStats is stored. Null (a legit 404) is not cached,
 * and a thrown failure is not cached either — it stays on `.errors`.
 *
 * GitHub is omitted from the default fan-out unless the name is owner/repo.
 * An explicit registries list that names github stays strict.
 */
stats.all = async function all(
  pkg: string,
  options?: StatsOptions,
): Promise<AllStatsResult> {
  // options.registries limits the fan-out. Omitted means every registered
  // provider except github on a name that is not owner/repo. An empty list
  // queries nothing.
  const selected = options?.registries;
  const providerList = selected
    ? selected.map((name) => {
        const provider = providers.get(name);
        if (!provider) {
          throw new RegistryError(name, 400, `Unknown registry "${name}". Use registerProvider() to add custom registries.`);
        }
        return provider;
      })
    : [...providers.values()].filter((p) => p.name !== 'github' || isGithubRepoSlug(pkg));

  for (const p of providerList) {
    validatePackageName(pkg, p.name);
  }
  const settled = await Promise.allSettled(
    providerList.map((p) => stats(p.name, pkg, options)),
  );

  const out: AllStatsResult = [];
  const errors: RegistryFailure[] = [];
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      if (r.value !== null) out.push(r.value);
    } else {
      errors.push(toRegistryFailure(providerList[i].name, r.reason));
    }
  });

  out.errors = errors;
  return out;
};

/**
 * One settled lookup per name. A throw becomes null plus an errors entry.
 * A fulfilled null is a real miss and is not an error.
 */
function collectSettled(
  registry: string,
  settled: PromiseSettledResult<PackageStats | null>[],
  errors: RegistryFailure[],
): { values: (PackageStats | null)[]; firstReject: unknown; fulfilled: number } {
  const values: (PackageStats | null)[] = [];
  let firstReject: unknown;
  let fulfilled = 0;
  for (const result of settled) {
    if (result.status === 'fulfilled') {
      values.push(result.value);
      fulfilled++;
    } else {
      values.push(null);
      if (firstReject === undefined) firstReject = result.reason;
      errors.push(toRegistryFailure(registry, result.reason));
    }
  }
  return { values, firstReject, fulfilled };
}

/** Fetch stats for multiple packages from one registry with concurrency control. */
stats.bulk = async function bulk(
  registry: string,
  packages: string[],
  options?: StatsOptions,
): Promise<BulkStatsResult> {
  const provider = providers.get(registry);
  if (!provider) {
    throw new RegistryError(registry, 400, `Unknown registry "${registry}".`);
  }

  // Enforce the package-name contract on every name up front, so the bulk
  // smart-path (which bypasses stats()) cannot smuggle traversal into a URL.
  for (const pkg of packages) {
    validatePackageName(pkg, registry);
  }

  // Smart path for npm: use bulk API for unscoped, throttled for scoped
  if (registry === 'npm' && provider === npm && packages.length > 1) {
    return npmBulkStats(packages, options);
  }

  // Smart path for VS Code Marketplace: batch up to 50 extensions per POST
  if (registry === 'vscode' && provider === vscode && packages.length > 1) {
    return vscodeBulkStats(packages, options);
  }

  const concurrency = options?.concurrency ?? 5;
  const limit = pLimit(concurrency);
  const settled = await Promise.allSettled(
    packages.map((pkg) => limit(() => stats(registry, pkg, options))),
  );
  const errors: RegistryFailure[] = [];
  const { values, firstReject, fulfilled } = collectSettled(registry, settled, errors);
  // Every name threw: nothing to keep. A fulfilled null is a real miss.
  if (packages.length > 0 && fulfilled === 0) {
    throw firstReject ?? new RegistryError(registry, 0, 'bulk fetch failed');
  }
  const out: BulkStatsResult = values;
  if (errors.length > 0) out.errors = errors;
  return out;
};

/**
 * Smart npm bulk: uses the bulk point API for unscoped packages (single HTTP call),
 * falls back to throttled sequential for scoped packages.
 */
async function npmBulkStats(
  packages: string[],
  options?: StatsOptions,
): Promise<BulkStatsResult> {
  const scoped: string[] = [];
  const unscoped: string[] = [];

  for (const pkg of packages) {
    if (pkg.startsWith('@')) {
      scoped.push(pkg);
    } else {
      unscoped.push(pkg);
    }
  }

  // Each period settles on its own. A later failure keeps the maps that
  // already arrived and records the period on errors. Sums stay on these
  // point-API maps; they are not recomputed from the range endpoint.
  const errors: RegistryFailure[] = [];
  let firstReject: unknown;
  const loadPeriod = async (period: 'last-month' | 'last-week' | 'last-day') => {
    if (unscoped.length === 0) return new Map<string, number>();
    try {
      return await withSignal(options, () => npmBulkPoint(unscoped, period));
    } catch (reason) {
      if (firstReject === undefined) firstReject = reason;
      const failure = toRegistryFailure('npm', reason);
      failure.message = `${period}: ${failure.message}`;
      errors.push(failure);
      return new Map<string, number>();
    }
  };

  const limit = pLimit(options?.concurrency ?? 5);
  // A scoped retry must finish its cooldown before another name starts.
  // The independent bulk points can still overlap this lane.
  const scopedLimit = pLimit(1);
  const [bulkMonth, bulkWeek, bulkDay, scopedSettled] = await Promise.all([
    limit(() => loadPeriod('last-month')),
    limit(() => loadPeriod('last-week')),
    limit(() => loadPeriod('last-day')),
    Promise.allSettled(scoped.map(pkg => scopedLimit(() => limit(() => stats('npm', pkg, options))))),
  ]);
  // Total period failure is fatal only when scoped lookups also produce
  // nothing usable. Those lookups settle below so a scoped hit is kept.
  const allPeriodsFailed = unscoped.length > 0 && errors.length === 3;

  const unscopedResults = new Map<string, PackageStats | null>();
  for (const pkg of unscoped) {
    const month = bulkMonth.get(pkg);
    const week = bulkWeek.get(pkg);
    const day = bulkDay.get(pkg);
    if (month === undefined && week === undefined && day === undefined) {
      unscopedResults.set(pkg, null);
    } else {
      unscopedResults.set(pkg, {
        registry: 'npm',
        package: pkg,
        downloads: {
          lastDay: day,
          lastWeek: week,
          lastMonth: month,
        },
        fetchedAt: new Date().toISOString(),
      });
    }
  }

  const { values: scopedValues, firstReject: scopedReject, fulfilled: scopedFulfilled } = collectSettled(
    'npm',
    scopedSettled,
    errors,
  );
  const scopedMap = new Map<string, PackageStats | null>();
  scoped.forEach((pkg, i) => scopedMap.set(pkg, scopedValues[i] ?? null));

  const unscopedUsable = unscoped.length > 0 && !allPeriodsFailed;
  if (!unscopedUsable && scopedFulfilled === 0) {
    throw (allPeriodsFailed ? firstReject : scopedReject) ?? new RegistryError('npm', 0, 'npm bulk fetch failed');
  }

  // Return in original order. errors is an additive channel, same idea as stats.all.
  const ordered: BulkStatsResult = packages.map(
    (pkg) => unscopedResults.get(pkg) ?? scopedMap.get(pkg) ?? null,
  );
  if (errors.length > 0) ordered.errors = errors;
  return ordered;
}

/**
 * Smart VS Code bulk: checks cache first, then queries all uncached extensions
 * in batched extensionquery POSTs (up to 50 per request) and preserves input order.
 */
async function vscodeBulkStats(
  packages: string[],
  options?: StatsOptions,
): Promise<BulkStatsResult> {
  const cache = options?.cache;
  const authLane = cacheAuthLane('vscode', options);
  const ttl = options?.cacheTtlMs ?? DEFAULT_TTL;

  const cachedMap = new Map<string, PackageStats>();
  const uncached: string[] = [];
  const seenUncached = new Set<string>();

  for (const pkg of packages) {
    if (cache) {
      const key = `stats:vscode:${authLane}:${pkg}`;
      const hit = cache.get(key) as PackageStats | undefined;
      if (hit) {
        cachedMap.set(pkg.toLowerCase(), hit);
        continue;
      }
    }
    const lower = pkg.toLowerCase();
    if (!seenUncached.has(lower)) {
      seenUncached.add(lower);
      uncached.push(pkg);
    }
  }

  const errors: RegistryFailure[] = [];
  let fetched = new Map<string, PackageStats>();
  if (uncached.length > 0) {
    try {
      fetched = await withSignal(options, () => vscodeBulkQuery(uncached));
      if (cache) {
        for (const pkg of packages) {
          const hit = fetched.get(pkg.toLowerCase());
          if (hit) {
            cache.set(`stats:vscode:${authLane}:${pkg}`, hit, ttl);
          }
        }
      }
    } catch (reason) {
      if (cachedMap.size === 0) throw reason;
      errors.push(toRegistryFailure('vscode', reason));
    }
  }

  const ordered: BulkStatsResult = packages.map(
    (pkg) => cachedMap.get(pkg.toLowerCase()) ?? fetched.get(pkg.toLowerCase()) ?? null,
  );
  if (errors.length > 0) ordered.errors = errors;
  return ordered;
}

/** Fetch daily download time-series for a package. Only npm and pypi support this. */
stats.range = async function range(
  registry: string,
  pkg: string,
  start: string,
  end: string,
  options?: StatsOptions,
): Promise<DailyDownloads[]> {
  validatePackageName(pkg, registry);
  const provider = providers.get(registry);
  if (!provider) {
    throw new RegistryError(registry, 400, `Unknown registry "${registry}".`);
  }
  if (!provider.getRange) {
    throw new RegistryError(
      registry,
      400,
      `${registry} does not support time-series data. Only npm and pypi support getRange().`,
    );
  }

  const cache = options?.cache;
  if (cache) {
    const key = `range:${registry}:${cacheAuthLane(registry, options)}:${pkg}:${start}:${end}`;
    const cached = cache.get(key) as DailyDownloads[] | undefined;
    if (cached) return cached;
    return sharedLookup(cache, key, registry, options, () => provider.getRange!(pkg, start, end));
  }

  return withSignal(options, () => provider.getRange!(pkg, start, end));
};

/**
 * Fetch daily download time-series for multiple packages. For npm, batches
 * unscoped packages via npmBulkRange (up to 128 per request) and falls back
 * to throttled per-package range lookups for scoped packages or other registries.
 */
stats.bulkRange = async function bulkRange(
  registry: string,
  packages: string[],
  start: string,
  end: string,
  options?: StatsOptions,
): Promise<Map<string, DailyDownloads[]>> {
  const provider = providers.get(registry);
  if (!provider) {
    throw new RegistryError(registry, 400, `Unknown registry "${registry}".`);
  }
  if (!provider.getRange) {
    throw new RegistryError(
      registry,
      400,
      `${registry} does not support time-series data. Only npm and pypi support getRange().`,
    );
  }
  for (const pkg of packages) {
    validatePackageName(pkg, registry);
  }

  const out = new Map<string, DailyDownloads[]>();
  if (packages.length === 0) return out;

  const cache = options?.cache;
  const authLane = cacheAuthLane(registry, options);
  const ttl = options?.cacheTtlMs ?? DEFAULT_TTL;

  const uncached: string[] = [];
  const seen = new Set<string>();
  for (const pkg of packages) {
    if (seen.has(pkg)) continue;
    seen.add(pkg);
    if (cache) {
      const key = `range:${registry}:${authLane}:${pkg}:${start}:${end}`;
      const hit = cache.get(key) as DailyDownloads[] | undefined;
      if (hit) {
        out.set(pkg, hit);
        continue;
      }
    }
    uncached.push(pkg);
  }

  if (uncached.length === 0) return out;

  if (registry === 'npm' && provider === npm) {
    const unscoped = uncached.filter((p) => !p.startsWith('@'));
    const scoped = uncached.filter((p) => p.startsWith('@'));

    if (unscoped.length > 0) {
      const batchMap = await withSignal(options, () => npmBulkRange(unscoped, start, end));
      for (const [name, rows] of batchMap) {
        out.set(name, rows);
        if (cache) {
          cache.set(`range:npm:${authLane}:${name}:${start}:${end}`, rows, ttl);
        }
      }
    }

    const scopedLimit = pLimit(1);
    await Promise.all(
      scoped.map((pkg) =>
        scopedLimit(async () => {
          const rows = await stats.range('npm', pkg, start, end, options);
          out.set(pkg, rows);
        }),
      ),
    );

    return out;
  }

  const limit = pLimit(options?.concurrency ?? 5);
  await Promise.all(
    uncached.map((pkg) =>
      limit(async () => {
        const rows = await stats.range(registry, pkg, start, end, options);
        out.set(pkg, rows);
      }),
    ),
  );

  return out;
};

/**
 * Compare a package's stats across multiple registries. Registries that errored
 * (vs. legitimately returning null) are surfaced on an additive `errors` channel
 * so a transient outage is distinguishable from "package absent". The base shape
 * (package/registries/fetchedAt) is unchanged and backward-compatible.
 */
stats.compare = async function compare(
  pkg: string,
  registries?: string[],
  options?: StatsOptions,
): Promise<ComparisonWithErrors> {
  // Omitted list: every provider, except github unless the name is owner/repo.
  // An explicit list, including empty, is used as given.
  const regs = registries ?? [...providers.keys()].filter((name) => name !== 'github' || isGithubRepoSlug(pkg));
  // Same contract as stats.all: a bad name is a RegistryError, not a 200
  // whose errors array holds one validation failure per provider.
  validatePackageName(pkg, regs[0] ?? 'npm');
  const results = await Promise.allSettled(
    regs.map(async (reg) => {
      const result = await stats(reg, pkg, options);
      return result ? { reg, result } : null;
    }),
  );

  const registryMap: Record<string, PackageStats> = {};
  const errors: RegistryFailure[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      if (r.value) registryMap[r.value.reg] = r.value.result;
    } else {
      errors.push(toRegistryFailure(regs[i], r.reason));
    }
  });

  return {
    package: pkg,
    registries: registryMap,
    fetchedAt: new Date().toISOString(),
    errors,
  };
};

// --- Maintainer discovery ---

interface NpmSearchResult {
  objects: { package: { name: string } }[];
  total: number;
}

// Discovery alone lets callers combine explicit names before fetching stats.
stats.discover = async function discover(maintainer: string, options?: StatsOptions): Promise<string[]> {
  // Discover all packages by this maintainer
  const packages: string[] = [];
  const PAGE_SIZE = 250;
  // Defensive cap: at 250/page this is 10k packages — far beyond any real
  // maintainer — and stops a malformed `total` or paging loop from running
  // unbounded HTTP requests.
  const MAX_PAGES = 40;
  let offset = 0;
  let page = 0;

  while (page < MAX_PAGES) {
    page++;
    const url = `https://registry.npmjs.org/-/v1/search?text=maintainer:${encodeURIComponent(maintainer)}&size=${PAGE_SIZE}&from=${offset}`;
    const data = await withSignal(options, () => fetchDirect<NpmSearchResult>(url, 'npm'));
    if (!data) break;
    if (!Array.isArray(data.objects)) {
      throw new RegistryError('npm', 502, 'npm search response did not include an objects array');
    }
    if (data.objects.length === 0) break;

    for (const obj of data.objects) {
      const name = obj?.package?.name;
      if (typeof name !== 'string' || name.length === 0) continue;
      packages.push(name);
    }

    offset += data.objects.length;
    if (offset >= data.total) break;
  }

  return packages;
};

/**
 * Discover all npm packages by a maintainer username, then fetch stats for each.
 * Uses the npm registry search API for discovery, then smart bulk for stats.
 */
stats.mine = async function mine(
  maintainer: string,
  options?: StatsOptions & { onProgress?: (done: number, total: number, pkg: string) => void },
): Promise<MineStatsResult> {
  const packages = await stats.discover(maintainer, options);
  if (packages.length === 0) return [];

  // Fetch stats for all discovered packages using smart bulk.
  // Truthy rows only; the bulk failure channel rides on the array, not on a package.
  const results: MineStatsResult = [];
  const bulkResults = await stats.bulk('npm', packages, options);

  for (let i = 0; i < packages.length; i++) {
    const r = bulkResults[i];
    if (r) results.push(r);
    options?.onProgress?.(i + 1, packages.length, packages[i]);
  }

  // Sort by monthly downloads descending
  results.sort((a, b) => (b.downloads.lastMonth ?? 0) - (a.downloads.lastMonth ?? 0));
  if (bulkResults.errors && bulkResults.errors.length > 0) results.errors = bulkResults.errors;

  return results;
};

export { stats, registerProvider };
