import { describe, it, expect } from 'vitest';
import {
  forecast,
  detectAnomalies,
  segmentTrends,
  detectSeasonality,
  computeMomentum,
  generateRecommendations,
  computeYearlyProgress,
  computeHealthScore,
  generateActionableAdvice,
  inferPortfolio,
} from '../src/inference.js';

// ── Test data ─────────────────────────────────────────────────

// Steadily growing: ~100/day rising to ~200/day over 30 days
const growingSeries = Array.from({ length: 30 }, (_, i) => 100 + Math.round(i * 3.5 + Math.sin(i) * 10));

// Flat series: ~500/day with minor noise
const flatSeries = Array.from({ length: 30 }, (_, i) => 500 + Math.round(Math.sin(i * 0.7) * 15));

// Declining series: ~300/day falling to ~100/day
const decliningSeries = Array.from({ length: 30 }, (_, i) => 300 - Math.round(i * 7));

// Series with a spike on day 20
const spikeSeries = Array.from({ length: 30 }, (_, i) => {
  if (i === 20) return 1500; // massive spike
  return 100 + Math.round(Math.sin(i * 0.5) * 20);
});

// Very short series
const shortSeries = [10, 20, 30];

// Zero series
const zeroSeries = new Array(30).fill(0);

describe('forecast', () => {
  it('returns 7 forecast points for a valid series', () => {
    const result = forecast(growingSeries, 7);
    expect(result).toHaveLength(7);
    expect(result[0].day).toBe(1);
    expect(result[6].day).toBe(7);
  });

  it('forecast points have predicted, lower, and upper bounds', () => {
    const result = forecast(growingSeries, 7);
    for (const pt of result) {
      expect(pt.predicted).toBeGreaterThanOrEqual(0);
      expect(pt.lower).toBeLessThanOrEqual(pt.predicted);
      expect(pt.upper).toBeGreaterThanOrEqual(pt.predicted);
    }
  });

  it('predicts increasing values for a growing series', () => {
    const result = forecast(growingSeries, 7);
    // Day 7 should be higher than day 1
    expect(result[6].predicted).toBeGreaterThan(result[0].predicted);
  });

  it('returns empty array for too-short series', () => {
    expect(forecast(shortSeries, 7)).toHaveLength(0);
  });

  it('predictions are non-negative even for declining series', () => {
    const result = forecast(decliningSeries, 7);
    for (const pt of result) {
      expect(pt.predicted).toBeGreaterThanOrEqual(0);
      expect(pt.lower).toBeGreaterThanOrEqual(0);
    }
  });

  it('confidence interval widens further into the future', () => {
    const result = forecast(growingSeries, 7);
    const width1 = result[0].upper - result[0].lower;
    const width7 = result[6].upper - result[6].lower;
    expect(width7).toBeGreaterThanOrEqual(width1);
  });
});

describe('detectAnomalies', () => {
  it('detects the spike in spikeSeries', () => {
    const anomalies = detectAnomalies(spikeSeries);
    expect(anomalies.length).toBeGreaterThan(0);
    const spike = anomalies.find((a) => a.day === 20);
    expect(spike).toBeDefined();
    expect(spike!.type).toBe('spike');
    expect(spike!.zscore).toBeGreaterThan(2);
  });

  it('returns few or no anomalies for a flat series', () => {
    const anomalies = detectAnomalies(flatSeries);
    expect(anomalies.length).toBeLessThanOrEqual(1);
  });

  it('returns empty for short series', () => {
    expect(detectAnomalies(shortSeries)).toHaveLength(0);
  });

  it('anomaly values contain expected fields', () => {
    const anomalies = detectAnomalies(spikeSeries);
    for (const a of anomalies) {
      expect(a).toHaveProperty('day');
      expect(a).toHaveProperty('value');
      expect(a).toHaveProperty('expected');
      expect(a).toHaveProperty('zscore');
      expect(a).toHaveProperty('type');
      expect(['spike', 'drop']).toContain(a.type);
    }
  });
});

describe('segmentTrends', () => {
  it('identifies upward trend in growing series', () => {
    const segments = segmentTrends(growingSeries);
    expect(segments.length).toBeGreaterThan(0);
    const upSegments = segments.filter((s) => s.direction === 'up');
    expect(upSegments.length).toBeGreaterThan(0);
  });

  it('returns empty for too-short series', () => {
    expect(segmentTrends(shortSeries)).toHaveLength(0);
  });

  it('segments have valid start/end indices', () => {
    const segments = segmentTrends(growingSeries);
    for (const seg of segments) {
      expect(seg.start).toBeGreaterThanOrEqual(0);
      expect(seg.end).toBeGreaterThan(seg.start);
      expect(seg.end).toBeLessThan(growingSeries.length);
    }
  });
});

