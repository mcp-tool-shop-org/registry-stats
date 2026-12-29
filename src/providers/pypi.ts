import type { RegistryProvider, PackageStats, DailyDownloads } from '../types.js';
import { RegistryError } from '../types.js';
import { fetchWithRetry } from '../fetch.js';

const API = 'https://pypistats.org/api';

interface RecentResponse {
  data: {
    last_day: number;
    last_week: number;
    last_month: number;
  };
  package: string;
  type: string;
}

interface OverallResponse {
  data: {
    category: string;
    date: string | null;
    downloads: number;
  }[];
  package: string;
  type: string;
}

export const pypi: RegistryProvider = {
  name: 'pypi',
  rateLimit: { maxRequests: 30, windowSeconds: 60, authRaisesLimit: false },

  async getStats(pkg: string): Promise<PackageStats | null> {
    const safePkg = encodeURIComponent(pkg);
    const base = `${API}/packages/${safePkg}`;
    let overall: OverallResponse | null;
    try {
      overall = await fetchWithRetry<OverallResponse>(`${base}/overall?mirrors=false`, 'pypi');
    } catch (error) {
      // Preserve partial results during a series outage, without doubling normal traffic.
      const recent = await fetchWithRetry<RecentResponse>(`${base}/recent`, 'pypi').catch(() => null);
      if (!recent?.data) throw error;
      const { last_day, last_week, last_month } = recent.data;
      return { registry: 'pypi', package: pkg, fetchedAt: new Date().toISOString(),
        downloads: { lastDay: last_day, lastWeek: last_week, lastMonth: last_month } };
    }
    if (!Array.isArray(overall?.data)) return null;

    // Count complete UTC days. Sparse series must not pull older days into a window.
    const today = Math.floor(Date.now() / 86400000);
    const downloads = { total: 0, lastDay: 0, lastWeek: 0, lastMonth: 0 };
    for (const row of overall.data) {
      if (row?.category !== 'without_mirrors' || !Number.isFinite(row.downloads)) continue;
      downloads.total += row.downloads;
      const date = row.date && parseUtcDay(row.date);
      if (!date) continue;
      const age = today - date.getTime() / 86400000;
      if (age < 1 || age > 30) continue;
      downloads.lastMonth += row.downloads;
      if (age <= 7) downloads.lastWeek += row.downloads;
      if (age === 1) downloads.lastDay += row.downloads;
    }
    return { registry: 'pypi', package: pkg, downloads, fetchedAt: new Date().toISOString() };
  },

  async getRange(pkg: string, start: string, end: string): Promise<DailyDownloads[]> {
    const safePkg = encodeURIComponent(pkg);
    const data = await fetchWithRetry<OverallResponse>(
      `${API}/packages/${safePkg}/overall?mirrors=false`, 'pypi',
    );

    if (!data) return [];

    const startDate = parseUtcDay(start);
    const endDate = parseUtcDay(end);
    if (!startDate || !endDate || startDate.getTime() > endDate.getTime()) {
      throw new RegistryError('pypi', 400, `Invalid date range "${start}:${end}". Use YYYY-MM-DD.`);
    }
    // A 200 whose data is not an array is an empty series, not a TypeError.
    // A missing chunk (404) already returned [] above. Invalid dates still throw.
    if (!Array.isArray(data.data)) return [];

    return data.data
      .filter((d) => {
        if (!d.date || d.category !== 'without_mirrors') return false;
        const date = new Date(d.date);
        return date >= startDate && date <= endDate;
      })
      .map((d) => ({ date: d.date!, downloads: d.downloads }))
      .sort((a, b) => a.date.localeCompare(b.date));
  },
};

function parseUtcDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toISOString().slice(0, 10) !== value) return null;
  return date;
}
