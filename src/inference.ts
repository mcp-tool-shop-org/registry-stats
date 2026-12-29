/**
 * AI Inference Module — statistical forecasting, anomaly detection, and recommendations.
 *
 * Zero dependencies. Pure math on time-series data arrays.
 * Designed to run at build-time in the fetch-stats pipeline.
 */

// ── Types ────────────────────────────────────────────────────

export interface ForecastPoint {
  day: number;       // offset from end of series (1 = tomorrow)
  predicted: number; // forecasted downloads
  lower: number;     // 80% confidence lower bound
  upper: number;     // 80% confidence upper bound
}

export interface Anomaly {
  day: number;       // index into the original series
  value: number;     // actual value
  expected: number;  // what the model expected
  zscore: number;    // how many std devs away
  type: 'spike' | 'drop';
}

export interface TrendSegment {
  start: number;     // day index
  end: number;       // day index
  direction: 'up' | 'down' | 'flat';
  slope: number;     // daily change
  magnitude: number; // total change over segment
}

export interface Recommendation {
  type: 'growth' | 'risk' | 'opportunity' | 'attention';
  priority: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  metric?: string;
}

export interface MonthlyAggregate {
  week: number;
  month: number;
  total: number;
  lastUpdated: string;
}

export interface YearlyProgress {
  name: string;
  registry: string;
  currentYearTotal: number;
  previousYearTotal: number | null;
  yoyGrowthPct: number | null;
  projectedYearEnd: number;
  monthlyTotals: Array<{ month: string; downloads: number }>;
  bestMonth: { month: string; downloads: number } | null;
  milestones: Array<{ threshold: number; crossed: boolean; crossedAt?: string }>;
}

export interface PackageHealthScore {
  name: string;
  registry: string;
  score: number;        // 0-100
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  components: {
    activity: number;      // 0-25: has recent downloads
    consistency: number;   // 0-25: low variance in daily downloads
    growth: number;        // 0-25: positive trend
    stability: number;     // 0-25: no anomalies / drops
  };
}

export interface ActionableAdvice {
  type: 'growth' | 'risk' | 'opportunity' | 'attention' | 'milestone';
  severity: 'critical' | 'warning' | 'info' | 'success';
  urgency: 'immediate' | 'this-week' | 'this-month' | 'informational';
  title: string;
  detail: string;
  action: string;        // specific step to take
  metric?: string;
  packages?: string[];   // affected packages
}

export interface PackageInference {
  name: string;
  registry: string;
  forecast7: ForecastPoint[];
  anomalies: Anomaly[];
  trendSegments: TrendSegment[];
  seasonality: { dayOfWeek: number[]; peakDay: string } | null;
  momentum: number;  // -100 to +100 composite score
}

export interface PortfolioInference {
  packages: PackageInference[];
  recommendations: Recommendation[];
  forecastTotal7: number[];         // aggregate predicted daily for next 7 days
  riskScore: number;                // 0-100 portfolio risk
  diversityTrend: 'improving' | 'stable' | 'declining';
  portfolioMomentum: number;        // -100 to +100
  healthScores: PackageHealthScore[];
  actionableAdvice: ActionableAdvice[];
}

// ── Helpers ──────────────────────────────────────────────────

/** Filter out NaN and Infinity values from an array. */
function sanitize(arr: number[]): number[] {
  return arr.filter((v) => Number.isFinite(v));
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let maxAbs = 0;
  for (const v of arr) {
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs === 0) return 0;
  let scaledSum = 0;
  for (const v of arr) scaledSum += v / maxAbs;
  return (scaledSum / arr.length) * maxAbs;
}

/**
 * Sample standard deviation using Bessel's correction (n-1 denominator).
 * For small windows of 7-14 data points, population stddev (n) underestimates
 * variance by 7-14%. Sample stddev is the correct choice here.
 */
function stddev(arr: number[]): number {
  if (arr.length < 2) return 0;
  let maxAbs = 0;
  for (const v of arr) {
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs === 0) return 0;
  const scaled = arr.map((v) => v / maxAbs);
  const m = mean(scaled);
  const variance = scaled.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1);
  const res = Math.sqrt(variance) * maxAbs;
  return Number.isFinite(res) ? res : Number.MAX_VALUE;
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Gini coefficient of a non-negative distribution (concentration measure;
 * 0 = perfectly equal, →1 = fully concentrated). Uses the sorted-rank form
 * `Σ (2(i+1) - n - 1)·x_i / (n · Σx)`, matching the reference computation in
 * site/scripts/fetch-stats.mjs so the point-in-time number stays consistent in
 * spirit. Guards: fewer than 2 values or a zero sum → 0 (never NaN).
 */
function gini(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  let maxAbs = 0;
  for (const x of values) {
    const a = Math.abs(x);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs === 0) return 0;
  const sorted = [...values].map((x) => x / maxAbs).sort((a, b) => a - b);
  const total = sorted.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(total) || total <= 0) return 0;
  let numerator = 0;
  sorted.forEach((x, i) => { numerator += (2 * (i + 1) - n - 1) * x; });
  const result = numerator / (n * total);
  return Number.isFinite(result) ? result : 0;
}