describe('detectSeasonality', () => {
  it('returns null for short series', () => {
    expect(detectSeasonality(shortSeries, 3)).toBeNull();
  });

  it('returns dayOfWeek array with 7 entries when detected', () => {
    // Create a series with strong weekly pattern
    const weeklySeries = Array.from({ length: 28 }, (_, i) => {
      const dow = i % 7;
      // Weekend dip pattern
      return dow >= 5 ? 50 : 200;
    });
    // Use a fixed reference date for deterministic day-of-week mapping
    const refDate = new Date('2026-03-28T12:00:00Z');
    const result = detectSeasonality(weeklySeries, 28, refDate);
    expect(result).not.toBeNull();
    expect(result!.dayOfWeek).toHaveLength(7);
    expect(typeof result!.peakDay).toBe('string');
  });

  it('returns null for zero series', () => {
    expect(detectSeasonality(zeroSeries, 30)).toBeNull();
  });

  it('peakDay aligns the newest element with the referenceDate weekday (offset 0 = today)', () => {
    // Fixed reference date; compute its actual weekday rather than hard-coding.
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const refDate = new Date('2026-06-14T12:00:00Z'); // newest element = this date (today)
    const refDayName = dayNames[refDate.getDay()];

    // 30-element series whose NEWEST element (index 29) is the peak, and every
    // 7th element back from it is also high — so the high bucket is exactly the
    // referenceDate's weekday. All other days are low.
    const peakAligned = Array.from({ length: 30 }, (_, i) => {
      // distance back from the newest element
      const daysBack = 29 - i;
      return daysBack % 7 === 0 ? 300 : 100;
    });

    const result = detectSeasonality(peakAligned, 30, refDate);
    expect(result).not.toBeNull();
    expect(result!.dayOfWeek).toHaveLength(7);
    // The correct mapping must label the peak as the referenceDate's weekday.
    // The buggy mapping (offset = startDaysAgo - i) shifts this one day earlier.
    expect(result!.peakDay).toBe(refDayName);
  });
});

describe('computeMomentum', () => {
  it('returns positive momentum for growing series', () => {
    const m = computeMomentum(growingSeries);
    expect(m).toBeGreaterThan(0);
  });

  it('returns negative momentum for declining series', () => {
    const m = computeMomentum(decliningSeries);
    expect(m).toBeLessThan(0);
  });

  it('returns 0 for too-short series', () => {
    expect(computeMomentum(shortSeries)).toBe(0);
  });

  it('stays within -100 to +100 range', () => {
    const values = [
      computeMomentum(growingSeries),
      computeMomentum(decliningSeries),
      computeMomentum(flatSeries),
      computeMomentum(spikeSeries),
    ];
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(-100);
      expect(v).toBeLessThanOrEqual(100);
    }
  });
});

describe('generateRecommendations', () => {
  it('generates concentration risk recommendation for high gini', () => {
    const packages = [
      { name: 'a', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: 50 },
    ];
    const recs = generateRecommendations(packages, { gini: 0.85 });
    const concRec = recs.find((r) => r.type === 'risk' && r.title.includes('concentration'));
    expect(concRec).toBeDefined();
  });

  it('generates npm dependency recommendation when npm > 75%', () => {
    const packages = [
      { name: 'a', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: 50 },
    ];
    const recs = generateRecommendations(packages, { npmPct: 90 });
    const npmRec = recs.find((r) => r.title.includes('npm'));
    expect(npmRec).toBeDefined();
  });

  it('generates attention recommendation for declining packages', () => {
    const packages = [
      { name: 'declining-pkg', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: -50 },
    ];
    const recs = generateRecommendations(packages);
    const attRec = recs.find((r) => r.type === 'attention');
    expect(attRec).toBeDefined();
    expect(attRec!.detail).toContain('declining-pkg');
  });

  it('returns sorted by priority (high first)', () => {
    const packages = [
      { name: 'a', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: -70 },
    ];
    const recs = generateRecommendations(packages, { gini: 0.9, npmPct: 95 });
    expect(recs.length).toBeGreaterThanOrEqual(2);
    const priorities = recs.map((r) => r.priority);
    const order = { high: 0, medium: 1, low: 2 };
    for (let i = 1; i < priorities.length; i++) {
      expect(order[priorities[i]]).toBeGreaterThanOrEqual(order[priorities[i - 1]]);
    }
  });
});

