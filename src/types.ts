export type RegistryName = 'npm' | 'pypi' | 'nuget' | 'vscode' | 'docker' | 'github';

export interface PackageStats {
  registry: RegistryName;
  package: string;
  downloads: {
    total?: number;
    lastDay?: number;
    lastWeek?: number;
    lastMonth?: number;
  };
  extra?: Record<string, unknown>;
  fetchedAt: string;
}

export interface DailyDownloads {
  date: string;
  downloads: number;
}

export interface RateLimitConfig {
  /** Max requests per window */
  maxRequests: number;
  /** Window duration in seconds */
  windowSeconds: number;
  /** Whether auth raises the limit */
  authRaisesLimit: boolean;
}

export interface RegistryProvider {
  name: string;
  getStats(pkg: string, options?: StatsOptions): Promise<PackageStats | null>;
  getRange?(pkg: string, start: string, end: string): Promise<DailyDownloads[]>;
  rateLimit?: RateLimitConfig;
}

export interface StatsCache {
  get(key: string): PackageStats | DailyDownloads[] | undefined;
  set(key: string, value: PackageStats | DailyDownloads[], ttlMs: number): void;
}

export interface StatsOptions {
  dockerToken?: string;
  /** GitHub token — raises the releases API rate limit from 60/hr to 5000/hr */
  githubToken?: string;
  /** Max concurrent requests for bulk operations (default: 5) */
  concurrency?: number;
  /** Cache instance — use createCache() for built-in TTL cache */
  cache?: StatsCache;
  /** Cache TTL in milliseconds (default: 300000 = 5 min) */
  cacheTtlMs?: number;
  /**
   * When set, stats.all queries only these registries, including an empty
   * list (query nothing). Omitted means every registered provider.
   */
  registries?: string[];
  /**
   * Stops every request, retry sleep and throttle wait made on this call once
   * aborted; they reject with a RegistryError. Results already cached are still
   * returned.
   */
  signal?: AbortSignal;
}

export interface PackageConfig {
  /** Registry-specific package identifiers */
  [registry: string]: string;
}

export interface Config {
  /** Default registries to query when none specified */
  registries?: string[];
  /** Tracked packages — key is display name, value maps registries to package IDs */
  packages?: Record<string, PackageConfig>;
  /** Enable caching (default: true) */
  cache?: boolean;
  /** Cache TTL in milliseconds (default: 300000 = 5 min) */
  cacheTtlMs?: number;
  /** Max concurrent requests (default: 5) */
  concurrency?: number;
  /** Docker Hub auth token */
  dockerToken?: string;
  /**
   * GitHub token. The CLI sends it as Authorization: Bearer on api.github.com.
   * Raises the REST limit from 60/hour to 5000/hour. Not written by --init.
   */
  githubToken?: string;
}

export interface ComparisonResult {
  package: string;
  registries: Record<string, PackageStats>;
  fetchedAt: string;
}

export interface ChartData {
  labels: string[];
  datasets: { label: string; data: number[] }[];
}

export class RegistryError extends Error {
  registry: RegistryName | string;
  statusCode: number;
  retryAfter?: number;

  constructor(
    registry: RegistryName | string,
    statusCode: number,
    message: string,
    retryAfter?: number,
  ) {
    super(`[${registry}] ${message}`);
    this.name = 'RegistryError';
    this.registry = registry;
    this.statusCode = statusCode;
    this.retryAfter = retryAfter;
  }
}
