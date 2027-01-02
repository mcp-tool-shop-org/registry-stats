import type { RegistryProvider, PackageStats, DailyDownloads } from '../types.js';
import { RegistryError } from '../types.js';
import { fetchWithRetry, fetchDirect } from '../fetch.js';

const API = 'https://api.npmjs.org/downloads';
const MS_PER_DAY = 86_400_000;
const MAX_RANGE_CHUNK_DAYS = 549;
/** Maximum inclusive calendar days allowed in a single npm.getRange() call (5 chunks). */
export const MAX_RANGE_DAYS = MAX_RANGE_CHUNK_DAYS * 5;

interface PointResponse {
  downloads: number;
  start: string;
  end: string;
  package: string;
}

interface BulkPointResponse {
  [pkg: string]: PointResponse | null;
}

interface RangeResponse {
  downloads: { day: string; downloads: number }[];
  start: string;
  end: string;
  package: string;
}

interface BulkRangeResponse {
  [pkg: string]: RangeResponse | null;
}

export const npm: RegistryProvider = {
  name: 'npm',

  async getStats(pkg: string): Promise<PackageStats | null> {
    // Single range call for last-month daily data — then derive day/week/month
    const end = new Date();
    const start = new Date(end);
    // 30 inclusive dates, ending today. -30 was 31 dates.
    start.setDate(start.getDate() - 29);

    const data = await fetchWithRetry<RangeResponse>(
      `${API}/range/${fmt(start)}:${fmt(end)}/${encodeNpmPackage(pkg)}`, 'npm',
    );

    if (!data || !data.downloads || data.downloads.length === 0) return null;

    const days = data.downloads;
    const lastDay = days[days.length - 1]?.downloads ?? 0;
    const lastWeek = days.slice(-7).reduce((s, d) => s + d.downloads, 0);
    const lastMonth = days.reduce((s, d) => s + d.downloads, 0);
    // Same rows the sums used. A real 0 stays 0. Not the point API.
    const daily: DailyDownloads[] = days.map((d) => ({
      date: d.day,
      downloads: d.downloads,
    }));

    return {
      registry: 'npm',
      package: pkg,
      downloads: { lastDay, lastWeek, lastMonth },
      extra: { daily },
      fetchedAt: new Date().toISOString(),
    };
  },

  async getRange(pkg: string, start: string, end: string): Promise<DailyDownloads[]> {
    const startDate = parseUtcDay(start);
    const endDate = parseUtcDay(end);
    if (!startDate || !endDate) {
      throw new RegistryError('npm', 400, `Invalid date range "${start}:${end}". Use YYYY-MM-DD.`);
    }
    if (startDate.getTime() > endDate.getTime()) {
      throw new RegistryError('npm', 400, `Invalid date range "${start}:${end}". Start is after end.`);
    }
    const spanDays = Math.round((endDate.getTime() - startDate.getTime()) / MS_PER_DAY) + 1;
    if (spanDays > MAX_RANGE_DAYS) {
      throw new RegistryError(
        'npm',
        400,
        `Date range "${start}:${end}" spans ${spanDays} days; maximum is ${MAX_RANGE_DAYS} days.`,
      );
    }
    const maxDays = MAX_RANGE_CHUNK_DAYS;
    const chunks: DailyDownloads[] = [];

    let cursor = startDate;
    // <= so a one-day range (start === end) still fetches that day.
    while (cursor.getTime() <= endDate.getTime()) {
      const chunkEnd = new Date(cursor);
      chunkEnd.setDate(chunkEnd.getDate() + maxDays - 1);
      const actualEnd = chunkEnd > endDate ? endDate : chunkEnd;

      const s = fmt(cursor);
      const e = fmt(actualEnd);
      const data = await fetchWithRetry<RangeResponse>(`${API}/range/${s}:${e}/${encodeNpmPackage(pkg)}`, 'npm');

      if (data) {
        for (const d of data.downloads) {
          chunks.push({ date: d.day, downloads: d.downloads });
        }
      }

      cursor = new Date(actualEnd);
      cursor.setDate(cursor.getDate() + 1);
    }

    return chunks;
  },
};

/**
 * Downloads from extra.daily, in row order, for inferPortfolio's range30.
 * A real 0 stays 0. Missing daily is null (empty forecast, momentum 0).
 */
export function dailyToRange30(extra: { daily?: unknown } | null | undefined): number[] | null {
  if (!extra || typeof extra !== 'object' || !Array.isArray(extra.daily)) return null;
  const series: number[] = [];
  for (const row of extra.daily) {
    if (!row || typeof row !== 'object') continue;
    const downloads = (row as { downloads?: unknown }).downloads;
    if (typeof downloads === 'number' && Number.isFinite(downloads)) series.push(downloads);
  }
  return series;
}