/** Simple linear regression: returns { slope, intercept, r2 } */
function linearRegression(ys: number[]): { slope: number; intercept: number; r2: number } {
  const n = ys.length;
  if (n < 2) return { slope: 0, intercept: ys[0] ?? 0, r2: 0 };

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
  if (denom === 0) return { slope: 0, intercept: (sumY / n) * scale, r2: 0 };

  const scaledSlope = (n * sumXY - sumX * sumY) / denom;
  const scaledIntercept = (sumY - scaledSlope * sumX) / n;

  // R² coefficient of determination (scale-invariant)
  const meanY = sumY / n;
  let ssTot = 0, ssRes = 0;
  for (let i = 0; i < n; i++) {
    const sy = ys[i] / scale;
    ssTot += (sy - meanY) ** 2;
    ssRes += (sy - (scaledIntercept + scaledSlope * i)) ** 2;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  const slope = scaledSlope * scale;
  const intercept = scaledIntercept * scale;

  return {
    slope: Number.isFinite(slope) ? slope : 0,
    intercept: Number.isFinite(intercept) ? intercept : 0,
    r2: Number.isFinite(r2) ? r2 : 0,
  };
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ── Core Algorithms ──────────────────────────────────────────

/**
 * Forecast next N days using weighted linear regression on recent data.
 * Uses the last 14 days with exponential weighting (recent days matter more).
 * Returns predictions with 80% confidence intervals.
 *
 * @remarks
 * - Requires at least 7 data points; returns empty array otherwise.
 * - NaN/Infinity values in the input are filtered before processing.
 * - Confidence intervals use a uniform-variance approximation for the x-spread
 *   (see inline comment) and an approximate DoF correction for weighted RSE.
 *   Both are adequate for windows of 7-14 points but not for long series.
 */
function forecastClean(series: number[], days = 7): ForecastPoint[] {
  if (series.length < 7 || !Number.isFinite(days) || days <= 0) return [];

  // Use last 14 days (or all if fewer)
  const window = series.slice(-Math.min(14, series.length));
  const n = window.length;
  let maxAbs = 0;
  for (const v of window) {
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
  }
  const scale = maxAbs > 0 ? maxAbs : 1;
  const scaledWindow = window.map((v) => v / scale);

  // Weighted linear regression — exponential decay weights
  const weights = scaledWindow.map((_, i) => Math.exp(0.1 * (i - n + 1)));
  const totalW = weights.reduce((a, b) => a + b, 0);

  let wSumX = 0, wSumY = 0, wSumXY = 0, wSumX2 = 0;
  for (let i = 0; i < n; i++) {
    const w = weights[i];
    wSumX += w * i;
    wSumY += w * scaledWindow[i];
    wSumXY += w * i * scaledWindow[i];
    wSumX2 += w * i * i;
  }

  const denom = totalW * wSumX2 - wSumX * wSumX;
  let slope: number, intercept: number;
  if (Math.abs(denom) < 1e-10) {
    slope = 0;
    intercept = wSumY / totalW;
  } else {
    slope = (totalW * wSumXY - wSumX * wSumY) / denom;
    intercept = (wSumY - slope * wSumX) / totalW;
  }

  // Residual standard error for confidence intervals (computed in scaled space to avoid overflow).
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    ssRes += weights[i] * (scaledWindow[i] - (intercept + slope * i)) ** 2;
  }
  const rse = Math.sqrt(ssRes / Math.max(1, totalW - 2)) * scale;

  // 80% confidence: z ≈ 1.28
  const z80 = 1.28;

  const results: ForecastPoint[] = [];
  for (let d = 1; d <= days; d++) {
    const x = n - 1 + d;
    const rawPredicted = (intercept + slope * x) * scale;
    const predicted = Number.isFinite(rawPredicted) ? Math.max(0, Math.round(rawPredicted)) : 0;
    const rawMargin = z80 * rse * Math.sqrt(1 + 1 / n + ((x - n / 2) ** 2) / (n * n / 12));
    const margin = Number.isFinite(rawMargin) ? Math.round(rawMargin) : 0;
    const upper = Number.isFinite(predicted + margin) ? predicted + margin : predicted;
    results.push({
      day: d,
      predicted,
      lower: Math.max(0, predicted - margin),
      upper,
    });
  }

  return results;
}

export function forecast(series: number[], days = 7): ForecastPoint[] {
  return forecastClean(sanitize(series), days);
}
/**
 * Detect anomalies using adaptive z-score with rolling baseline.
 * More sophisticated than simple global z-score — uses a 14-day rolling
 * window so seasonal patterns don't trigger false positives.
 *
 * @remarks
 * - Requires at least 7 data points; returns empty array otherwise.
 * - NaN/Infinity values are filtered before processing.
 * - Uses sample stddev (n-1) for z-score computation.
 */
function detectAnomaliesClean(series: number[], threshold = 2.0): { anomalies: Anomaly[]; severeCount: number } {
  if (series.length < 7) return { anomalies: [], severeCount: 0 };

  const anomalies: Anomaly[] = [];
  let severeCount = 0;
  const windowSize = Math.min(14, Math.floor(series.length * 0.7));

  for (let i = windowSize; i < series.length; i++) {
    const window = series.slice(i - windowSize, i);
    const m = mean(window);
    const s = stddev(window);

    if (s < 1) continue; // skip if basically no variance

    const zscore = (series[i] - m) / s;
    if (!Number.isFinite(zscore)) continue;
    const absZ = Math.abs(zscore);
    if (absZ >= 2.5) severeCount++;
    if (absZ >= threshold) {
      const roundedZ = Math.round(zscore * 10) / 10;
      anomalies.push({
        day: i,
        value: series[i],
        expected: Number.isFinite(m) ? Math.round(m) : 0,
        zscore: Number.isFinite(roundedZ) ? roundedZ : zscore,
        type: zscore > 0 ? 'spike' : 'drop',
      });
    }
  }

  return { anomalies, severeCount };
}

export function detectAnomalies(series: number[], threshold = 2.0): Anomaly[] {
  return detectAnomaliesClean(sanitize(series), threshold).anomalies;
}

/**
 * Segment a time series into directional trend segments.
 * Uses incremental scaled sums for O(n) piecewise linear segmentation.
 *
 * @remarks
 * - NaN/Infinity values are filtered before processing.
 * - Input is capped at the last 1000 elements as a safety guard.
 */
function segmentTrendsClean(series: number[], minSegmentLength = 5): TrendSegment[] {
  if (series.length < minSegmentLength) return [];

  // Cap input length to bound work on unexpectedly large series
  if (series.length > 1000) {
    series = series.slice(-1000);
  }

  const segments: TrendSegment[] = [];
  let segStart = 0;

  while (segStart < series.length - minSegmentLength + 1) {
    let scale = 0;
    let sumY = 0;
    let sumXY = 0;

    // Seed running scaled sums with the minimum segment window
    for (let i = 0; i < minSegmentLength; i++) {
      const v = series[segStart + i];
      const absV = Math.abs(v);
      if (absV > scale) {
        if (scale > 0) {
          const ratio = scale / absV;
          sumY *= ratio;
          sumXY *= ratio;
        }
        scale = absV;
      }
      if (scale > 0) {
        const sy = v / scale;
        sumY += sy;
        sumXY += i * sy;
      }
    }

    const slopeAt = (n: number): number => {
      if (n < 2 || scale === 0) return 0;
      const sumX = (n * (n - 1)) / 2;
      const sumX2 = ((n - 1) * n * (2 * n - 1)) / 6;
      const denom = n * sumX2 - sumX * sumX;
      if (denom === 0) return 0;
      const slope = ((n * sumXY - sumX * sumY) / denom) * scale;
      return Number.isFinite(slope) ? slope : 0;
    };

    // Find the longest consistent-direction segment
    let bestEnd = segStart + minSegmentLength - 1;
    let bestSlope = slopeAt(minSegmentLength);
    const initialDir = bestSlope > 0.5 ? 'up' : bestSlope < -0.5 ? 'down' : 'flat';

    for (let end = segStart + minSegmentLength; end < series.length; end++) {
      const i = end - segStart;
      const v = series[end];
      const absV = Math.abs(v);
      if (absV > scale) {
        if (scale > 0) {
          const ratio = scale / absV;
          sumY *= ratio;
          sumXY *= ratio;
        }
        scale = absV;
      }
      if (scale > 0) {
        const sy = v / scale;
        sumY += sy;
        sumXY += i * sy;
      }

      const slope = slopeAt(i + 1);
      const dir = slope > 0.5 ? 'up' : slope < -0.5 ? 'down' : 'flat';
      if (dir !== initialDir) break;
      bestEnd = end;
      bestSlope = slope;
    }

    const roundedSlope = Math.round(bestSlope * 10) / 10;
    const rawMagnitude = series[bestEnd] - series[segStart];

    segments.push({
      start: segStart,
      end: bestEnd,
      direction: initialDir,
      slope: Number.isFinite(roundedSlope) ? roundedSlope : bestSlope,
      magnitude: Number.isFinite(rawMagnitude) ? Math.round(rawMagnitude) : 0,
    });

    segStart = bestEnd + 1;
  }

  return segments;
}

export function segmentTrends(series: number[], minSegmentLength = 5): TrendSegment[] {
  return segmentTrendsClean(sanitize(series), minSegmentLength);
}

/**
 * Detect day-of-week seasonality patterns.
 * Requires at least 14 days of data to identify weekly cycles.
 *
 * @param startDaysAgo - Deprecated/ignored for date alignment. The series is
 *   always anchored so that its NEWEST element (last index) maps to
 *   `referenceDate` (offset 0 = today), matching how callers build `range30`
 *   via `slice(-30)` ending today. Retained for backward-compatible call sites.
 * @param referenceDate - Optional fixed date for day-of-week calculation.
 *   Defaults to `new Date()`. Inject a fixed date for deterministic testing.
 * @remarks
 * - NaN/Infinity values are filtered before processing.
 */
function detectSeasonalityClean(series: number[], _startDaysAgo?: number, referenceDate?: Date): { dayOfWeek: number[]; peakDay: string } | null {
  if (series.length < 14) return null;

  // Group by day of week. Anchor the NEWEST element (last index) to
  // `today` (offset 0), so labels align with a slice(-30) ending today.
  const buckets: number[][] = [[], [], [], [], [], [], []];
  const today = referenceDate ?? new Date();

  for (let i = 0; i < series.length; i++) {
    const date = new Date(today);
    date.setDate(date.getDate() - (series.length - 1 - i));
    const dow = date.getDay();
    buckets[dow].push(series[i]);
  }

  const dayAvgs = buckets.map((b) => Math.round(mean(b)));
  const overallMean = mean(dayAvgs);

  // Check if there's meaningful variation (>15% between peak and trough)
  const maxAvg = Math.max(...dayAvgs);
  const minAvg = Math.min(...dayAvgs);
  if (overallMean < 1 || (maxAvg - minAvg) / overallMean < 0.15) return null;

  const peakIdx = dayAvgs.indexOf(maxAvg);

  return {
    dayOfWeek: dayAvgs,
    peakDay: DAY_NAMES[peakIdx],
  };
}

export function detectSeasonality(series: number[], _startDaysAgo?: number, referenceDate?: Date): { dayOfWeek: number[]; peakDay: string } | null {
  return detectSeasonalityClean(sanitize(series), _startDaysAgo, referenceDate);
}

/**
 * Compute a composite momentum score (-100 to +100).
 * Combines: short-term trend, acceleration, volume, and consistency.
 *
 * @remarks
 * - Requires at least 14 data points; returns 0 otherwise.
 * - NaN/Infinity values are filtered before processing.
 */
function computeMomentumClean(series: number[]): number {
  if (series.length < 14) return 0;

  const last7 = series.slice(-7);
  const prev7 = series.slice(-14, -7);

  const last7Sum = last7.reduce((a, b) => a + b, 0);
  const prev7Sum = prev7.reduce((a, b) => a + b, 0);

  // 1. Direction score (-40 to +40) — weighted % change with damping
  const dampK = 10;
  const dirScore = prev7Sum > dampK
    ? Math.max(-40, Math.min(40, ((last7Sum - prev7Sum) / Math.sqrt(prev7Sum + dampK)) * 4))
    : last7Sum > 0 ? 20 : 0;

  // 2. Acceleration score (-20 to +20) — is the trend accelerating?
  const { slope: recentSlope } = linearRegression(last7);
  const { slope: prevSlope } = linearRegression(prev7);
  const accelScore = Math.max(-20, Math.min(20, (recentSlope - prevSlope) * 2));

  // 3. Consistency score (0 to +20) — low variance = high consistency
  const m7 = mean(last7);
  const s7 = stddev(last7);
  const cv = last7Sum > 0 && m7 > 0 && Number.isFinite(s7) ? s7 / m7 : 1;
  const consistencyScore = Number.isFinite(cv) ? Math.max(0, 20 - cv * 20) : 0;

  // 4. Volume score (0 to +20) — log scale reward for non-trivial volume
  const volumeScore = last7Sum > 0
    ? (Number.isFinite(last7Sum) ? Math.min(20, Math.log10(last7Sum + 1) * 5) : 20)
    : 0;

  const rawDir = Number.isFinite(dirScore) ? dirScore : 0;
  const rawAccel = Number.isFinite(accelScore) ? accelScore : 0;
  return Math.round(Math.max(-100, Math.min(100, rawDir + rawAccel + consistencyScore + volumeScore)));
}

export function computeMomentum(series: number[]): number {
  return computeMomentumClean(sanitize(series));
}

// ── Yearly Progress ──────────────────────────────────────────

const MILESTONE_THRESHOLDS = [100, 500, 1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];

/**
 * Compute yearly progress for a package given its monthly history.
 * `monthlyHistory` maps month keys ("2026-01") to MonthlyAggregate.
 */
export function computeYearlyProgress(
  name: string,
  registry: string,
  monthlyHistory: Record<string, MonthlyAggregate>,
): YearlyProgress {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth(); // 0-indexed
  const prevYear = currentYear - 1;

  // Gather monthly totals for current and previous year
  const currentMonths: Array<{ month: string; downloads: number }> = [];
  const prevMonths: Array<{ month: string; downloads: number }> = [];

  for (const [monthKey, agg] of Object.entries(monthlyHistory)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey) || !agg || typeof agg !== 'object') continue;
    const [yearStr] = monthKey.split('-');
    const year = parseInt(yearStr, 10);
    // A real zero month is zero. Fall back to week*4 only when month is missing.
    const rawDl = Number.isFinite(agg.month) ? agg.month : (Number.isFinite(agg.week) ? agg.week * 4 : 0);
    const dl = Number.isFinite(rawDl) ? Math.max(0, rawDl) : 0;

    if (year === currentYear) {
      currentMonths.push({ month: monthKey, downloads: dl });
    } else if (year === prevYear) {
      prevMonths.push({ month: monthKey, downloads: dl });
    }
  }

  currentMonths.sort((a, b) => a.month.localeCompare(b.month));
  prevMonths.sort((a, b) => a.month.localeCompare(b.month));

  const currentYearTotal = Number.isFinite(currentMonths.reduce((s, m) => s + m.downloads, 0))
    ? currentMonths.reduce((s, m) => s + m.downloads, 0)
    : Number.MAX_VALUE;
  const rawPrevTotal = prevMonths.length > 0 ? prevMonths.reduce((s, m) => s + m.downloads, 0) : null;
  const previousYearTotal = rawPrevTotal === null ? null : (Number.isFinite(rawPrevTotal) ? rawPrevTotal : Number.MAX_VALUE);

  // YoY compares the same months. February must not be divided by all of last year.
  const currentMonthKeys = new Set(currentMonths.map((m) => m.month.slice(5)));
  const comparablePrev = prevMonths.filter((m) => currentMonthKeys.has(m.month.slice(5)));
  const comparableCurrent = currentMonths.filter((m) =>
    comparablePrev.some((prev) => prev.month.slice(5) === m.month.slice(5)),
  );
  const comparablePrevTotal = comparablePrev.reduce((s, m) => s + m.downloads, 0);
  const comparableCurrentTotal = comparableCurrent.reduce((s, m) => s + m.downloads, 0);
  const rawYoy = comparablePrev.length > 0 && Number.isFinite(comparablePrevTotal) && comparablePrevTotal > 0 && Number.isFinite(comparableCurrentTotal)
    ? ((comparableCurrentTotal - comparablePrevTotal) / comparablePrevTotal) * 100
    : null;
  const yoyGrowthPct = rawYoy !== null && Number.isFinite(rawYoy) ? rawYoy : null;

  // Project from months that have already started and are actually in the history.
  // A January-only series in October is one month of evidence, not ten.
  const lastElapsedMonth = currentMonth + 1;
  const elapsedMonths = currentMonths.filter((m) => {
    const n = parseInt(m.month.slice(5), 10);
    return n >= 1 && n <= lastElapsedMonth;
  });
  const elapsedTotal = elapsedMonths.reduce((s, m) => s + m.downloads, 0);
  const monthlyRate = elapsedMonths.length > 0 ? elapsedTotal / elapsedMonths.length : 0;
  const rawProjected = Math.round(monthlyRate * 12);
  const projectedYearEnd = Number.isFinite(rawProjected) ? rawProjected : 0;

  // Best month
  const bestMonth = currentMonths.length > 0
    ? currentMonths.reduce((best, m) => m.downloads > best.downloads ? m : best)
    : null;

  // Milestones
  const milestones = MILESTONE_THRESHOLDS
    .filter((t) => t <= projectedYearEnd * 2) // only show relevant ones
    .map((threshold) => {
      const crossed = currentYearTotal >= threshold;
      const crossedAt = crossed
        ? currentMonths.find((_, idx) => {
            const running = currentMonths.slice(0, idx + 1).reduce((s, m) => s + m.downloads, 0);
            return running >= threshold;
          })?.month
        : undefined;
      return { threshold, crossed, ...(crossedAt ? { crossedAt } : {}) };
    });

  const roundedYoy = yoyGrowthPct !== null ? Math.round(yoyGrowthPct * 10) / 10 : null;
  const safeYoyGrowthPct = roundedYoy !== null && Number.isFinite(roundedYoy) ? roundedYoy : null;

  return {
    name,
    registry,
    currentYearTotal,
    previousYearTotal,
    yoyGrowthPct: safeYoyGrowthPct,
    projectedYearEnd,
    monthlyTotals: currentMonths,
    bestMonth,
    milestones,
  };
}