describe('inferPortfolio', () => {
  it('processes a leaderboard and returns portfolio inference', () => {
    const leaderboard = [
      { name: 'pkg-a', registry: 'npm', week: 1000, range30: growingSeries, trendPct: 15 },
      { name: 'pkg-b', registry: 'npm', week: 500, range30: flatSeries, trendPct: 0 },
      { name: 'pkg-c', registry: 'pypi', week: 200, range30: null, trendPct: null },
    ];

    const result = inferPortfolio(leaderboard, { gini: 0.6, npmPct: 85 });

    expect(result.packages).toHaveLength(3);
    expect(result.forecastTotal7).toHaveLength(7);
    expect(result.riskScore).toBeGreaterThanOrEqual(0);
    expect(result.riskScore).toBeLessThanOrEqual(100);
    expect(result.portfolioMomentum).toBeGreaterThanOrEqual(-100);
    expect(result.portfolioMomentum).toBeLessThanOrEqual(100);
    expect(Array.isArray(result.recommendations)).toBe(true);
  });

  it('package with range30 gets forecasts and anomalies', () => {
    const leaderboard = [
      { name: 'has-data', registry: 'npm', week: 1000, range30: spikeSeries, trendPct: 5 },
    ];

    const result = inferPortfolio(leaderboard);
    const pkg = result.packages[0];
    expect(pkg.forecast7.length).toBe(7);
    expect(pkg.anomalies.length).toBeGreaterThan(0);
    expect(pkg.momentum).toBeDefined();
  });

  it('package without range30 gets empty analysis', () => {
    const leaderboard = [
      { name: 'no-data', registry: 'vscode', week: 100, range30: null, trendPct: null },
    ];

    const result = inferPortfolio(leaderboard);
    const pkg = result.packages[0];
    expect(pkg.forecast7).toHaveLength(0);
    expect(pkg.anomalies).toHaveLength(0);
    expect(pkg.momentum).toBe(0);
  });

  it('forecastTotal7 sums individual package forecasts', () => {
    const leaderboard = [
      { name: 'a', registry: 'npm', week: 500, range30: growingSeries, trendPct: 10 },
      { name: 'b', registry: 'npm', week: 300, range30: flatSeries, trendPct: 0 },
    ];

    const result = inferPortfolio(leaderboard);
    // Each day's aggregate should be > 0 since both packages have data
    for (const v of result.forecastTotal7) {
      expect(v).toBeGreaterThan(0);
    }
  });

  it('includes healthScores and actionableAdvice in result', () => {
    const leaderboard = [
      { name: 'pkg-a', registry: 'npm', week: 1000, range30: growingSeries, trendPct: 15 },
      { name: 'pkg-b', registry: 'npm', week: 500, range30: flatSeries, trendPct: 0 },
    ];

    const result = inferPortfolio(leaderboard, { gini: 0.6, npmPct: 85 });
    expect(result.healthScores).toHaveLength(2);
    expect(result.healthScores[0]).toHaveProperty('score');
    expect(result.healthScores[0]).toHaveProperty('grade');
    expect(Array.isArray(result.actionableAdvice)).toBe(true);
  });

  it('weights same-named rows by registry instead of the first name match', () => {
    const npmSeries = [...new Array(23).fill(1), ...new Array(7).fill(100)];
    const pypiSeries = [...new Array(23).fill(100), ...new Array(7).fill(1)];
    const npmMomentum = computeMomentum(npmSeries);
    const pypiMomentum = computeMomentum(pypiSeries);
    const weighted = Math.round((npmMomentum * 1000 + pypiMomentum * 10) / 1010);
    const nameOnly = Math.round((npmMomentum * 1000 + pypiMomentum * 1000) / 1010);
    expect(weighted).not.toBe(nameOnly);

    const result = inferPortfolio([
      { name: 'express', registry: 'npm', week: 1000, range30: npmSeries, trendPct: 10 },
      { name: 'express', registry: 'pypi', week: 10, range30: pypiSeries, trendPct: -10 },
    ]);

    expect(result.portfolioMomentum).toBe(weighted);
    const pypiHealth = result.healthScores.find((score) => score.registry === 'pypi');
    const withOwnMomentum = computeHealthScore('express', 'pypi', pypiSeries, pypiMomentum);
    const withNpmMomentum = computeHealthScore('express', 'pypi', pypiSeries, npmMomentum);
    expect(withOwnMomentum.score).not.toBe(withNpmMomentum.score);
    expect(pypiHealth).toEqual(withOwnMomentum);
  });
});

// ── diversityTrend (inf-FT02): half-window Gini comparison ─────────
//
// Each fixture is a 30-day range30. The diversity trend splits the series
// into a first half (days 0-14) and a last half (days 15-29), sums each
// half per package, then compares the Gini of the first-half totals against
// the Gini of the last-half totals across all packages.
//
//   giniLast - giniFirst < -0.03  → 'improving'  (less concentrated)
//   giniLast - giniFirst >  0.03  → 'declining'  (more concentrated)
//   otherwise                     → 'stable'
//
// Helper: build a 30-day series with a constant value in the first half and
// a (possibly different) constant value in the last half.
function halves(firstVal: number, lastVal: number): number[] {
  return [...new Array(15).fill(firstVal), ...new Array(15).fill(lastVal)];
}

