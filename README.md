<p align="center">
  <a href="README.md">English</a> | <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/registry-stats/readme.png" alt="registry-stats logo" width="400" />
</p>

<p align="center">
  Six registries. One engine. Dashboard included.
</p>

<p align="center">
  <a href="https://github.com/mcp-tool-shop-org/registry-stats/actions/workflows/ci.yml"><img src="https://github.com/mcp-tool-shop-org/registry-stats/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/mcp-tool-shop-org/registry-stats/actions/workflows/pages.yml"><img src="https://github.com/mcp-tool-shop-org/registry-stats/actions/workflows/pages.yml/badge.svg" alt="Pages"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="MIT License"></a>
  <a href="https://www.npmjs.com/package/@mcptoolshop/registry-stats"><img src="https://img.shields.io/npm/v/@mcptoolshop/registry-stats" alt="npm version"></a>
  <a href="https://mcp-tool-shop-org.github.io/registry-stats/dashboard/"><img src="https://img.shields.io/badge/Dashboard-live-green" alt="Dashboard"></a>
  <a href="https://mcp-tool-shop-org.github.io/registry-stats/"><img src="https://img.shields.io/badge/Landing_Page-live-blue" alt="Landing Page"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mcp-tool-shop-org/registry-stats"><img src="https://api.scorecard.dev/projects/github.com/mcp-tool-shop-org/registry-stats/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/en/projects/17818"><img src="https://www.bestpractices.dev/projects/17818/badge" alt="OpenSSF Best Practices"></a>
</p>

<p align="center">
  <a href="#dashboard">Dashboard</a> &middot;
  <a href="#desktop-app">Desktop App</a> &middot;
  <a href="#install">Install</a> &middot;
  <a href="#cli">CLI</a> &middot;
  <a href="#programmatic-api">API</a> &middot;
  <a href="#rest-api-server">REST Server</a> &middot;
  <a href="#config-file">Config</a> &middot;
  <a href="#license">License</a>
</p>

---

You publish to npm, PyPI, NuGet, the VS Code Marketplace, Docker Hub, and GitHub Releases. Right now, answering "how are my packages doing?" means checking six different sites. **registry-stats** is the complete platform: a TypeScript engine (CLI + API + REST server), a live web dashboard, and a native Windows desktop app — all from one repo.

Zero runtime dependencies. Uses native `fetch()`. Node 18+.

## What's inside

| Layer | What it does |
|-------|-------------|
| **Engine** | TypeScript library + CLI + REST server + AI inference. Query six registries — npm, PyPI, NuGet, the VS Code Marketplace, Docker Hub, and GitHub Releases — with one interface. A plain package name queries npm, PyPI, NuGet, the VS Code Marketplace, and Docker Hub. GitHub Releases is included when the name is owner/repo, or when the registries list names github. Published to npm as `@mcptoolshop/registry-stats`. |
| **Dashboard** | Astro-powered web app with AI inference panel (health scores, forecasts, actionable advice), Pulse AI co-pilot (streaming voice, web search, fullscreen, GitHub data connectors), seven charts (scroll zoom and pan on the 30-day trend and the portfolio trend only), live refresh, export reports (PDF / JSONL / Markdown), and tabbed Help guide. Daily CI fetches the dashboard data. The site is rebuilt weekly, Mondays 07:00 UTC. |
| **Desktop** | WinUI 3 + WebView2 native Windows app. Bundles the dashboard offline, fetches live stats on demand. |

## Dashboard

