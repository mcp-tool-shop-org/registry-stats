# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [3.6.0] - 2026-12-29

### Added
- **Additive `stats.discover` API (`src/index.ts`, `#32`):** Expose registry package discovery with partial-result fallback, complete UTC 1/7/30-day PyPI windows, and serialized scoped npm retry lanes alongside parallel period queries (#32, #33, #34)

### Performance
- Collapse PyPI package fetches to a single `/overall` series request with `/recent` fallback, coalesce concurrent cache misses per cache instance with independent cancellation, and streamline bulk npm discovery and range enrichment (#32, #33, #34)

### Accessibility
- Harden rendered light/dark WCAG 2.2 AA control contrast and 320px responsive layout across dashboard tabs and chat settings (#32)

## [3.5.2] - 2026-12-29

### Performance
- Split authenticated (`800ms`) and unauthenticated (`60,000ms`) GitHub throttle lanes in `src/fetch.ts` so authenticated calls no longer block behind unauthenticated cooldown waits (#29)
- Optimize `segmentTrends` to `O(N)` with dynamic rescaling and `inferPortfolio` to single-pass `O(P)` in `src/inference.ts` (#29)
- Run `fetchAllRegistries` concurrently in `site/scripts/fetch-stats.mjs`, reuse npm `dailyToRange30(item.extra)`, drop unused `extra` payloads, minify `stats.json`, and lazy-load local Chart.js on `#analytics` entry in `site/src/pages/dashboard.astro` (#29, #30)

### Security
- Export `MAX_RANGE_DAYS` (`2,745` days) inclusive cap in `src/providers/npm.ts` (`npm.getRange`), failing fast with HTTP 400 `RegistryError` on oversized date spans (#29)
- Pin `postcss-selector-parser` `^7.2.1` in `site/package.json` to clear audit advisories (#30)

### Accessibility & Site
- Upgrade `site/` to `@mcptoolshop/site-theme` `^2.4.1` and remediate WCAG 2.2 AA findings across dashboard, navigation `<dialog>`, roving `#tab-bar`, chart `<details>` data tables, keyboard charts, light-mode contrast tokens, Starlight `Search.astro`, and `test/site-a11y.test.ts` (#30)

## [3.5.1] - 2026-12-08

### Security
- **OpenSSF Scorecard & Best Practices hardening:** Pinned GitHub Actions to commit SHAs with scoped workflow permissions (`permissions: {}` at workflow level, minimal per-job grants, `persist-credentials: false`), added `.github/workflows/scorecard.yml`, `.github/dependabot.yml`, and OpenSSF Best Practices badge (`#17818`), and hardened prototype-pollution / input-validation paths in `calc.ts`, `inference.ts`, `server.ts`, and `index.ts`.
- **Fuzzing:** Added `fast-check` property-based fuzz test suite (`test/fuzz.test.ts`).
- **Dependency audits:** Updated `site/package-lock.json` (`astro`, `sharp`, `source-map-js`) and root dev dependencies (`vitest` / `@vitest/coverage-v8`) to clear audit advisories.

### Changed & Fixed
- **CI & scheduling:** Added `typecheck` (`tsc --noEmit`) to CI, switched `daily-refresh.yml` and `pages.yml` stats persistence to a weekly cadence writing to the `stats-data` branch instead of pushing directly to `main`, and pinned Atlas `1.28.0`.

## [3.5.0] - 2026-10-14

### Added
- **`signal` option** on `StatsOptions`. Aborting it stops every request, retry wait and throttle wait. `stats`, `stats.range`, and a `stats.mine` search that has not returned still reject with a `RegistryError`. `stats.bulk` keeps a name that already succeeded, records the abort on `.errors`, and rejects only when nothing usable came back. Results already in `options.cache` still come back.

### Fixed
- Build fake credentials at runtime in `test/github.test.ts` so secret scanners do not flag test fixtures.
- The desktop package version is 3.4.0, and the Store package version is 3.4.0.0. The packaged setup page counts six registries. The package description matches the About dialog.
- A queued GitHub request whose signal had already aborted waited out the full spacing gap (60s without a token) instead of returning at once.
- The desktop leaderboard and CSV export show the all-time `total`. Week and month stay npm and PyPI only.
- The site leaderboard's first paint counts GitHub with the other all-time registries.
- The security writeup says a `githubToken` you add to `registry-stats.config.json` stays in that file. The handbook says `serve()` binds loopback and `listen(port)` with no host binds every interface.
- Setup coverage counts six registries. The README scorecard matches SCORECARD (46/50). The weekly Pages rebuild is Monday 07:00 UTC. Live refresh is a same-origin `stats.json` fetch.
- A PyPI all-time total of 0 stays 0. Desktop GitHub refresh walks release pages. An npm series of 30 days gets a trend. Two refreshes cannot share one temp file. The baked "Updated 3h ago" label follows the real timestamp.
- A VS Code marketplace hit is kept only when the returned publisher and extension match the requested id. The health line follows the same timestamp as the header. The help modal says the assistant can send the snapshot through a local Ollama daemon that proxies a cloud model. Monday Pages builds refuse a snapshot whose weekly total is zero.
- `registry-stats --json` exits 1 when every configured package misses, same as the table. The dashboard help describes the JSON portfolio, the Data Health marks, and a desktop reload. A registry filled from the previous snapshot is partial, not ok.
- Shared PDF and Markdown reports show the all-time total for VS Code, NuGet, Docker, and GitHub. A package is marked New only when its row says so. The handbook says an empty `GET /stats/:package` body plus `X-Registry-Errors` is an outage.
- The weekly share chart and the 30-day per-registry lines stay on npm and PyPI. The leaderboard order matches the Downloads column. A VS Code marketplace hit is kept only when the id matches. The desktop refresh names the portfolio fetch, and a failed refresh shows the stored cause. The bundled dashboard fills the Total column from the snapshot.
- `registry-stats <pkg> --compare --json` exits 1 when every registry misses. A plain package name skips GitHub Releases unless the name is `owner/repo`. Weekly and monthly dashboard totals are labeled npm and PyPI. The breakdown chart no longer calls the all-time bars weekly. Help no longer says every package is ranked by weekly downloads.
- Redrawn 30-day bars keep their scoped style, so the activity strip and the 30d cells stay visible. The handbook light theme uses light chrome, and status colors stay readable on white. Compare and portfolio tables widen each column to the numbers. The packaged app links to the privacy page.
- npm `stats()` keeps the daily rows it already downloaded on `extra.daily`. The table prints the GitHub tag, the release and asset counts, and a note when a total stopped at the page cap. `-r` may be repeated or comma-separated, and that list applies to the one command. The desktop Refresh button comes back after a successful refresh. Export CSV reads the saved snapshot, so Setup and Privacy can export it. Use published snapshot removes the saved portfolio and downloads the Pages snapshot. The handbook names the REST rate limit, the timeout, and `trustProxy`. The README says how to build the desktop app.
- The CLI reads `GITHUB_TOKEN` or `GH_TOKEN`, and `DOCKER_TOKEN`, when the config leaves those tokens unset. `--github-token` and `--docker-token` override the file and the environment, and the value is not written into the config or printed. `stats.bulk` and `stats.mine` keep rows that already arrived, list thrown names on `.errors`, and reject only when nothing usable came back. `--mine --json` still prints the package array, and those failures go to stderr. The packaged dashboard sums a registry's leaderboard when the rollup has no `total`, labels the snapshot by the path that wrote it, and fills the portfolio narrative from the saved rows. A refresh asks for every saved name. A desktop pull request builds the committed snapshot. The handbook says the site portfolio is six registry arrays plus an optional `npmMaintainer`, and that an explicit `registries` array, including an empty one, is the allowlist.

### Changed
- Dashboard (`site/`, not published): each fetch phase has a 6-minute budget and the whole fetch 30 minutes. A rate-limited registry falls back to its previous stats, marked stale, instead of holding the deploy for an hour.

## [3.4.0] - 2026-06-24

### Added
- **GitHub Releases provider** — a sixth registry. The package identifier is a repository slug (`owner/repo`); it reports the cumulative download count of all uploaded release assets (binaries, checksums, SBOMs) summed across every release, plus release/asset counts and the latest tag. Query it with `registry-stats owner/repo -r github`, or via `stats('github', 'owner/repo')`.
  - GitHub only counts manually-uploaded assets, not the auto-generated source archive, so source-only repos report `0`. The count is all-time cumulative (like NuGet/VS Code), so the dashboard derives weekly deltas from snapshot diffing.
  - A `githubToken` option (wired to the CI `GITHUB_TOKEN`) raises the API rate limit from 60 to 5000 requests/hour.
  - The dashboard now tracks 24 release-shipping repositories across both orgs.

## [3.3.1] - 2026-06-14

Dev-dependency security upgrade (esbuild/tsup/vitest/Astro). **No consumer-facing change:** the published package keeps **zero runtime dependencies** and the same build output (ESM + CJS + `.d.ts`). All changes are dev/build-time only.

### Security
- Eliminated the high/critical **esbuild** advisories ([GHSA-gv7w-rqvm-qjhr](https://github.com/advisories/GHSA-gv7w-rqvm-qjhr), [GHSA-g7r4-m6w7-qqqr](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr) — both patched in esbuild `0.28.1`) from **both** npm dependency trees by pinning `esbuild` to `^0.28.1` via `overrides` and upgrading the toolchain.
  - Engine: `tsup` `^8.0`→`^8.5`, `vitest` `^3`→`^4` (no test changes required). Restored the full-tree `npm audit --audit-level=high` gate in `ci.yml`, removing the temporary `--omit=dev` scope introduced in v3.3.0.
  - Dashboard (`site/`, not published): `astro` `5`→`6` + `@astrojs/starlight` `0.37`→`0.40` + `vite` pinned to `^7`, clearing all site high advisories — including three Astro-own CVEs (XSS in `define:vars`, allowlist bypass, server-island replay) that required the framework major. Added a `npm audit` gate to `pages.yml`.

## [3.3.0] - 2026-06-14

### Added
- Portfolio `diversityTrend` is now **computed** (half-window Gini comparison) instead of a hardcoded placeholder — reports whether download concentration is improving, stable, or declining.
- `stats.all()` / `stats.compare()` surface per-registry failures on an additive `errors` channel, and the CLI now warns on stderr when a registry query fails instead of silently dropping it.
- `serve` accepts `--host` (loopback by default) and `--cors <origin>` flags; `registerProvider()` validates provider `name`/`getStats`.
- Dashboard: WCAG-AA contrast in the light theme, reduced-motion support, ARIA live region + labels for the AI co-pilot and charts, and a stale-snapshot warning chip.

### Fixed
- Engine: centralized package-name validation across **all** public entry points (`stats.all`/`bulk`/`range`), closing a request-path-manipulation gap on the npm bulk path; the docker provider now rejects `..` traversal segments.
- REST server: binds to `127.0.0.1` by default; malformed percent-encoding returns 400 instead of hanging the connection; `X-Forwarded-For` is only trusted when `trustProxy` is set.
- Inference: corrected an off-by-one in day-of-week seasonality (the reported peak day was shifted by one).
- Dashboard/setup: base-path 404s fixed (Reset button, custom branding, in-content links); the portfolio validator no longer crashes on a literal `null`.
- Desktop: idempotent shutdown (no crash on File→Exit); the bundled dashboard's Pulse AI co-pilot now works in the native app (CSP `connect-src`); the root page serves correctly; About box reports the real version. The desktop test suite now builds and runs in CI (was unbuildable).
- Data pipeline: the 2-year history file is now committed by the daily refresh (it had been silently dropped since March); the nightly job fails loudly on a stale/failed fetch; concentration history is no longer poisoned by stale rows.

### Changed
- npm publishing moved to **Trusted Publishing (OIDC via `release.yml`)** — no long-lived tokens.

## [3.2.3] - 2026-03-28

### Fixed
- Security hardening: desktop path traversal, WebView2 navigation guard, CSP headers, server rate limiting + timeouts + security headers
- CDN SRI hashes, PAT moved to sessionStorage, innerHTML XSS fix
- Fetch error wrapping, config validation, package name sanitization
- npm throttle increased to 800ms preventing 429 rate limits on 91 scoped packages
- CI stabilized: live API tests gated behind LIVE_API=1, CLI tests use tsx

### Added
- 62 new tests (CLI, server, providers, inference, core, desktop)
- Inference engine: sample stddev, NaN guards, size cap, deterministic timestamps
- Build pipeline: schema validation, atomic writes, stale data warnings

## [3.2.2] - 2026-03-25

### Added
- `--version` / `-V` CLI flag (reads from package.json)
- 5 version consistency tests

## [3.2.1] - 2026-03-19

### Added
- **Package health scores** — 0–100 composite score (activity + consistency + growth + stability) with A–F letter grades per package
- **Actionable advice engine** — severity-tagged advice cards (critical/warning/info/success) with urgency levels, specific action steps, and affected package lists
- **Yearly progress tracking** — persistent history layer accumulates monthly per-package and weekly portfolio aggregates; portfolio trend chart with per-registry stacking
- **Interactive charts** — seventh chart added (portfolio trend stacked area); existing charts gain click-to-drill-down and scroll zoom/pan
- `computeHealthScore()`, `generateActionableAdvice()`, `computeYearlyProgress()` inference APIs
- `stats.mine()` API and `--mine <username>` CLI flag for npm maintainer discovery

### Changed
- `inferPortfolio()` now returns `healthScores` and `actionableAdvice` fields
- Dashboard upgraded from six to seven interactive charts

## [3.1.0] - 2026-03-19

### Added
- **AI inference engine** — zero-dependency, pure-math inference: forecast, anomaly detection, trend segmentation, seasonality, momentum scoring, recommendations
- **AI Inference Panel** in dashboard — portfolio momentum, risk score, 7-day forecast with confidence intervals, automated recommendations
- **Daily stats refresh** — CI workflow fetches stats daily at 06:00 UTC
- **Starlight handbook** — 8-page documentation site alongside landing page
- Dashboard UX polish: tab transitions, mobile hamburger nav, inference panel verification

### Fixed
- Docker Hub URL encoding for namespaced repos
- Stats snapshot preserved on fetch failure instead of zeroing out
- Stats snapshot committed back to repo after each fetch

### Changed
- CI pipeline added with paths-gated triggers
- Package tracking expanded (30+ new packages added)

## [3.0.0] - 2026-03-04

### Added
- **Pulse AI co-pilot** — complete rewrite of the AI chat into a named personality ("Pulse") with sharp, warm, concise voice
- **Streaming voice synthesis** — voice starts speaking as sentences arrive from the LLM, not after the full response completes
- **Web search** — Wikipedia API (zero setup, CORS-enabled) and optional SearXNG local Docker for broader web results; smart intent detection skips portfolio questions
- **Voice output** — 4 voices via mcp-voice-soundboard (George/Narrator, Bella/Assistant, Emma/Storyteller, Michael/Announcer) with auto-speak toggle
- **Fullscreen mode** — distraction-free chat with keyboard shortcut
- **GitHub org data connector** — optional PAT for org-level context injection (repos, stars, languages)
- **Auto-speak toggle** — persisted in localStorage, speaks responses automatically when enabled

### Changed
- Dashboard upgraded from "Registry Assistant" to "Pulse AI co-pilot" with richer system prompt and portfolio-aware context
- Voice playback uses Web Audio API (AudioContext) for Chrome autoplay policy compliance
- README and landing page updated; translations refreshed for all 7 languages

## [2.3.0] - 2026-03-03

### Changed
- Version bump for npm publish; MSIX desktop build

## [2.2.0] - 2026-03-02

### Added
- **Live refresh** — client-side fetch from npm and PyPI APIs with progress indicator, no rebuild needed
- **Export reports** — three-format dropdown (Executive PDF, LLM JSONL, Developer Markdown) with professional-quality output
- **Pulse panel redesign** — separated Established Movers (prev ≥ 50) from Emerging & New, added sparklines and executive summary

### Fixed
- Package discovery now reads full manifest (132 packages) instead of leaderboard subset (78)
- jsPDF CDN switched from cdnjs (empty 404 files) to jsdelivr
- PDF export rewrites emoji to colored bullet dots (Helvetica can't render emoji)
- Decliner deltas now show correct sign in Markdown export

### Changed
- Markdown export: right-aligned number columns, Top-5 concentration metric, trend labels, collapsible sparkline stats
- JSONL export: schema v2.0 envelope, nested scope/totals/health, mover signal classification, package velocity score
- No-data export UX: styled toast with Refresh-button pulse replaces raw alert()
- README updated with live refresh, export, and Pulse panel documentation
- Leaderboard cap raised from 100 to 250

## [2.1.0] - 2026-03-02

### Added
- **AI chat assistant** — Ollama-powered Registry Assistant on the Home tab with RAG context injection, streaming responses, model selector, conversation memory (localStorage), typing indicator, and offline fallback
- **Six interactive charts** (Analytics tab) — 30-day trend (aggregate / per-registry / top-5 toggles), registry share (polar area), portfolio risk (distribution histogram + Gini & P90), top-10 momentum, velocity tracker with sparklines, and 30-day heatmap with spike detection (>2σ)
- **Smart growth engine** — baseline threshold (prev < 20 → "🚀 Emerging"), percentage cap (> 500% → "▲ 500%+"), and damped velocity formula `(curr − prev) / √(prev + k)` applied consistently across all 8 display surfaces
- **Actionable insights panel** — auto-generated recommendations and "Needs Attention" alerts for declining packages
- **Help tab** — human-friendly guide covering every tab, key concepts (smart growth, velocity, spike detection, health score, confidence badges), AI assistant tips, data pipeline diagram, companion tools, and useful links
- **Setup page enhancements** — portfolio editor with validation, registry-sync companion section (install / audit / plan commands, detection grid, external links), and updated pipeline hint
- **Chat loading UX** — animated progress bar, elapsed time counter, send button spinner, model pre-warming on connect
- **Tabbed dashboard** — Home, Analytics, Leaderboard, and Help tabs with hash-based navigation

### Fixed
- `formatGrowth()` scope bug — function was defined in the runtime-refresh IIFE but called inside the chart-init IIFE, causing a ReferenceError that crashed the Velocity Tracker and 30-Day Heatmap

### Changed
- Dashboard restructured from single-page into four-tab layout
- Executive snapshot upgraded with health score (0–100), Shannon diversity index, and composite metric cards
- Leaderboard trend column now uses smart growth badges instead of raw percentages
- Landing page updated to reflect AI-powered dashboard features

## [2.0.0] - 2026-03-02

### Added
- Merged registry-pulse dashboard + desktop app into monorepo — registry-stats is now a complete platform (engine + dashboard + desktop)
- Snapshot-delta tracking for cumulative registries (Docker, VS Code, NuGet)
- Privacy policy and setup pages for dashboard
- AppNav and AppShell components for dashboard navigation
- WinUI 3 desktop app (MSIX) with WebView2 dashboard viewer — offline-capable with live stats refresh
- Desktop CI workflow for MSIX builds
- Repo structure section in README

### Changed
- Major version bump: scope expanded from library-only to full stats platform
- Dashboard upgraded to pulse version with richer UI and more tracked packages
- `fetch-stats.mjs` now persists snapshots for delta computation across builds
- README rewritten to reflect engine + dashboard + desktop architecture
- Package description updated for broader scope

## [1.2.1] - 2026-03-01

### Changed
- Executive snapshot now emits structured `narrativeLines` array (6 labeled rows with icons) alongside flat `narrative` string
- Each line includes richer context: runner-up package, delta counts, portfolio concentration verdict

## [1.2.0] - 2026-03-01

### Added
- Executive snapshot: rich one-sentence narrative (registry lead, top package, top gainer with delta, concentration, data confidence)
- Growth Pulse panel: precomputed top gainers, decliners, newly active packages
- Data Health panel: per-registry coverage, confidence badges (ok/partial/missing), expandable error details
- Per-row 30-day sparklines in leaderboard (npm only, CSS-only)
- `manifestCounts`, `fetchedCounts`, `errorsByRegistry`, `confidence`, `narrative`, and `movers` fields in stats.json payload
- `isNew` flag on packages (prev7=0 && last7>0); `trendPct` set to null for new packages to avoid infinity display

### Changed
- Dashboard restructured into two-column Pulse layout (Growth + Ops) replacing standalone Top Movers
- Concentration metric replaces "Active registries" summary card
- Updated timestamp is now relative ("5m ago") with hover for exact UTC

## [1.1.0] - 2026-03-01

### Added
- Static dashboard page at `/dashboard/` showing download stats across all registries
- Build-time fetch script (`site/scripts/fetch-stats.mjs`) generating pre-computed stats
- Weekly CI rebuild (Mondays 06:00 UTC) to keep dashboard data fresh
- Summary cards, per-registry breakdown bars, CSS-only 30-day sparkline, package leaderboard
- Dark/light theme support with system preference detection

### Changed
- Site now uses `file:..` devDependency for build-time registry queries
- Pages workflow builds library before site to support fetch script

## [1.0.0] - 2026-02-27

### Changed
- Promoted to v1.0.0 — production-stable release
- Shipcheck audit pass: SECURITY.md, threat model, structured errors, operator docs

## [0.4.1] - 2026-02-22

### Added
- Initial public release with multi-registry support
- CLI and programmatic API for npm, PyPI, NuGet, VS Code Marketplace, Docker Hub
- Time series, comparison, bulk queries, REST API server
- In-memory caching with TTL
- Config file support
- Landing page and translations