describe('inferPortfolio diversityTrend', () => {
  it("returns 'improving' when concentration clearly drops over the window", () => {
    // First half: one package dominates (high Gini). Last half: all roughly
    // equal (low Gini). Concentration falls → more diverse → 'improving'.
    const leaderboard = [
      { name: 'whale', registry: 'npm', week: 1000, range30: halves(1000, 100), trendPct: 0 },
      { name: 'minnow-1', registry: 'npm', week: 100, range30: halves(1, 100), trendPct: 0 },
      { name: 'minnow-2', registry: 'npm', week: 100, range30: halves(1, 100), trendPct: 0 },
      { name: 'minnow-3', registry: 'npm', week: 100, range30: halves(1, 100), trendPct: 0 },
    ];

    const result = inferPortfolio(leaderboard);
    expect(result.diversityTrend).toBe('improving');
  });

  it("returns 'declining' when concentration clearly rises over the window", () => {
    // First half: all roughly equal (low Gini). Last half: one package
    // dominates (high Gini). Concentration rises → less diverse → 'declining'.
    const leaderboard = [
      { name: 'whale', registry: 'npm', week: 1000, range30: halves(100, 1000), trendPct: 0 },
      { name: 'minnow-1', registry: 'npm', week: 100, range30: halves(100, 1), trendPct: 0 },
      { name: 'minnow-2', registry: 'npm', week: 100, range30: halves(100, 1), trendPct: 0 },
      { name: 'minnow-3', registry: 'npm', week: 100, range30: halves(100, 1), trendPct: 0 },
    ];

    const result = inferPortfolio(leaderboard);
    expect(result.diversityTrend).toBe('declining');
  });

  it("returns 'stable' when concentration is flat across the window", () => {
    // Each package has identical halves; Gini is unchanged → 'stable'.
    const leaderboard = [
      { name: 'pkg-a', registry: 'npm', week: 500, range30: halves(300, 300), trendPct: 0 },
      { name: 'pkg-b', registry: 'npm', week: 500, range30: halves(200, 200), trendPct: 0 },
      { name: 'pkg-c', registry: 'npm', week: 500, range30: halves(100, 100), trendPct: 0 },
    ];

    const result = inferPortfolio(leaderboard);
    expect(result.diversityTrend).toBe('stable');
  });

  it("returns 'stable' for a single package (degenerate, no throw)", () => {
    const leaderboard = [
      { name: 'solo', registry: 'npm', week: 1000, range30: halves(100, 1000), trendPct: 0 },
    ];

    let result;
    expect(() => { result = inferPortfolio(leaderboard); }).not.toThrow();
    expect(result!.diversityTrend).toBe('stable');
  });

  it("returns 'stable' for an empty leaderboard (degenerate, no throw)", () => {
    let result;
    expect(() => { result = inferPortfolio([]); }).not.toThrow();
    expect(result!.diversityTrend).toBe('stable');
  });

  it("returns 'stable' when no package has a usable range30", () => {
    const leaderboard = [
      { name: 'a', registry: 'npm', week: 100, range30: null, trendPct: null },
      { name: 'b', registry: 'pypi', week: 100, range30: shortSeries, trendPct: null },
    ];

    const result = inferPortfolio(leaderboard);
    expect(result.diversityTrend).toBe('stable');
  });

  it("returns 'stable' when every package has all-zero downloads (no NaN)", () => {
    const leaderboard = [
      { name: 'a', registry: 'npm', week: 0, range30: zeroSeries, trendPct: 0 },
      { name: 'b', registry: 'npm', week: 0, range30: zeroSeries, trendPct: 0 },
    ];

    const result = inferPortfolio(leaderboard);
    expect(result.diversityTrend).toBe('stable');
  });
});

