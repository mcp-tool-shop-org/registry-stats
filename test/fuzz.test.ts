import fc from "fast-check";
import { describe, it, expect, vi } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  calc,
  stats,
  createCache,
  createHandler,
  dailyToRange30,
  forecast,
  detectAnomalies,
  segmentTrends,
  detectSeasonality,
  computeMomentum,
  computeYearlyProgress,
  computeHealthScore,
  inferPortfolio,
  RegistryError,
  type DailyDownloads,
  type MonthlyAggregate,
} from "../src/index.js";

const FUZZ_NUM = fc.oneof(
  fc.integer({ min: -10_000, max: 1_000_000 }),
  fc.double({ min: -1e6, max: 1e9, noNaN: false, noDefaultInfinity: false }),
  fc.constantFrom(0, -1, 1e308, -1e308, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
);

const DAILY_RECORD_ARB: fc.Arbitrary<DailyDownloads> = fc.record({
  date: fc.tuple(
    fc.integer({ min: 2020, max: 2027 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
  ).map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`),
  downloads: fc.integer({ min: 0, max: 1_000_000 }),
});

describe("property-based fuzz suite", () => {
  it("calc.group handles arbitrary group keys including prototype names safely", () => {
    fc.assert(
      fc.property(
        fc.array(DAILY_RECORD_ARB, { maxLength: 30 }),
        fc.array(
          fc.oneof(
            fc.string({ maxLength: 16 }),
            fc.constantFrom("__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"),
          ),
          { minLength: 1, maxLength: 10 },
        ),
        (records, keys) => {
          let idx = 0;
          const grouped = calc.group(records, () => keys[idx++ % keys.length]);
          expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
          const totals = calc.groupTotals(grouped);
          const avgs = calc.groupAvgs(grouped);
          for (const k of Object.keys(grouped)) {
            expect(Array.isArray(grouped[k])).toBe(true);
            expect(Number.isFinite(totals[k])).toBe(true);
            expect(Number.isFinite(avgs[k])).toBe(true);
          }
          const sumOfGroupTotals = Object.values(totals).reduce((a, b) => a + b, 0);
          expect(sumOfGroupTotals).toBe(calc.total(records));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("calc.trend, movingAvg, popularity, toCSV, and toChartData preserve finite invariants", () => {
    fc.assert(
      fc.property(
        fc.array(DAILY_RECORD_ARB, { maxLength: 40 }),
        fc.oneof(fc.integer({ min: -5, max: 50 }), fc.constantFrom(0, 1, 7, Number.NaN, 1.5)),
        (records, windowDays) => {
          const t = calc.trend(records, windowDays);
          expect(Number.isFinite(t.slope)).toBe(true);
          expect(Number.isFinite(t.changePercent)).toBe(true);
          expect(["up", "down", "flat"]).toContain(t.direction);

          const ma = calc.movingAvg(records, windowDays);
          for (const pt of ma) {
            expect(Number.isFinite(pt.downloads)).toBe(true);
          }

          const pop = calc.popularity(records);
          expect(Number.isFinite(pop)).toBe(true);
          expect(pop).toBeGreaterThanOrEqual(0);
          expect(pop).toBeLessThanOrEqual(100);

          const csv = calc.toCSV(records);
          expect(csv.split("\n").length).toBe(records.length + 1);

          const chart = calc.toChartData(records, "dl");
          expect(chart.labels.length).toBe(records.length);
          expect(chart.datasets[0]?.data.length).toBe(records.length);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("inference time-series functions return finite, bounded results for arbitrary inputs", () => {
    fc.assert(
      fc.property(
        fc.array(FUZZ_NUM, { maxLength: 45 }),
        fc.integer({ min: -3, max: 14 }),
        FUZZ_NUM,
        (series, days, momentumInput) => {
          const fcPoints = forecast(series, days);
          for (const pt of fcPoints) {
            expect(Number.isFinite(pt.predicted)).toBe(true);
            expect(Number.isFinite(pt.lower)).toBe(true);
            expect(Number.isFinite(pt.upper)).toBe(true);
            expect(pt.lower).toBeGreaterThanOrEqual(0);
            expect(pt.lower).toBeLessThanOrEqual(pt.predicted);
            expect(pt.predicted).toBeLessThanOrEqual(pt.upper);
          }

          const anomalies = detectAnomalies(series);
          for (const a of anomalies) {
            expect(Number.isFinite(a.zscore)).toBe(true);
            expect(Number.isFinite(a.expected)).toBe(true);
            expect(["spike", "drop"]).toContain(a.type);
          }

          const segments = segmentTrends(series);
          for (const seg of segments) {
            expect(seg.start).toBeGreaterThanOrEqual(0);
            expect(seg.end).toBeGreaterThanOrEqual(seg.start);
            expect(Number.isFinite(seg.slope)).toBe(true);
            expect(Number.isFinite(seg.magnitude)).toBe(true);
          }

          const season = detectSeasonality(series, 30, new Date("2026-06-15T00:00:00Z"));
          if (season !== null) {
            expect(season.dayOfWeek).toHaveLength(7);
            for (const v of season.dayOfWeek) expect(Number.isFinite(v)).toBe(true);
          }

          const mom = computeMomentum(series);
          expect(Number.isFinite(mom)).toBe(true);
          expect(mom).toBeGreaterThanOrEqual(-100);
          expect(mom).toBeLessThanOrEqual(100);

          const health = computeHealthScore("pkg", "npm", series, momentumInput);
          expect(Number.isFinite(health.score)).toBe(true);
          expect(health.score).toBeGreaterThanOrEqual(0);
          expect(health.score).toBeLessThanOrEqual(100);
          expect(["A", "B", "C", "D", "F"]).toContain(health.grade);
          expect(Number.isFinite(health.components.activity)).toBe(true);
          expect(Number.isFinite(health.components.consistency)).toBe(true);
          expect(Number.isFinite(health.components.growth)).toBe(true);
          expect(Number.isFinite(health.components.stability)).toBe(true);
        },
      ),
      { numRuns: 120 },
    );
  });

  it("computeYearlyProgress and inferPortfolio tolerate malformed keys and numeric edge cases", () => {
    const year = new Date().getFullYear();
    const monthKeyArb = fc.oneof(
      fc.integer({ min: 1, max: 12 }).map((m) => `${year}-${String(m).padStart(2, "0")}`),
      fc.integer({ min: 1, max: 12 }).map((m) => `${year - 1}-${String(m).padStart(2, "0")}`),
      fc.constantFrom("__proto__", "constructor", `${year}-00`, `${year}-13`, `${year}-`, "bad-key"),
    );
    const aggArb: fc.Arbitrary<MonthlyAggregate> = fc.record({
      week: FUZZ_NUM,
      month: FUZZ_NUM,
      total: FUZZ_NUM,
      lastUpdated: fc.string({ maxLength: 24 }),
    });

    fc.assert(
      fc.property(
        fc.array(fc.tuple(monthKeyArb, aggArb), { maxLength: 20 }),
        fc.array(
          fc.record({
            name: fc.string({ minLength: 1, maxLength: 20 }),
            registry: fc.constantFrom("npm", "pypi", "github"),
            week: FUZZ_NUM,
            range30: fc.option(fc.array(FUZZ_NUM, { maxLength: 35 }), { nil: null }),
          }),
          { maxLength: 12 },
        ),
        (historyEntries, leaderboard) => {
          const history: Record<string, MonthlyAggregate> = Object.create(null);
          for (const [k, v] of historyEntries) history[k] = v;
          const yp = computeYearlyProgress("pkg", "npm", history);
          expect(Number.isFinite(yp.currentYearTotal)).toBe(true);
          expect(Number.isFinite(yp.projectedYearEnd)).toBe(true);
          if (yp.previousYearTotal !== null) expect(Number.isFinite(yp.previousYearTotal)).toBe(true);
          if (yp.yoyGrowthPct !== null) expect(Number.isFinite(yp.yoyGrowthPct)).toBe(true);

          const portfolio = inferPortfolio(leaderboard, { gini: 0.5, npmPct: 80, totalWeekly: 100 });
          expect(Number.isFinite(portfolio.riskScore)).toBe(true);
          expect(portfolio.riskScore).toBeGreaterThanOrEqual(0);
          expect(portfolio.riskScore).toBeLessThanOrEqual(100);
          expect(Number.isFinite(portfolio.portfolioMomentum)).toBe(true);
          expect(portfolio.portfolioMomentum).toBeGreaterThanOrEqual(-100);
          expect(portfolio.portfolioMomentum).toBeLessThanOrEqual(100);
          for (const f of portfolio.forecastTotal7) expect(Number.isFinite(f)).toBe(true);
          for (const h of portfolio.healthScores) expect(Number.isFinite(h.score)).toBe(true);
        },
      ),
      { numRuns: 80 },
    );
  });

  it("computeYearlyProgress guards yoyGrowthPct rounding overflow near Number.MAX_VALUE", () => {
    const year = new Date().getFullYear();
    const history: Record<string, MonthlyAggregate> = {
      [`${year - 1}-03`]: { week: 14, month: Number.POSITIVE_INFINITY, total: 0, lastUpdated: "" },
      [`${year}-03`]: { week: 0, month: 1e308, total: 0, lastUpdated: "" },
    };
    const yp = computeYearlyProgress("pkg", "npm", history);
    expect(Number.isFinite(yp.currentYearTotal)).toBe(true);
    expect(Number.isFinite(yp.projectedYearEnd)).toBe(true);
    expect(yp.previousYearTotal).toBe(56);
    expect(yp.yoyGrowthPct).toBeNull();
  });

  it("dailyToRange30 filters non-finite rows cleanly", () => {
    fc.assert(
      fc.property(
        fc.anything(),
        (extra) => {
          const res = dailyToRange30(extra as { daily?: unknown });
          if (res !== null) {
            expect(Array.isArray(res)).toBe(true);
            for (const n of res) expect(Number.isFinite(n)).toBe(true);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("stats validation rejects traversal/illegal names and unknown registries with RegistryError", async () => {
    vi.stubGlobal(
      "fetch",
      async (input: string | URL) => {
        const u = String(input);
        const match = u.match(/packageid:([^&]+)/);
        const id = match ? decodeURIComponent(match[1]) : "pkg";
        return new Response(
          JSON.stringify({ data: [{ id, totalDownloads: 1, version: "1.0.0" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );
    const cache = createCache();
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.oneof(
            fc.string({ maxLength: 40 }),
            fc.constantFrom("", ".", "..", "../etc/passwd", "a\\b", "pkg\nname", "foo..bar", "@scope/pkg"),
          ),
          fc.constantFrom("nuget", "unknown", "__proto__", "constructor", "toString"),
          async (pkg, reg) => {
            try {
              await stats(reg, pkg, { cache });
            } catch (err) {
              expect(err).toBeInstanceOf(RegistryError);
              expect((err as RegistryError).statusCode).toBe(400);
            }
          },
        ),
        { numRuns: 60 },
      );
    } finally {
      vi.unstubAllGlobals();
    }
  }, 30_000);

  it("stats.bulk never hangs when given non-positive or non-finite concurrency", async () => {
    vi.stubGlobal(
      "fetch",
      async (input: string | URL) => {
        const u = String(input);
        const match = u.match(/packageid:([^&]+)/);
        const id = match ? decodeURIComponent(match[1]) : "pkg";
        return new Response(
          JSON.stringify({ data: [{ id, totalDownloads: 42, version: "1.0.0" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );
    const cache = createCache();
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(0, -1, -100, Number.NaN, Number.POSITIVE_INFINITY),
          fc.array(fc.constantFrom("pkg-a", "pkg-b"), { minLength: 0, maxLength: 2 }),
          async (badConcurrency, pkgs) => {
            await expect(
              stats.bulk("unknown-reg", ["express"], { concurrency: badConcurrency }),
            ).rejects.toBeInstanceOf(RegistryError);

            const res = await stats.bulk("nuget", pkgs, { concurrency: badConcurrency, cache });
            expect(res).toHaveLength(pkgs.length);
          },
        ),
        { numRuns: 10 },
      );
    } finally {
      vi.unstubAllGlobals();
    }
  }, 30_000);

  it("HTTP createHandler safely parses arbitrary URLs and query strings without crashing or header injection", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({ downloads: [{ day: "2025-01-01", downloads: 10 }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const handler = createHandler({ cache: createCache(), rateLimitMax: 10_000, registries: [] });

    try {
      await fc.assert(
        fc.asyncProperty(
          fc.oneof(
            fc.string({ maxLength: 80 }),
            fc.tuple(fc.string({ maxLength: 30 }), fc.string({ maxLength: 30 })).map(
              ([s, e]) => `/range/npm/express?start=${encodeURIComponent(s)}&end=${encodeURIComponent(e)}&format=csv`,
            ),
            fc.constantFrom(
              "/",
              "/stats/%ZZ",
              "/stats/__proto__/express",
              "/stats/unknown-reg/express",
              "/compare/express?__proto__=polluted&constructor=bad",
              "/range/npm/express?start=2025-01-01&end=2025-01-02&format=csv",
            ),
          ),
          fc.constantFrom("GET", "POST", "OPTIONS"),
          async (rawUrl, method) => {
            const headers = new Map<string, string>();
            let status = 200;
            let body = "";
            const req = {
              method,
              url: rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`,
              headers: {},
              socket: { remoteAddress: "127.0.0.1" },
            } as unknown as IncomingMessage;

            const res = {
              headersSent: false,
              setHeader(k: string, v: string) {
                headers.set(k.toLowerCase(), String(v));
              },
              writeHead(code: number, hdrs?: Record<string, string>) {
                status = code;
                this.headersSent = true;
                if (hdrs) {
                  for (const [k, v] of Object.entries(hdrs)) {
                    headers.set(k.toLowerCase(), String(v));
                  }
                }
              },
              end(chunk?: string) {
                if (chunk) body += String(chunk);
              },
              destroy() {},
            } as unknown as ServerResponse;

            await handler(req, res);
            expect(status).toBeGreaterThanOrEqual(200);
            expect(status).toBeLessThan(600);
            expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
            const disp = headers.get("content-disposition");
            if (disp) {
              expect(disp).not.toMatch(/[\r\n]/);
            }
            expect(typeof body).toBe("string");
          },
        ),
        { numRuns: 80 },
      );
    } finally {
      vi.unstubAllGlobals();
    }
  }, 30_000);
});