// ── Health Score ──────────────────────────────────────────────

/**
 * Compute a health score (0-100) for a package based on its 30-day series.
 * Grade scale: A (80-100), B (60-79), C (40-59), D (20-39), F (0-19).
 */
function computeHealthScoreClean(
  name: string,
  registry: string,
  clean: number[] | null,
  momentum: number,
  severeAnomalyCount?: number,
): PackageHealthScore {
  const empty: PackageHealthScore = {
    name, registry, score: 0, grade: 'F',
    components: { activity: 0, consistency: 0, growth: 0, stability: 0 },
  };

  if (!clean || clean.length < 7) return empty;

  // Activity (0-25): does the package have meaningful downloads?
  const last7SumRaw = clean.slice(-7).reduce((a, b) => a + Math.max(0, b), 0);
  const last7Sum = Number.isFinite(last7SumRaw) ? Math.max(0, last7SumRaw) : Number.MAX_VALUE;
  const activity = last7Sum === Number.MAX_VALUE
    ? 25
    : Math.min(25, Math.max(0, Math.round(Math.log10(last7Sum + 1) * 7)));

  // Consistency (0-25): low coefficient of variation = consistent
  const last14 = clean.slice(-14);
  const m = mean(last14);
  const s = stddev(last14);
  const cv = m > 0 && Number.isFinite(s) ? s / m : 1;
  const consistency = Number.isFinite(cv) ? Math.min(25, Math.round(Math.max(0, 25 - cv * 25))) : 0;

  // Growth (0-25): based on momentum score (map -100..100 to 0..25)
  const safeMomentum = Number.isFinite(momentum) ? momentum : 0;
  const growth = Math.round(Math.max(0, Math.min(25, (safeMomentum + 100) / 8)));

  // Stability (0-25): fewer anomalies = more stable
  const anomalyCount = severeAnomalyCount ?? detectAnomaliesClean(clean, 2.5).severeCount;
  const anomalyPenalty = Math.min(25, anomalyCount * 8);
  const stability = Math.max(0, 25 - anomalyPenalty);

  const score = activity + consistency + growth + stability;
  const grade: 'A' | 'B' | 'C' | 'D' | 'F' =
    score >= 80 ? 'A' : score >= 60 ? 'B' : score >= 40 ? 'C' : score >= 20 ? 'D' : 'F';

  return {
    name, registry, score, grade,
    components: { activity, consistency, growth, stability },
  };
}