describe('computeYearlyProgress', () => {
  const currentYear = new Date().getFullYear();
  const prevYear = currentYear - 1;

  it('computes yearly totals from monthly history', () => {
    const monthlyHistory = {
      [`${currentYear}-01`]: { week: 100, month: 400, total: 5000, lastUpdated: '2026-01-15T00:00:00Z' },
      [`${currentYear}-02`]: { week: 120, month: 480, total: 5480, lastUpdated: '2026-02-15T00:00:00Z' },
      [`${currentYear}-03`]: { week: 150, month: 600, total: 6080, lastUpdated: '2026-03-15T00:00:00Z' },
    };

    const result = computeYearlyProgress('test-pkg', 'npm', monthlyHistory);
    expect(result.name).toBe('test-pkg');
    expect(result.currentYearTotal).toBe(400 + 480 + 600);
    expect(result.projectedYearEnd).toBeGreaterThan(0);
    expect(result.monthlyTotals).toHaveLength(3);
  });

  it('computes YoY growth when previous year data exists', () => {
    const monthlyHistory = {
      [`${prevYear}-01`]: { week: 50, month: 200, total: 200, lastUpdated: '' },
      [`${prevYear}-02`]: { week: 50, month: 200, total: 400, lastUpdated: '' },
      [`${currentYear}-01`]: { week: 100, month: 400, total: 5000, lastUpdated: '' },
      [`${currentYear}-02`]: { week: 120, month: 480, total: 5480, lastUpdated: '' },
    };

    const result = computeYearlyProgress('test-pkg', 'npm', monthlyHistory);
    expect(result.previousYearTotal).toBe(400);
    expect(result.yoyGrowthPct).toBeGreaterThan(0);
  });

  it('compares YoY on shared months when the previous year has all 12', () => {
    const monthlyHistory: Record<string, { week: number; month: number; total: number; lastUpdated: string }> = {};
    for (let month = 1; month <= 12; month++) {
      const key = `${prevYear}-${String(month).padStart(2, '0')}`;
      monthlyHistory[key] = { week: 25, month: 100, total: 100, lastUpdated: '' };
    }
    monthlyHistory[`${currentYear}-01`] = { week: 25, month: 100, total: 100, lastUpdated: '' };
    monthlyHistory[`${currentYear}-02`] = { week: 25, month: 100, total: 200, lastUpdated: '' };

    const result = computeYearlyProgress('flat-pkg', 'npm', monthlyHistory);
    expect(result.previousYearTotal).toBe(1200);
    expect(result.currentYearTotal).toBe(200);
    expect(result.yoyGrowthPct).toBe(0);
  });

  it('returns null YoY when no previous year data', () => {
    const monthlyHistory = {
      [`${currentYear}-01`]: { week: 100, month: 400, total: 5000, lastUpdated: '' },
    };

    const result = computeYearlyProgress('test-pkg', 'npm', monthlyHistory);
    expect(result.previousYearTotal).toBeNull();
    expect(result.yoyGrowthPct).toBeNull();
  });

  it('identifies milestones', () => {
    const monthlyHistory = {
      [`${currentYear}-01`]: { week: 250, month: 1000, total: 5000, lastUpdated: '' },
      [`${currentYear}-02`]: { week: 250, month: 1000, total: 6000, lastUpdated: '' },
    };

    const result = computeYearlyProgress('test-pkg', 'npm', monthlyHistory);
    const crossed500 = result.milestones.find((m) => m.threshold === 500);
    const crossed1000 = result.milestones.find((m) => m.threshold === 1000);
    expect(crossed500?.crossed).toBe(true);
    expect(crossed1000?.crossed).toBe(true);
  });

  it('handles empty history', () => {
    const result = computeYearlyProgress('test-pkg', 'npm', {});
    expect(result.currentYearTotal).toBe(0);
    expect(result.projectedYearEnd).toBe(0);
    expect(result.monthlyTotals).toHaveLength(0);
  });

  it('keeps a zero month instead of substituting weekly downloads', () => {
    const monthlyHistory = {
      [`${currentYear}-01`]: { week: 100, month: 0, total: 0, lastUpdated: '' },
    };
    const result = computeYearlyProgress('test-pkg', 'npm', monthlyHistory);
    expect(result.currentYearTotal).toBe(0);
    expect(result.monthlyTotals[0].downloads).toBe(0);
    expect(result.projectedYearEnd).toBe(0);
  });

  it('projects from the months present, not the calendar position', () => {
    const monthlyHistory = {
      [`${currentYear}-01`]: { week: 10, month: 100, total: 100, lastUpdated: '' },
    };
    const result = computeYearlyProgress('test-pkg', 'npm', monthlyHistory);
    expect(result.currentYearTotal).toBe(100);
    expect(result.projectedYearEnd).toBe(1200);
  });
});

describe('computeHealthScore', () => {
  it('returns high score for growing series', () => {
    const result = computeHealthScore('test', 'npm', growingSeries, 50);
    expect(result.score).toBeGreaterThan(50);
    expect(['A', 'B', 'C']).toContain(result.grade);
  });

  it('returns lower score for declining series than growing', () => {
    const declining = computeHealthScore('test', 'npm', decliningSeries, -50);
    const growing = computeHealthScore('test', 'npm', growingSeries, 50);
    expect(declining.score).toBeLessThan(growing.score);
    expect(declining.components.growth).toBeLessThan(growing.components.growth);
  });

  it('returns F grade for null series', () => {
    const result = computeHealthScore('test', 'npm', null, 0);
    expect(result.grade).toBe('F');
    expect(result.score).toBe(0);
  });

  it('returns F grade for short series', () => {
    const result = computeHealthScore('test', 'npm', shortSeries, 0);
    expect(result.grade).toBe('F');
  });

  it('score is between 0 and 100', () => {
    const scores = [
      computeHealthScore('a', 'npm', growingSeries, 80),
      computeHealthScore('b', 'npm', flatSeries, 0),
      computeHealthScore('c', 'npm', decliningSeries, -80),
      computeHealthScore('d', 'npm', spikeSeries, 10),
    ];
    for (const s of scores) {
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(100);
    }
  });

  it('components sum to score', () => {
    const result = computeHealthScore('test', 'npm', growingSeries, 50);
    const sum = result.components.activity + result.components.consistency + result.components.growth + result.components.stability;
    expect(sum).toBe(result.score);
  });
});

