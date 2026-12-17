# Contributing to registry-stats

Thanks for considering a contribution. `registry-stats` is a zero-runtime-dependency TypeScript engine (library, CLI, and REST server), an Astro dashboard, and a Windows desktop app (`Registry Pulse`) for querying download statistics across npm, PyPI, NuGet, the VS Code Marketplace, Docker Hub, and GitHub Releases.

Please review [SECURITY.md](./SECURITY.md) before modifying network calls, token handling, path handling, or server behavior.

---

## Development Setup

### Engine & CLI (root)

```bash
git clone https://github.com/mcp-tool-shop-org/registry-stats.git
cd registry-stats
npm ci
npm run build
npm run typecheck
npm test
```

### Dashboard (`site/`)

```bash
cd site
npm ci
node scripts/audit.mjs
npm run build
```

### Desktop App (`desktop/`, Windows)

```bash
dotnet test desktop/RegistryPulse.Tests/RegistryPulse.Tests.csproj -c Release
```

---

## Checks Before Opening a Pull Request

- `npm audit --audit-level=high` reports 0 vulnerabilities.
- `npm run typecheck` (`tsc --noEmit`) passes cleanly.
- `npm test` passes with coverage meeting the thresholds in `vitest.config.ts` (90% lines/statements/functions).
- `npm run build` succeeds.
- If files were added, removed, or modified, verify architecture boundaries with `npx --yes @dogfood-lab/atlas@1.28.0 check` (and update `atlas/` if needed).
- If modifying `site/` or `desktop/`, also run `site/scripts/audit.mjs`, `site` build, and `dotnet test`.
- Keep PRs focused, add unit or property-based tests for bug fixes and new behavior, and avoid committing secrets, tokens, or local paths.