export function computeHealthScore(
  name: string,
  registry: string,
  series: number[] | null,
  momentum: number,
): PackageHealthScore {
  return computeHealthScoreClean(name, registry, series ? sanitize(series) : null, momentum);
}

// ── Actionable Advice ────────────────────────────────────────

/**
 * Generate specific, actionable advice with severity and urgency levels.
 * More detailed than `generateRecommendations` — includes concrete steps.
 */
export function generateActionableAdvice(
  packages: PackageInference[],
  healthScores: PackageHealthScore[],
  opts: { gini?: number; npmPct?: number; totalWeekly?: number } = {},
): ActionableAdvice[] {
  const advice: ActionableAdvice[] = [];

  // 1. Critical: packages with F health grade
  const failing = healthScores.filter((h) => h.grade === 'F');
  if (failing.length > 0) {
    advice.push({
      type: 'attention',
      severity: 'critical',
      urgency: 'immediate',
      title: `${failing.length} package${failing.length > 1 ? 's' : ''} in critical health`,
      detail: `${failing.map((h) => h.name).slice(0, 5).join(', ')} scored below 20/100.`,
      action: 'Review these packages for broken installs, outdated dependencies, or missing documentation. Consider archiving if no longer maintained.',
      packages: failing.map((h) => h.name),
    });
  }

  // 2. Warning: steep decliners (momentum < -50)
  const steepDecline = packages.filter((p) => p.momentum < -50);
  if (steepDecline.length > 0) {
    advice.push({
      type: 'attention',
      severity: 'warning',
      urgency: 'this-week',
      title: `${steepDecline.length} package${steepDecline.length > 1 ? 's' : ''} in rapid decline`,
      detail: `${steepDecline.map((p) => p.name).slice(0, 3).join(', ')} lost significant download momentum.`,
      action: 'Check for competing packages, broken releases, or ecosystem changes. Push a patch release or announcement.',
      packages: steepDecline.map((p) => p.name),
    });
  }

  // 3. Concentration risk
  if (opts.gini !== undefined && opts.gini > 0.7) {
    advice.push({
      type: 'risk',
      severity: opts.gini > 0.85 ? 'warning' : 'info',
      urgency: 'this-month',
      title: 'Portfolio concentration risk',
      detail: `Gini coefficient ${opts.gini.toFixed(2)} — downloads are concentrated in a few packages.`,
      action: 'Promote underperforming packages in README badges, blog posts, and release notes of popular packages.',
      metric: `Gini: ${opts.gini.toFixed(2)}`,
    });
  }

  // 4. Registry dependency
  if (opts.npmPct !== undefined && opts.npmPct > 75) {
    advice.push({
      type: 'risk',
      severity: 'info',
      urgency: 'this-month',
      title: `${opts.npmPct}% of traffic from npm`,
      detail: 'Single-registry dependency increases blast radius if npm has outages or policy changes.',
      action: 'Cross-publish key packages to PyPI (via wrapper) or NuGet. Add install instructions for all registries in READMEs.',
      metric: `npm share: ${opts.npmPct}%`,
    });
  }

  // 5. Growth opportunities — strong momentum + spikes
  const surging = packages.filter((p) => p.momentum > 50);
  if (surging.length > 0) {
    advice.push({
      type: 'opportunity',
      severity: 'success',
      urgency: 'this-week',
      title: `${surging.length} package${surging.length > 1 ? 's' : ''} surging`,
      detail: `${surging.map((p) => p.name).slice(0, 3).join(', ')} have strong positive momentum.`,
      action: 'Capitalize now: write a blog post, tweet, or submit to newsletters. Post a "Thank you" issue or discussion.',
      packages: surging.map((p) => p.name),
    });
  }

  // 6. Milestone celebrations
  const highVolume = packages.filter((p) => {
    return p.forecast7.length > 0 && p.forecast7[6]?.predicted > 100;
  });
  for (const pkg of highVolume.slice(0, 3)) {
    const weekSum = pkg.forecast7.reduce((s, f) => s + f.predicted, 0);
    for (const threshold of [1000, 5000, 10000]) {
      if (weekSum >= threshold * 0.9 && weekSum <= threshold * 1.1) {
        advice.push({
          type: 'milestone',
          severity: 'success',
          urgency: 'informational',
          title: `${pkg.name} approaching ${threshold.toLocaleString()} weekly downloads`,
          detail: `Forecasted at ~${weekSum.toLocaleString()} downloads next week.`,
          action: 'Prepare a milestone announcement and update the README with a downloads badge.',
          packages: [pkg.name],
        });
      }
    }
  }

  // 7. D-grade packages with easy wins
  const dGrade = healthScores.filter((h) => h.grade === 'D');
  const easyWins = dGrade.filter((h) => {
    return h.components.activity >= 10 && h.components.growth < 10;
  });
  if (easyWins.length > 0) {
    advice.push({
      type: 'opportunity',
      severity: 'info',
      urgency: 'this-month',
      title: `${easyWins.length} package${easyWins.length > 1 ? 's' : ''} with untapped potential`,
      detail: `${easyWins.map((h) => h.name).slice(0, 3).join(', ')} have active users but stalled growth.`,
      action: 'Add new features, improve docs, or create tutorials. Small efforts can shift these from D to C+ quickly.',
      packages: easyWins.map((h) => h.name),
    });
  }

  // Sort: critical first, then warning, then success, then info
  const severityOrder = { critical: 0, warning: 1, success: 2, info: 3 };
  advice.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return advice;
}