describe('generateActionableAdvice', () => {
  it('generates critical advice for F-grade packages', () => {
    const packages = [
      { name: 'dead-pkg', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: -80 },
    ];
    const healthScores = [
      { name: 'dead-pkg', registry: 'npm', score: 10, grade: 'F' as const, components: { activity: 2, consistency: 3, growth: 2, stability: 3 } },
    ];

    const advice = generateActionableAdvice(packages, healthScores);
    const critical = advice.find((a) => a.severity === 'critical');
    expect(critical).toBeDefined();
    expect(critical!.urgency).toBe('immediate');
  });

  it('generates warning for steep decliners', () => {
    const packages = [
      { name: 'falling-pkg', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: -60 },
    ];
    const healthScores = [
      { name: 'falling-pkg', registry: 'npm', score: 35, grade: 'D' as const, components: { activity: 10, consistency: 10, growth: 5, stability: 10 } },
    ];

    const advice = generateActionableAdvice(packages, healthScores);
    const warning = advice.find((a) => a.severity === 'warning' && a.type === 'attention');
    expect(warning).toBeDefined();
  });

  it('generates success advice for surging packages', () => {
    const packages = [
      { name: 'hot-pkg', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: 70 },
    ];
    const healthScores = [
      { name: 'hot-pkg', registry: 'npm', score: 85, grade: 'A' as const, components: { activity: 22, consistency: 22, growth: 22, stability: 19 } },
    ];

    const advice = generateActionableAdvice(packages, healthScores);
    const success = advice.find((a) => a.severity === 'success');
    expect(success).toBeDefined();
  });

  it('includes concentration risk when gini is high', () => {
    const packages = [
      { name: 'a', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: 0 },
    ];
    const healthScores = [
      { name: 'a', registry: 'npm', score: 50, grade: 'C' as const, components: { activity: 15, consistency: 15, growth: 10, stability: 10 } },
    ];

    const advice = generateActionableAdvice(packages, healthScores, { gini: 0.88 });
    const risk = advice.find((a) => a.type === 'risk' && a.title.includes('concentration'));
    expect(risk).toBeDefined();
  });

  it('sorted by severity (critical first)', () => {
    const packages = [
      { name: 'a', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: -80 },
      { name: 'b', registry: 'npm', forecast7: [], anomalies: [], trendSegments: [], seasonality: null, momentum: 70 },
    ];
    const healthScores = [
      { name: 'a', registry: 'npm', score: 10, grade: 'F' as const, components: { activity: 2, consistency: 3, growth: 2, stability: 3 } },
      { name: 'b', registry: 'npm', score: 85, grade: 'A' as const, components: { activity: 22, consistency: 22, growth: 22, stability: 19 } },
    ];

    const advice = generateActionableAdvice(packages, healthScores);
    expect(advice.length).toBeGreaterThanOrEqual(2);
    const order = { critical: 0, warning: 1, success: 2, info: 3 };
    for (let i = 1; i < advice.length; i++) {
      expect(order[advice[i].severity]).toBeGreaterThanOrEqual(order[advice[i - 1].severity]);
    }
  });
});

// ── Edge-case tests: NaN / Infinity / zero / negative ────────

describe('NaN and Infinity input handling', () => {
  const nanSeries = [NaN, 100, 110, 120, 130, 140, 150, 160, NaN, 170, 180, 190, 200, 210, 220];
  const infSeries = [Infinity, 100, 110, 120, 130, 140, 150, 160, -Infinity, 170, 180, 190, 200, 210, 220];

  it('forecast filters NaN values and still produces results', () => {
    const result = forecast(nanSeries, 7);
    expect(result.length).toBe(7);
    for (const pt of result) {
      expect(Number.isFinite(pt.predicted)).toBe(true);
      expect(Number.isFinite(pt.lower)).toBe(true);
      expect(Number.isFinite(pt.upper)).toBe(true);
    }
  });

  it('forecast filters Infinity values and still produces results', () => {
    const result = forecast(infSeries, 7);
    expect(result.length).toBe(7);
    for (const pt of result) {
      expect(Number.isFinite(pt.predicted)).toBe(true);
    }
  });

  it('detectAnomalies handles NaN in series', () => {
    const result = detectAnomalies(nanSeries);
    for (const a of result) {
      expect(Number.isFinite(a.zscore)).toBe(true);
    }
  });

  it('computeMomentum handles NaN in series', () => {
    const m = computeMomentum(nanSeries);
    expect(Number.isFinite(m)).toBe(true);
  });

  it('segmentTrends handles NaN in series', () => {
    const result = segmentTrends(nanSeries);
    for (const seg of result) {
      expect(Number.isFinite(seg.slope)).toBe(true);
    }
  });

  it('detectSeasonality handles NaN in series', () => {
    const refDate = new Date('2026-03-28T12:00:00Z');
    // NaN filtering may reduce below 14 points, returning null
    const result = detectSeasonality(nanSeries, 15, refDate);
    if (result !== null) {
      expect(result.dayOfWeek).toHaveLength(7);
    }
  });

  it('forecast returns empty for all-NaN series', () => {
    expect(forecast(new Array(30).fill(NaN), 7)).toHaveLength(0);
  });

  it('computeHealthScore returns low grade for zero series', () => {
    const result = computeHealthScore('test', 'npm', zeroSeries, 0);
    // Zero downloads = no activity, but consistency and stability can still score
    expect(['D', 'F']).toContain(result.grade);
    expect(result.score).toBeLessThanOrEqual(39);
    expect(result.components.activity).toBe(0);
  });

  it('computeMomentum returns 0 for zero series (too few after filtering)', () => {
    // zeroSeries is all zeros, but they are finite, so 30 points remain.
    // With 14+ points of zeros, momentum should be 0 or near 0.
    const m = computeMomentum(zeroSeries);
    expect(m).toBe(0);
  });

  it('forecast handles negative values without crashing', () => {
    const negativeSeries = Array.from({ length: 14 }, (_, i) => -100 + i * 5);
    const result = forecast(negativeSeries, 7);
    expect(result.length).toBe(7);
    // predicted should be clamped to >= 0
    for (const pt of result) {
      expect(pt.predicted).toBeGreaterThanOrEqual(0);
    }
  });
});