A self-updating stats dashboard lives at [`/dashboard/`](https://mcp-tool-shop-org.github.io/registry-stats/dashboard/).

- **Tabbed interface** — Home, Analytics, Leaderboard, and Help tabs
- **Pulse AI co-pilot** — Ollama-powered conversational assistant with streaming voice synthesis (speaks as the LLM streams, 4 voices via [mcp-voice-soundboard](https://github.com/mcp-tool-shop-org/mcp-voice-soundboard)), web search (Wikipedia + optional SearXNG), auto-speak, fullscreen mode, GitHub org data connector, model selector, and conversation memory
- **Executive snapshot** — health score (0–100), diversity index, and weekly change. The weekly and monthly download sums are npm and PyPI. VS Code, NuGet, Docker, and GitHub contribute their all-time total, not those two sums.
- **Seven interactive charts** — 30-day trend (aggregate / per-registry / top-5 toggles + click-to-drill-down), registry share (polar area), portfolio risk (histogram + Gini & P90), top-10 momentum, velocity tracker with sparklines, 30-day heatmap with spike detection (>2σ), and portfolio trend (stacked area, yearly). Scroll zoom and pan are on the 30-day trend and the portfolio trend only.
- **Smart growth engine** — handles small-denominator distortion with baseline threshold, percentage cap, and damped velocity formula
- **AI Inference Panel** — portfolio momentum (-100 to +100), risk score, 7-day forecast with confidence intervals, automated recommendations, actionable advice with severity/urgency levels, and package health scoreboard (A–F grades)
- **Actionable advice** — severity-tagged advice cards (critical/warning/info/success) with urgency levels, specific action steps, and affected package lists
- **Package health scores** — 0–100 composite score (activity + consistency + growth + stability) with letter grades per package
- **Yearly progress tracking** — persistent history layer accumulates monthly per-package and weekly portfolio aggregates; portfolio trend chart with per-registry stacking
- **Pulse panel** — split view of Established Movers (≥ 50 downloads/wk) and Emerging & New packages, with inline 7-day sparklines, absolute + percentage deltas, baseline context, and a one-line executive summary
- **Live refresh** — the page re-fetches same-origin `data/stats.json` when that file is newer than the build. It does not call the npm or PyPI APIs from the browser. `sessionStorage` holds the optional GitHub PAT, not a stats cache.
- **Export reports** — dropdown next to the Refresh button offering three formats: **Exec PDF** (via jsPDF), **LLM JSONL** (typed records for AI ingestion), and **Dev Markdown** (GFM tables)
- **Leaderboard** — 268 tracked ids in `packages.json` (168 npm, 43 PyPI, 6 VS Code, 27 NuGet, 24 GitHub), ranked by the Downloads column: week for npm and PyPI, all-time for VS Code, NuGet, Docker, and GitHub. The 30-day sparkline is the npm series. Smart trend badges avoid misleading percentages for low-volume packages.
- **Setup page** — portfolio editor with validation, registry-sync companion section, and pipeline overview
- **Leaderboard search** — instant text filter for finding packages by name or registry
- **Keyboard navigation** — arrow keys to cycle between tabs
- **Help tab** — human-friendly guide covering every tab, key concepts, AI inference engine, data pipeline, and useful links
- **Dark / light theme** — follows system preference
- **Mobile responsive** — hamburger menu for small screens

Data is refreshed daily by CI (06:00 UTC) and the full site is rebuilt weekly (Mondays 07:00 UTC). The dashboard re-fetches same-origin `data/stats.json`. Configure tracked packages in `site/src/data/packages.json`.

## AI Inference Engine

Zero-dependency, pure-math inference that runs at build time — no ML runtime, no external APIs.

```typescript
import {
  forecast, detectAnomalies, segmentTrends,
  detectSeasonality, computeMomentum,
  generateRecommendations, computeHealthScore,
  generateActionableAdvice, computeYearlyProgress,
  inferPortfolio,
} from '@mcptoolshop/registry-stats';

// 7-day forecast with 80% confidence intervals
const predictions = forecast(dailySeries, 7);
// → [{ day: 1, predicted: 142, lower: 98, upper: 186 }, ...]

// Anomaly detection (adaptive rolling z-score, 14-day window)
const anomalies = detectAnomalies(dailySeries);
// → [{ day: 20, value: 1500, expected: 120, zscore: 4.2, type: 'spike' }]

// Composite momentum score (-100 to +100)
const momentum = computeMomentum(dailySeries);

// Package health score (0-100 with A-F grade)
const health = computeHealthScore('my-pkg', 'npm', dailySeries, momentum);
// → { score: 72, grade: 'B', components: { activity: 20, consistency: 18, growth: 16, stability: 18 } }

// Yearly progress from monthly history
const progress = computeYearlyProgress('my-pkg', 'npm', monthlyHistory);
// → { currentYearTotal, yoyGrowthPct, projectedYearEnd, milestones, ... }

// Full portfolio analysis (now includes health scores + actionable advice)
const result = inferPortfolio(leaderboard, { gini: 0.6, npmPct: 85 });
// → { packages, forecastTotal7, riskScore, diversityTrend, portfolioMomentum, recommendations, healthScores, actionableAdvice }
// diversityTrend is 'improving' | 'stable' | 'declining'
```

| Capability | Method | What it does |
|-----------|--------|-------------|
| **Forecast** | Weighted linear regression | Exponential recency bias, 80% CI that widens over time |
| **Anomaly detection** | Adaptive rolling z-score | 14-day baseline window, detects spikes and drops |
| **Trend segmentation** | Piecewise linear | Identifies up/down/flat segments in time series |
| **Seasonality** | Day-of-week decomposition | Detects weekly patterns, reports peak day |
| **Momentum** | Composite score | Direction + acceleration + consistency + volume |
| **Health score** | Multi-factor composite | Activity + consistency + growth + stability (0–100, A–F grade) |
| **Yearly progress** | Monthly accumulation | YoY growth, projected year-end, milestone tracking |
| **Actionable advice** | Severity rule engine | Critical/warning/info/success with urgency and specific actions |
| **Recommendations** | Rule engine | Growth, risk, opportunity, and attention categories |

## Desktop App

A native Windows app that wraps the dashboard in a local WebView2 shell:

- **Offline-capable** — ships bundled HTML/CSS/JS; works without internet
- **Live refresh** — with no saved portfolio, downloads the GitHub Pages `stats.json`. With a saved portfolio, sends each name to the registry that holds it and does not upload the portfolio file.
- **CSV export** — export leaderboard data with one click
- **MSIX packaged** — built and signed in CI via `desktop-ci.yml`

The desktop source lives in `desktop/`. Built with .NET 10 MAUI targeting WinUI 3.

## Install

```bash
npm install @mcptoolshop/registry-stats
```

## CLI

```bash
# Query a single registry
registry-stats express -r npm
#  npm     | express
#            month: 283,472,710  week: 67,367,773  day: 11,566,113

# Query all registries at once
registry-stats express

# Time series with monthly breakdown + trend
registry-stats express -r npm --range 2025-01-01:2025-06-30

# Raw JSON output
registry-stats express -r npm --json

# Other registries
registry-stats requests -r pypi
registry-stats Newtonsoft.Json -r nuget
registry-stats esbenp.prettier-vscode -r vscode
registry-stats library/node -r docker
registry-stats mcp-tool-shop-org/registry-stats -r github

# Create a config file
registry-stats --init

# Run with config — fetches all tracked packages
registry-stats

# Compare across registries
registry-stats express --compare

# Export as CSV or chart-friendly JSON
registry-stats express -r npm --range 2025-01-01:2025-06-30 --format csv
registry-stats express -r npm --range 2025-01-01:2025-06-30 --format chart

# Discover all your npm packages by maintainer name
registry-stats --mine mikefrilot

# JSON output for maintainer discovery
registry-stats --mine mikefrilot --format json

# Start a REST API server
registry-stats serve --port 3000
```

## Config File

Create a `registry-stats.config.json` in your project root (or run `registry-stats --init`):

```json
{
  "registries": ["npm", "pypi", "nuget", "vscode", "docker"],
  "packages": {
    "mcpt": {
      "npm": "mcpt",
      "pypi": "mcpt"
    },
    "tool-compass": {
      "npm": "@mcptoolshop/tool-compass",
      "vscode": "mcp-tool-shop.tool-compass"
    }
  },
  "cache": true,
  "cacheTtlMs": 300000,
  "concurrency": 5
}
```

Run `registry-stats` with no arguments to fetch stats for all configured packages. The CLI walks up from cwd to find the nearest config file. The `registries` array above is the default five. Add `"github"` to include GitHub Releases; those packages are `owner/repo` slugs. With no config file, a package query uses every built-in registry except GitHub Releases, unless the name is owner/repo. Naming github in the registries list still queries it, and a plain name is then an error from that registry.

The config is also available programmatically:

```typescript
import { loadConfig, defaultConfig, starterConfig } from '@mcptoolshop/registry-stats';

const config = loadConfig();          // finds nearest config file, or null
const defaults = defaultConfig();     // returns default Config object
const template = starterConfig();     // returns starter JSON string
```

## Programmatic API

```typescript
import { stats, calc, createCache } from '@mcptoolshop/registry-stats';

// Single registry
const npm = await stats('npm', 'express');
const pypi = await stats('pypi', 'requests');
const nuget = await stats('nuget', 'Newtonsoft.Json');
const vscode = await stats('vscode', 'esbenp.prettier-vscode');
const docker = await stats('docker', 'library/node');

// All registries at once. Provider failures stay off the success list
// and are listed on .errors. An invalid name throws RegistryError before any request.
const all = await stats.all('express');

// Bulk — multiple packages, concurrency-limited (default: 5)
const bulk = await stats.bulk('npm', ['express', 'koa', 'fastify']);

// Time series (npm + pypi only)
const daily = await stats.range('npm', 'express', '2025-01-01', '2025-06-30');

// Calculations
calc.total(daily);                         // sum of all downloads
calc.avg(daily);                           // daily average
calc.groupTotals(calc.monthly(daily));     // { '2025-01': 134982, ... }
calc.trend(daily);                         // { direction: 'up', changePercent: 8.3 }
calc.movingAvg(daily, 7);                  // 7-day moving average
calc.popularity(daily);                    // 0-100 log-scale score

// Export formats
calc.toCSV(daily);                         // "date,downloads\n2025-01-01,1234\n..."
calc.toChartData(daily, 'express');        // { labels: [...], datasets: [{ label, data }] }

// Comparison — same package across registries
const comparison = await stats.compare('express');
await stats.compare('express', ['npm', 'pypi']);  // specific registries only

// Maintainer discovery — find all npm packages by username
const mine = await stats.mine('mikefrilot');
// Returns PackageStats[] sorted by monthly downloads

// Caching (5 min TTL, in-memory)
const cache = createCache();
await stats('npm', 'express', { cache });  // fetches
await stats('npm', 'express', { cache });  // cache hit
```

## Registry Support

| Registry | Package format | Time series | Data available |
|----------|---------------|-------------|----------------|
| `npm` | `express`, `@scope/pkg` | Yes (549 days) | lastDay, lastWeek, lastMonth |
| `pypi` | `requests` | Yes (180 days) | lastDay, lastWeek, lastMonth, total |
| `nuget` | `Newtonsoft.Json` | No | total |
| `vscode` | `publisher.extension` | No | total (installs), rating, trends |
| `docker` | `namespace/repo` | No | total (pulls), stars |
| `github` | `owner/repo` | No | total (asset downloads), releases, assets, latest tag |

## Built-in Reliability

- Automatic retry with exponential backoff on 429/5xx errors
- Respects `Retry-After` headers
- 30-second request timeouts via `AbortSignal.timeout`
- Concurrency limiting for bulk requests
- Optional TTL cache (pluggable — bring your own Redis/file backend via `StatsCache` interface)
- SHA-pinned GitHub Actions for supply chain security

## REST API Server

Run as a microservice or embed in your own server:

```bash
registry-stats serve --port 3000
```

By default `serve` binds to `127.0.0.1` (localhost only) and sets CORS to `*`. Use `--host 0.0.0.0` to expose it on the network and `--cors <origin>` to restrict cross-origin access when doing so.

```
GET /stats/:package              # all registries
GET /stats/:registry/:package    # single registry
GET /compare/:package?registries=npm,pypi
GET /range/:registry/:package?start=YYYY-MM-DD&end=YYYY-MM-DD&format=json|csv|chart
```

Programmatic usage for custom servers or serverless:

```typescript
import { createHandler, serve } from '@mcptoolshop/registry-stats';

// Option 1: Quick start
serve({ port: 3000 });

// Option 2: Bring your own server.
// listen(port) with no host binds every interface. This sample stays on loopback.
// createHandler defaults Access-Control-Allow-Origin to *. Pass corsOrigin to narrow it.
import { createServer } from 'node:http';
const handler = createHandler();
createServer(handler).listen(3000, '127.0.0.1');
```

## Custom Registries

```typescript
import { registerProvider, type RegistryProvider } from '@mcptoolshop/registry-stats';

const cargo: RegistryProvider = {
  name: 'cargo',
  async getStats(pkg) {
    const res = await fetch(`https://crates.io/api/v1/crates/${pkg}`);
    const json = await res.json();
    return {
      registry: 'cargo' as any,
      package: pkg,
      downloads: { total: json.crate.downloads },
      fetchedAt: new Date().toISOString(),
    };
  },
};

registerProvider(cargo);
await stats('cargo', 'serde');
```

## Repo Structure

```
registry-stats/
├── src/        # TypeScript engine (published to npm)
├── site/       # Astro dashboard + landing page (deployed to GitHub Pages)
├── desktop/    # WinUI 3 desktop app (.NET 10 MAUI)
└── test/       # Library tests (vitest)
```

## Development

```bash
# Engine
npm install && npm run build && npm test

# Dashboard (dev server)
npm run site:dev

# Dashboard (production build)
npm run site:build
```

### Desktop app

Windows, with the .NET 10 SDK. Run `npm run site:build` first so `site/dist` exists. The project copies that onto the output `wwwroot/registry-stats`.

```bash
dotnet workload install maui-windows
npm run site:build
dotnet build desktop/RegistryPulse.Desktop/RegistryPulse.Desktop.csproj
# or
dotnet publish desktop/RegistryPulse.Desktop/RegistryPulse.Desktop.csproj
```

The signed MSIX is a CI artifact from `desktop-ci.yml`. It is not a GitHub Release download and it is not the Store upload. Registry Pulse, the Windows desktop app, is listed at https://apps.microsoft.com/detail/9P9TR0055JG9. The package version in this repo is 3.4.0.0. Partner Center signs the file you upload.

## Security & Data Scope

| Aspect | Detail |
|--------|--------|
| **Data touched** | Public download statistics from npm, PyPI, NuGet, the VS Code Marketplace, Docker Hub, and GitHub Releases. Optional in-memory cache. `registry-stats --init` writes `registry-stats.config.json`. The desktop app writes `packages.json` and `stats.json` under `%LOCALAPPDATA%\RegistryPulse`. |
| **Credentials** | `--init` does not write a token. The config file can hold a `dockerToken` or a `githubToken` if you add one, and that value stays in the file. The CLI sends `dockerToken` as a Bearer token to Docker Hub, and `githubToken` as a Bearer token only to `api.github.com`. The tool does not write either token itself. The dashboard can keep a GitHub PAT in `sessionStorage` and send it to `api.github.com`. |
| **Data NOT touched** | No telemetry. No analytics. No user accounts. |
| **Permissions** | Read: public registry APIs via HTTPS, plus those authenticated calls when a token is supplied. Write: stdout/stderr, `registry-stats.config.json` on `--init`, and desktop files under `%LOCALAPPDATA%\RegistryPulse`. Optional REST server on a user-specified port. |
| **Network** | HTTPS outbound to `api.npmjs.org`, `registry.npmjs.org` (`--mine`), `pypistats.org`, `azuresearch-usnc.nuget.org`, `marketplace.visualstudio.com`, `hub.docker.com`, and `api.github.com` (GitHub Releases). Desktop refresh also downloads stats from `mcp-tool-shop-org.github.io`. Optional localhost REST server. |
| **Telemetry** | None collected or sent |

See [SECURITY.md](SECURITY.md) for vulnerability reporting.

## Scorecard

| Category | Score |
|----------|-------|
| A. Security | 10 |
| B. Error Handling | 8 |
| C. Operator Docs | 10 |
| D. Shipping Hygiene | 8 |
| E. Identity (soft) | 10 |
| **Overall** | **46/50** |

> Full audit: [SHIP_GATE.md](SHIP_GATE.md) · [SCORECARD.md](SCORECARD.md)

## License

MIT

---

Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