// ── Portfolio-Level Analysis ─────────────────────────────────

/**
 * Generate automated recommendations based on portfolio analysis.
 */
export function generateRecommendations(
  packages: PackageInference[],
  opts: { gini?: number; npmPct?: number; totalWeekly?: number } = {},
): Recommendation[] {
  const recs: Recommendation[] = [];

  // 1. Declining packages needing attention
  const declining = packages.filter((p) => p.momentum < -30);
  if (declining.length > 0) {
    const names = declining.slice(0, 3).map((p) => p.name).join(', ');
    recs.push({
      type: 'attention',
      priority: declining.some((p) => p.momentum < -60) ? 'high' : 'medium',
      title: `${declining.length} package${declining.length > 1 ? 's' : ''} losing momentum`,
      detail: `${names}${declining.length > 3 ? ` and ${declining.length - 3} more` : ''} show sustained decline. Consider: release updates, fix open issues, or update documentation.`,
      metric: `Worst momentum: ${Math.min(...declining.map((p) => p.momentum))}`,
    });
  }

  // 2. Concentration risk
  if (opts.gini !== undefined && opts.gini > 0.7) {
    recs.push({
      type: 'risk',
      priority: opts.gini > 0.85 ? 'high' : 'medium',
      title: 'High portfolio concentration',
      detail: `Gini coefficient ${opts.gini.toFixed(2)} indicates downloads are heavily concentrated in a few packages. Diversify promotion efforts across the portfolio.`,
      metric: `Gini: ${opts.gini.toFixed(2)}`,
    });
  }

  // 3. Registry dependency
  if (opts.npmPct !== undefined && opts.npmPct > 75) {
    recs.push({
      type: 'risk',
      priority: 'medium',
      title: 'Heavy npm dependency',
      detail: `${opts.npmPct}% of downloads come from npm. Consider cross-publishing to PyPI and NuGet to reduce single-registry risk.`,
      metric: `npm share: ${opts.npmPct}%`,
    });
  }

  // 4. Growth opportunities — packages with positive momentum + anomaly spikes
  const growing = packages.filter((p) => p.momentum > 40 && p.anomalies.some((a) => a.type === 'spike'));
  if (growing.length > 0) {
    const names = growing.slice(0, 3).map((p) => p.name).join(', ');
    recs.push({
      type: 'opportunity',
      priority: 'medium',
      title: `${growing.length} package${growing.length > 1 ? 's' : ''} gaining traction`,
      detail: `${names} show organic growth with download spikes. Capitalize with blog posts, social media, or conference talks.`,
      metric: `Best momentum: ${Math.max(...growing.map((p) => p.momentum))}`,
    });
  }

  // 5. Forecast-based growth prediction
  const forecastGrowing = packages.filter((p) => {
    if (p.forecast7.length < 7) return false;
    const lastActual = p.forecast7[0]?.predicted ?? 0;
    const lastForecast = p.forecast7[6]?.predicted ?? 0;
    return lastForecast > lastActual * 1.2; // >20% growth predicted
  });
  if (forecastGrowing.length > 0) {
    recs.push({
      type: 'growth',
      priority: 'low',
      title: `${forecastGrowing.length} package${forecastGrowing.length > 1 ? 's' : ''} predicted to grow`,
      detail: `Statistical models predict >20% growth in the next 7 days for ${forecastGrowing.slice(0, 3).map((p) => p.name).join(', ')}.`,
    });
  }

  // 6. Anomalous activity worth investigating
  const spiked = packages.filter((p) => p.anomalies.filter((a) => a.type === 'spike').length >= 2);
  if (spiked.length > 0) {
    recs.push({
      type: 'attention',
      priority: 'low',
      title: `${spiked.length} package${spiked.length > 1 ? 's' : ''} with repeated spikes`,
      detail: `Multiple download spikes detected for ${spiked.slice(0, 3).map((p) => p.name).join(', ')}. Could indicate bot activity, viral posts, or dependency adoption.`,
    });
  }

  // Sort by priority
  const priorityOrder = { high: 0, medium: 1, low: 2 };
  recs.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);

  return recs;
}