/**
 * Bulk-fetch last-month stats for multiple unscoped packages in a single API call.
 * npm's bulk endpoint doesn't support scoped packages, so this only works for
 * packages without an @ prefix.
 */
export async function npmBulkPoint(
  packages: string[],
  period: 'last-day' | 'last-week' | 'last-month' = 'last-month',
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (packages.length === 0) return result;

  // npm bulk API supports up to 128 comma-separated package names
  const BATCH_SIZE = 128;
  for (let i = 0; i < packages.length; i += BATCH_SIZE) {
    const batch = packages.slice(i, i + BATCH_SIZE);
    // Defense-in-depth: encode each name so '/' or '..' segments can never
    // collapse the URL path even if validation upstream is bypassed.
    const joined = batch.map(encodeURIComponent).join(',');

    const data = await fetchDirect<BulkPointResponse>(
      `${API}/point/${period}/${joined}`, 'npm',
    );

    if (data) {
      // A singleton batch has the flat point-response shape.
      if (batch.length === 1 && typeof data.downloads === 'number') {
        result.set(batch[0], data.downloads);
        continue;
      }
      for (const [name, entry] of Object.entries(data)) {
        if (entry && typeof entry.downloads === 'number') {
          result.set(name, entry.downloads);
        }
      }
    }
  }

  return result;
}

/**
 * Bulk-fetch daily download ranges for multiple unscoped npm packages in a
 * single API call (up to 128 comma-separated packages per request, chunked at
 * MAX_RANGE_CHUNK_DAYS for long windows). Scoped packages are not supported
 * by npm's bulk endpoint and must be fetched individually via npm.getRange().
 */
export async function npmBulkRange(
  packages: string[],
  start: string,
  end: string,
): Promise<Map<string, DailyDownloads[]>> {
  const startDate = parseUtcDay(start);
  const endDate = parseUtcDay(end);
  if (!startDate || !endDate) {
    throw new RegistryError('npm', 400, `Invalid date range "${start}:${end}". Use YYYY-MM-DD.`);
  }
  if (startDate.getTime() > endDate.getTime()) {
    throw new RegistryError('npm', 400, `Invalid date range "${start}:${end}". Start is after end.`);
  }
  const spanDays = Math.round((endDate.getTime() - startDate.getTime()) / MS_PER_DAY) + 1;
  if (spanDays > MAX_RANGE_DAYS) {
    throw new RegistryError(
      'npm',
      400,
      `Date range "${start}:${end}" spans ${spanDays} days; maximum is ${MAX_RANGE_DAYS} days.`,
    );
  }

  const result = new Map<string, DailyDownloads[]>();
  if (packages.length === 0) return result;

  const BATCH_SIZE = 128;
  for (let i = 0; i < packages.length; i += BATCH_SIZE) {
    const batch = packages.slice(i, i + BATCH_SIZE);
    const joined = batch.map(encodeURIComponent).join(',');

    let cursor = startDate;
    while (cursor.getTime() <= endDate.getTime()) {
      const chunkEnd = new Date(cursor);
      chunkEnd.setDate(chunkEnd.getDate() + MAX_RANGE_CHUNK_DAYS - 1);
      const actualEnd = chunkEnd > endDate ? endDate : chunkEnd;

      const s = fmt(cursor);
      const e = fmt(actualEnd);
      const data = await fetchDirect<BulkRangeResponse | RangeResponse>(
        `${API}/range/${s}:${e}/${joined}`,
        'npm',
      );

      if (data) {
        if (batch.length === 1 && Array.isArray((data as RangeResponse).downloads)) {
          const rows = result.get(batch[0]) ?? [];
          for (const d of (data as RangeResponse).downloads) {
            rows.push({ date: d.day, downloads: d.downloads });
          }
          result.set(batch[0], rows);
        } else {
          for (const [name, entry] of Object.entries(data as BulkRangeResponse)) {
            if (entry && Array.isArray(entry.downloads)) {
              const rows = result.get(name) ?? [];
              for (const d of entry.downloads) {
                rows.push({ date: d.day, downloads: d.downloads });
              }
              result.set(name, rows);
            }
          }
        }
      }

      cursor = new Date(actualEnd);
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  return result;
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Real UTC calendar day. Rejects "not-a-date", "2025-02-31", and "12abc". */
function parseUtcDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

/**
 * Encode an npm package name for use in URL paths.
 * Scoped packages like @scope/name become %40scope%2Fname.
 * Unscoped packages are encoded as-is to prevent path manipulation.
 */
function encodeNpmPackage(pkg: string): string {
  return encodeURIComponent(pkg);
}
