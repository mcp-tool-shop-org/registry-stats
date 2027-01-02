import type { RegistryProvider, PackageStats } from '../types.js';
import { fetchWithRetry } from '../fetch.js';

const API = 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery';
const VSCODE_BULK_BATCH_SIZE = 50;

interface MarketplaceExtension {
  extensionName: string;
  publisher?: { publisherName: string };
  displayName: string;
  statistics?: { statisticName: string; value: number }[];
}

interface ExtensionQueryResponse {
  results: {
    extensions: MarketplaceExtension[];
  }[];
}

function getStat(
  stats: { statisticName: string; value: number }[],
  name: string,
): number | undefined {
  return stats.find((s) => s.statisticName === name)?.value;
}

function extensionToPackageStats(ext: MarketplaceExtension | undefined, fetchedAt: string): PackageStats | null {
  // Guard the publisher field too: a malformed/partial extension shape must
  // yield null, not a raw TypeError (consistent with the ext.statistics
  // || [] defense below).
  if (!ext || !ext.publisher) return null;

  const id = `${ext.publisher.publisherName}.${ext.extensionName}`;
  const stats = ext.statistics || [];

  return {
    registry: 'vscode',
    package: id,
    downloads: {
      total: getStat(stats, 'install'),
    },
    extra: {
      displayName: ext.displayName,
      rating: getStat(stats, 'averagerating'),
      ratingCount: getStat(stats, 'ratingcount'),
      trendingDaily: getStat(stats, 'trendingdaily'),
      trendingWeekly: getStat(stats, 'trendingweekly'),
      trendingMonthly: getStat(stats, 'trendingmonthly'),
    },
    fetchedAt,
  };
}

/**
 * Bulk-query VS Code Marketplace extensions in batched extensionquery POSTs
 * (up to 50 extensions per request) instead of one throttled POST per extension.
 * Returns a map keyed by lowercased "publisher.extensionName".
 */
export async function vscodeBulkQuery(packages: string[]): Promise<Map<string, PackageStats>> {
  const result = new Map<string, PackageStats>();
  if (packages.length === 0) return result;

  for (let i = 0; i < packages.length; i += VSCODE_BULK_BATCH_SIZE) {
    const batch = packages.slice(i, i + VSCODE_BULK_BATCH_SIZE);
    let json: ExtensionQueryResponse | null;
    try {
      json = await fetchWithRetry<ExtensionQueryResponse>(API, 'vscode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json;api-version=3.0-preview.1',
        },
        body: JSON.stringify({
          filters: [
            {
              criteria: batch.map((pkg) => ({ filterType: 7, value: pkg })),
              pageNumber: 1,
              pageSize: batch.length,
            },
          ],
          flags: 0x100, // IncludeStatistics
        }),
      });
    } catch (e: any) {
      if (e.statusCode === 400) continue;
      throw e;
    }

    const extensions = json?.results?.[0]?.extensions ?? [];
    const fetchedAt = new Date().toISOString();
    for (const ext of extensions) {
      const parsed = extensionToPackageStats(ext, fetchedAt);
      if (parsed) {
        result.set(parsed.package.toLowerCase(), parsed);
      }
    }
  }

  return result;
}

export const vscode: RegistryProvider = {
  name: 'vscode',

  async getStats(pkg: string): Promise<PackageStats | null> {
    let json: ExtensionQueryResponse | null;
    try {
      json = await fetchWithRetry<ExtensionQueryResponse>(API, 'vscode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json;api-version=3.0-preview.1',
        },
        body: JSON.stringify({
          filters: [
            {
              criteria: [{ filterType: 7, value: pkg }],
            },
          ],
          flags: 0x100, // IncludeStatistics
        }),
      });
    } catch (e: any) {
      if (e.statusCode === 400) return null;
      throw e;
    }

    if (!json) return null;

    const parsed = extensionToPackageStats(json.results?.[0]?.extensions?.[0], new Date().toISOString());
    if (!parsed) return null;
    if (parsed.package.toLowerCase() !== pkg.toLowerCase()) return null;

    return parsed;
  },
};