/**
 * Run full inference pipeline on a leaderboard dataset.
 * This is the main entry point called from fetch-stats.mjs.
 */
export function inferPortfolio(
  leaderboard: Array<{
    name: string;
    registry: string;
    week: number;
    range30?: number[] | null;
    trendPct?: number | null;
  }>,
  opts: { gini?: number; npmPct?: number; totalWeekly?: number } = {},
): PortfolioInference {
  const cleanedSeries: Array<number[] | null> = leaderboard.map((row) =>
    row.range30 ? sanitize(row.range30) : null,
  );
  const packages: PackageInference[] = [];
  const severeAnomalyCounts: number[] = [];

  for (let i = 0; i < leaderboard.length; i++) {
    const row = leaderboard[i];
    const series = cleanedSeries[i];
    if (!series || series.length < 7) {
      packages.push({
        name: row.name,
        registry: row.registry,
        forecast7: [],
        anomalies: [],
        trendSegments: [],
        seasonality: null,
        momentum: 0,
      });
      severeAnomalyCounts.push(0);
      continue;
    }

    const { anomalies, severeCount } = detectAnomaliesClean(series, 2.0);
    severeAnomalyCounts.push(severeCount);
    packages.push({
      name: row.name,
      registry: row.registry,
      forecast7: forecastClean(series, 7),
      anomalies,
      trendSegments: segmentTrendsClean(series),
      seasonality: detectSeasonalityClean(series, 30),
      momentum: computeMomentumClean(series),
    });
  }

  // Aggregate forecast (sum across all packages with forecasts)
  const forecastTotal7: number[] = new Array(7).fill(0);
  for (const pkg of packages) {
    for (const pt of pkg.forecast7) {
      if (Number.isFinite(pt.predicted)) {
        const next = forecastTotal7[pt.day - 1] + pt.predicted;
        forecastTotal7[pt.day - 1] = Number.isFinite(next) ? next : forecastTotal7[pt.day - 1];
      }
    }
  }

  // Portfolio momentum — weighted by download volume
  const safeWeek = (w: number | undefined): number => (typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 0);
  const totalWeek = leaderboard.reduce((s, r) => s + safeWeek(r.week), 0);
  let weightedMomentum = 0;
  for (let i = 0; i < packages.length; i++) {
    const pkg = packages[i];
    const row = leaderboard[i];
    const weight = Number.isFinite(totalWeek) && totalWeek > 0 ? safeWeek(row.week) / totalWeek : 1 / Math.max(1, packages.length);
    weightedMomentum += pkg.momentum * (Number.isFinite(weight) ? weight : 0);
  }
  if (!Number.isFinite(weightedMomentum)) weightedMomentum = 0;

  // Risk score: combination of concentration, declining packages, and anomaly density
  const decliningPct = packages.filter((p) => p.momentum < -20).length / Math.max(1, packages.length);
  const totalAnomalies = packages.reduce((s, p) => s + p.anomalies.length, 0);
  const anomalyDensity = totalAnomalies / Math.max(1, packages.length);
  const safeGini = typeof opts.gini === 'number' && Number.isFinite(opts.gini) ? opts.gini : 0;
  const giniRisk = safeGini * 30;
  const declineRisk = decliningPct * 40;
  const anomalyRisk = Math.min(30, anomalyDensity * 10);
  const riskScore = Math.round(Math.max(0, Math.min(100, giniRisk + declineRisk + anomalyRisk)));

  // Diversity trend — half-window Gini comparison.
  // For each package with a usable range30, split the series into a first half
  // and a last half, sum downloads within each half, then compare the Gini of
  // the per-package first-half totals against the Gini of the last-half totals.
  // A drop in concentration means the portfolio became MORE diverse.
  const firstHalfTotals: number[] = [];
  const lastHalfTotals: number[] = [];
  for (let i = 0; i < cleanedSeries.length; i++) {
    const series = cleanedSeries[i];
    // Need at least 2 days to split into two non-empty halves.
    if (!series || series.length < 2) continue;
    const split = Math.floor(series.length / 2);
    const firstSum = series.slice(0, split).reduce((a, b) => a + Math.max(0, b), 0);
    const lastSum = series.slice(split).reduce((a, b) => a + Math.max(0, b), 0);
    firstHalfTotals.push(Number.isFinite(firstSum) ? firstSum : 0);
    lastHalfTotals.push(Number.isFinite(lastSum) ? lastSum : 0);
  }

  let diversityTrend: 'improving' | 'stable' | 'declining' = 'stable';
  // Need at least 2 packages with usable series for concentration to be meaningful.
  if (firstHalfTotals.length >= 2) {
    const giniDelta = gini(lastHalfTotals) - gini(firstHalfTotals);
    if (giniDelta < -0.03) diversityTrend = 'improving'; // less concentrated → more diverse
    else if (giniDelta > 0.03) diversityTrend = 'declining'; // more concentrated
  }

  const recommendations = generateRecommendations(packages, opts);

  // Health scores for each package
  const healthScores = leaderboard.map((row, i) =>
    computeHealthScoreClean(row.name, row.registry, cleanedSeries[i], packages[i].momentum, severeAnomalyCounts[i]),
  );

  // Actionable advice (richer than recommendations)
  const actionableAdvice = generateActionableAdvice(packages, healthScores, opts);

  return {
    packages,
    recommendations,
    forecastTotal7,
    riskScore,
    diversityTrend,
    portfolioMomentum: Math.round(weightedMomentum),
    healthScores,
    actionableAdvice,
  };
}