// ── Numerical correctness tests ─────────────────────────────

describe('numerical correctness', () => {
  it('forecast on a perfectly linear series produces near-exact predictions', () => {
    // y = 10 + 5*x for x=0..13
    const linearSeries = Array.from({ length: 14 }, (_, i) => 10 + 5 * i);
    const result = forecast(linearSeries, 3);
    expect(result.length).toBe(3);
    // After 14 points (x=0..13), next predictions should be near x=14,15,16 -> 80,85,90
    expect(result[0].predicted).toBeGreaterThanOrEqual(75);
    expect(result[0].predicted).toBeLessThanOrEqual(85);
  });

  it('detectAnomalies correctly identifies an obvious outlier', () => {
    // Base series with enough noise so sample stddev > 1 (avoids the s < 1 skip),
    // then a massive spike at position 20
    const series = Array.from({ length: 25 }, (_, i) => {
      if (i === 20) return 500;
      return 100 + (i % 5) * 2; // values cycle: 100, 102, 104, 106, 108
    });
    const anomalies = detectAnomalies(series, 2.0);
    const spike = anomalies.find((a) => a.day === 20);
    expect(spike).toBeDefined();
    expect(spike!.type).toBe('spike');
    expect(spike!.value).toBe(500);
  });

  it('computeMomentum for a steadily doubling series is strongly positive', () => {
    // last14: each day doubles from prev
    const doublingTail = Array.from({ length: 14 }, (_, i) => 10 + i * 20);
    const m = computeMomentum(doublingTail);
    expect(m).toBeGreaterThan(30);
  });

  it('segmentTrends keeps only the last 1000 points of a longer series', () => {
    const sentinel = -1_000_000;
    const long = [sentinel, ...Array.from({ length: 1000 }, (_, i) => i + 1)];
    expect(long).toHaveLength(1001);
    const segments = segmentTrends(long, 5);
    expect(segments).toHaveLength(1);
    expect(segments[0].start).toBe(0);
    expect(segments[0].end).toBe(999);
    expect(segments[0].slope).toBe(1);
    expect(segments[0].magnitude).toBe(999);
  });

  it('segmentTrends correctly labels a perfectly flat series as flat', () => {
    const flat = new Array(15).fill(100);
    const segments = segmentTrends(flat);
    expect(segments.length).toBeGreaterThan(0);
    for (const seg of segments) {
      expect(seg.direction).toBe('flat');
      expect(seg.slope).toBe(0);
    }
  });

  it('segmentTrends matches reference linear-regression segmentation', () => {
    function refSlope(ys: number[]): number {
      const n = ys.length;
      if (n < 2) return 0;
      let maxAbs = 0;
      for (const y of ys) {
        const a = Math.abs(y);
        if (a > maxAbs) maxAbs = a;
      }
      const scale = maxAbs > 0 ? maxAbs : 1;
      let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
      for (let i = 0; i < n; i++) {
        const sy = ys[i] / scale;
        sumX += i;
        sumY += sy;
        sumXY += i * sy;
        sumX2 += i * i;
      }
      const denom = n * sumX2 - sumX * sumX;
      if (denom === 0) return 0;
      const slope = ((n * sumXY - sumX * sumY) / denom) * scale;
      return Number.isFinite(slope) ? slope : 0;
    }

    function refSegmentTrends(input: number[], minLen = 5) {
      const s = input.filter((v) => Number.isFinite(v));
      if (s.length < minLen) return [];
      const series = s.length > 1000 ? s.slice(-1000) : s;
      const out = [];
      let segStart = 0;
      while (segStart < series.length - minLen + 1) {
        let bestEnd = segStart + minLen - 1;
        const initSlope = refSlope(series.slice(segStart, segStart + minLen));
        const initDir = initSlope > 0.5 ? 'up' : initSlope < -0.5 ? 'down' : 'flat';
        for (let end = segStart + minLen; end < series.length; end++) {
          const sl = refSlope(series.slice(segStart, end + 1));
          const dir = sl > 0.5 ? 'up' : sl < -0.5 ? 'down' : 'flat';
          if (dir !== initDir) break;
          bestEnd = end;
        }
        const finalSlope = refSlope(series.slice(segStart, bestEnd + 1));
        const dir = finalSlope > 0.5 ? 'up' : finalSlope < -0.5 ? 'down' : 'flat';
        const rounded = Math.round(finalSlope * 10) / 10;
        const mag = series[bestEnd] - series[segStart];
        out.push({
          start: segStart,
          end: bestEnd,
          direction: dir,
          slope: Number.isFinite(rounded) ? rounded : finalSlope,
          magnitude: Number.isFinite(mag) ? Math.round(mag) : 0,
        });
        segStart = bestEnd + 1;
      }
      return out;
    }

    const wave = [
      ...Array.from({ length: 20 }, (_, i) => 50 + i * 4),
      ...Array.from({ length: 20 }, () => 130),
      ...Array.from({ length: 20 }, (_, i) => 130 - i * 5),
      ...Array.from({ length: 15 }, (_, i) => 30 + (i % 3) * 10),
    ];
    expect(segmentTrends(wave)).toEqual(refSegmentTrends(wave));
    expect(segmentTrends(growingSeries)).toEqual(refSegmentTrends(growingSeries));
    expect(segmentTrends(decliningSeries)).toEqual(refSegmentTrends(decliningSeries));
    expect(segmentTrends(spikeSeries)).toEqual(refSegmentTrends(spikeSeries));
  });

  it('segmentTrends stays finite on extreme 1e308 / -1e308 inputs', () => {
    const extreme = [
      1e308, -1e308, 1e308, -1e308, 1e308,
      -1e308, 1e308, -1e308, 0, 1e308,
      1e308, 1e308, -1e308, -1e308, 1e308,
    ];
    const segments = segmentTrends(extreme);
    expect(segments.length).toBeGreaterThan(0);
    for (const seg of segments) {
      expect(Number.isFinite(seg.slope)).toBe(true);
      expect(Number.isFinite(seg.magnitude)).toBe(true);
      expect(['up', 'down', 'flat']).toContain(seg.direction);
    }
  });

  it('inferPortfolio preserves 2-6 point diversityTrend and single-pass healthScores parity', () => {
    const shortA = [10_000, 1];
    const shortB = [1, 3_000];
    const shortC = [1, 3_000];
    const shortD = [1, 3_000];
    const res = inferPortfolio([
      { name: 'a', registry: 'npm', week: 100, range30: shortA },
      { name: 'b', registry: 'npm', week: 100, range30: shortB },
      { name: 'c', registry: 'pypi', week: 100, range30: shortC },
      { name: 'd', registry: 'pypi', week: 100, range30: shortD },
      { name: 'spike-pkg', registry: 'npm', week: 500, range30: spikeSeries },
    ]);

    // 2-6 point rows still participate in diversityTrend, while getting no package inference.
    expect(res.diversityTrend).toBe('improving');
    expect(res.packages[0].forecast7).toEqual([]);
    expect(res.packages[0].momentum).toBe(0);

    // Health score stability matches standalone computeHealthScore (single-pass >=2.5 zscore tracking).
    const expectedSpikeHealth = computeHealthScore('spike-pkg', 'npm', spikeSeries, res.packages[4].momentum);
    expect(res.healthScores[4]).toEqual(expectedSpikeHealth);
  });
});

describe('coverage of milestone and growth advice', () => {
  it('flags a forecast that sits on a weekly download milestone', () => {
    const forecast7 = Array.from({ length: 7 }, (_, i) => ({
      day: i + 1,
      predicted: 150,
      lower: 100,
      upper: 200,
    }));
    const advice = generateActionableAdvice(
      [{
        name: 'almost-1k',
        registry: 'npm',
        forecast7,
        anomalies: [],
        trendSegments: [],
        seasonality: null,
        momentum: 10,
      }],
      [{
        name: 'almost-1k',
        registry: 'npm',
        score: 70,
        grade: 'B',
        components: { activity: 20, consistency: 20, growth: 15, stability: 15 },
      }],
    );
    expect(advice.some((item) => item.type === 'milestone')).toBe(true);
  });

  it('recommends packages whose forecast grows more than 20%', () => {
    const forecast7 = Array.from({ length: 7 }, (_, i) => ({
      day: i + 1,
      predicted: 100 + i * 8,
      lower: 80,
      upper: 200,
    }));
    const recs = generateRecommendations([{
      name: 'riser',
      registry: 'npm',
      forecast7,
      anomalies: [],
      trendSegments: [],
      seasonality: null,
      momentum: 0,
    }]);
    expect(recs.some((item) => item.type === 'growth')).toBe(true);
  });
});
