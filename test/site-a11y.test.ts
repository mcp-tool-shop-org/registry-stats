import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const ROOT = resolve(__dirname, '..');
const readSite = (rel: string) => readFileSync(resolve(ROOT, 'site', rel), 'utf8');

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fgHex: string, bgRgb: [number, number, number]): number {
  const l1 = relativeLuminance(hexToRgb(fgHex));
  const l2 = relativeLuminance(bgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function blendRgba(fgHex: string, alpha: number, bgHex: string): [number, number, number] {
  const [fr, fg, fb] = hexToRgb(fgHex);
  const [br, bg, bb] = hexToRgb(bgHex);
  return [
    Math.round(fr * alpha + br * (1 - alpha)),
    Math.round(fg * alpha + bg * (1 - alpha)),
    Math.round(fb * alpha + bb * (1 - alpha)),
  ];
}

function extractCssVar(cssBlock: string, varName: string): string {
  const re = new RegExp(`${varName}\\s*:\\s*(#[0-9a-fA-F]{3,6})`, 'i');
  const m = cssBlock.match(re);
  if (!m) throw new Error(`CSS variable ${varName} not found`);
  return m[1];
}

describe('site CSS — WCAG 2.2 AA contrast, reflow, focus & motion', () => {
  const globalCss = readSite('src/styles/global.css');
  const starlightCss = readSite('src/styles/starlight-custom.css');

  it('clears >= 4.5:1 light-mode contrast across all surfaces in global.css', () => {
    const lightBlock = globalCss.slice(globalCss.indexOf('[data-theme="light"]'));
    const surfaces: [string, [number, number, number]][] = [
      ['#ffffff', hexToRgb('#ffffff')],
      ['#f4f4f5', hexToRgb('#f4f4f5')],
      ['#e4e4e7', hexToRgb('#e4e4e7')],
    ];

    const dim = extractCssVar(lightBlock, '--color-dim');
    const accent = extractCssVar(lightBlock, '--color-accent');
    const success = extractCssVar(lightBlock, '--status-success');
    const warning = extractCssVar(lightBlock, '--status-warning');
    const danger = extractCssVar(lightBlock, '--status-danger');
    const info = extractCssVar(lightBlock, '--status-info');

    for (const [name, rgb] of surfaces) {
      expect(contrastRatio(dim, rgb), `--color-dim on ${name}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(accent, rgb), `--color-accent on ${name}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(success, rgb), `--status-success on ${name}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(warning, rgb), `--status-warning on ${name}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(danger, rgb), `--status-danger on ${name}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(info, rgb), `--status-info on ${name}`).toBeGreaterThanOrEqual(4.5);
    }

    // Danger text on bg-rose-500/20 (#f43f5e at 20% over #ffffff)
    const roseTint = blendRgba('#f43f5e', 0.2, '#ffffff');
    expect(contrastRatio(danger, roseTint), '--status-danger on bg-rose-500/20').toBeGreaterThanOrEqual(4.5);
    expect(globalCss).toContain('.status-info');
  });

  it('provides wrapping, focus-visible outline, table headers, and reduced-motion in global.css', () => {
    expect(globalCss).toMatch(/pre,\s*\[data-copy-card\] p\s*\{[\s\S]*white-space:\s*pre-wrap;[\s\S]*overflow-wrap:\s*anywhere;/);
    expect(globalCss).toMatch(/a:focus-visible[\s\S]*button:focus-visible[\s\S]*\[tabindex="0"\]:focus-visible[\s\S]*outline:\s*2px solid var\(--color-accent\)/);
    expect(globalCss).toContain('table th');
    expect(globalCss).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('clears Starlight light accent >= 4.5:1 and control border >= 3:1 in starlight-custom.css', () => {
    const darkBlock = starlightCss.slice(0, starlightCss.indexOf(":root[data-theme='light']"));
    const lightBlock = starlightCss.slice(starlightCss.indexOf(":root[data-theme='light']"));

    const lightAccent = extractCssVar(lightBlock, '--sl-color-accent');
    const lightAccentHigh = extractCssVar(lightBlock, '--sl-color-accent-high');
    const lightBorder = extractCssVar(lightBlock, '--sc-control-border');
    const darkBorder = extractCssVar(darkBlock, '--sc-control-border');

    expect(contrastRatio(lightAccent, hexToRgb('#ffffff'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightAccentHigh, hexToRgb('#ffffff'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightBorder, hexToRgb('#ffffff'))).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(lightBorder, hexToRgb('#f4f4f5'))).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(darkBorder, hexToRgb('#09090b'))).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(darkBorder, hexToRgb('#18181b'))).toBeGreaterThanOrEqual(3.0);

    expect(starlightCss).toContain('site-search button[data-open-modal]');
    expect(starlightCss).toContain('.expressive-code .copy button');
    expect(starlightCss).toMatch(/\.expressive-code pre,\s*\.sl-markdown-content pre\s*\{[\s\S]*white-space:\s*pre-wrap;/);
    expect(starlightCss).toContain('@media (prefers-reduced-motion: reduce)');
  });
});

describe('site landmarks, navigation, Search override & theme config', () => {
  const appShell = readSite('src/components/AppShell.astro');
  const appNav = readSite('src/components/AppNav.astro');
  const searchAstro = readSite('src/components/Search.astro');
  const astroConfig = readSite('astro.config.mjs');
  const sitePkg = JSON.parse(readSite('package.json'));
  const privacy = readSite('src/pages/privacy.astro');

  it('uses @mcptoolshop/site-theme ^2.4.1 and postcss-selector-parser override', () => {
    expect(sitePkg.dependencies['@mcptoolshop/site-theme']).toBe('^2.4.1');
    expect(sitePkg.overrides['postcss-selector-parser']).toBe('^7.2.1');
    expect(sitePkg.overrides['css-what']).toBeDefined();
    expect(sitePkg.overrides['domutils']).toBeDefined();
    expect(sitePkg.overrides['semver']).toBeDefined();
  });

  it('registers Starlight Search.astro override', () => {
    expect(astroConfig).toContain("Search: './src/components/Search.astro'");
    expect(searchAstro).toContain("site-search button[data-open-modal]");
    expect(searchAstro).toContain("btn.setAttribute('aria-label', text)");
  });

  it('renders skip link, header, main#main-content, and footer in AppShell', () => {
    const bodyIdx = appShell.indexOf('<body');
    const skipIdx = appShell.indexOf('href="#main-content"');
    const headerIdx = appShell.indexOf('<header>');
    const mainIdx = appShell.indexOf('<main id="main-content" tabindex="-1"');
    const footerIdx = appShell.indexOf('<footer');

    expect(skipIdx).toBeGreaterThan(bodyIdx);
    expect(headerIdx).toBeGreaterThan(skipIdx);
    expect(mainIdx).toBeGreaterThan(headerIdx);
    expect(footerIdx).toBeGreaterThan(mainIdx);
    expect(appShell).toContain('sr-only focus:not-sr-only');
    expect(privacy).toContain('<AppNav slot="header"');
  });

  it('implements accessible nav, dialogs, menus, theme checkmarks, and hidden SVGs in AppNav', () => {
    expect(appNav).toContain('<nav aria-label="Primary"');
    expect(appNav).toContain('aria-current={active === "dashboard" ? "page" : undefined}');
    expect(appNav).toContain('aria-current={active === "setup" ? "page" : undefined}');

    // #helpModal outside <nav>
    const navCloseIdx = appNav.indexOf('</nav>');
    const modalIdx = appNav.indexOf('id="helpModal"');
    expect(modalIdx).toBeGreaterThan(navCloseIdx);
    expect(appNav).toMatch(/id="helpModal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="helpModalTitle"/);
    expect(appNav).toContain('id="helpModalTitle"');
    expect(appNav).toContain('.inert = true');
    expect(appNav).toContain('e.key === "Tab"');
    expect(appNav).toContain('e.key === "Escape"');

    // Dropdown aria-expanded + aria-controls
    expect(appNav).toMatch(/id="nav-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="nav-mobile"/);
    expect(appNav).toMatch(/id="export-btn"[^>]*aria-expanded="false"[^>]*aria-controls="export-menu"/);
    expect(appNav).toMatch(/id="btn-theme"[^>]*aria-expanded="false"[^>]*aria-controls="theme-dropdown"/);

    // Theme selection aria-pressed + visible checkmark
    expect(appNav).toContain("btn.setAttribute('aria-pressed', String(isActive))");
    expect(appNav).toContain("check.textContent = isActive ? '\\u2713' : ''");

    // All SVGs hidden from AT
    const svgs = appNav.match(/<svg\b[^>]*>/g) ?? [];
    expect(svgs.length).toBeGreaterThan(0);
    for (const svg of svgs) {
      expect(svg).toContain('aria-hidden="true"');
      expect(svg).toContain('focusable="false"');
    }
  });
});

describe('dashboard.astro — lazy Chart.js, SSR guard & complete WCAG 2.2 AA', () => {
  const dashboard = readSite('src/pages/dashboard.astro');

  it('removes synchronous vendor script tags and lazily loads Chart.js via ensureChartLibs()', () => {
    expect(dashboard).not.toMatch(/<script[^>]+src="[^"]*vendor\/(hammer|chart)/i);
    expect(dashboard).toContain('function ensureChartLibs()');
    expect(dashboard).toContain("'vendor/hammer.min.js'");
    expect(dashboard).toContain("'vendor/chart.umd.min.js'");
    expect(dashboard).toContain("'vendor/chartjs-plugin-zoom.min.js'");
    expect(dashboard).not.toMatch(/cdn\.jsdelivr\.net[^\n]*(chart|hammer)/i);
  });

  it('always sets window.__rpCurrentData and skips redundant SSR hydration on matching fetchedAt', () => {
    expect(dashboard).toContain('window.__rpCurrentData = data;');
    expect(dashboard).toContain("document.querySelector('[data-fetched]')");
    expect(dashboard).toContain('if (ssrFetchedAt && data.fetchedAt === ssrFetchedAt) return;');
    expect(dashboard).toContain('window.__rpRefresh = function');
    expect(dashboard).toContain('window.__rpInitCharts = function');
  });

  it('uses <AppNav slot="header">, div[role=tablist], roving tabindex, and Arrow/Home/End keys', () => {
    expect(dashboard).toContain('<AppNav slot="header"');
    expect(dashboard).toMatch(/<div[^>]*role="tablist"[^>]*id="tab-bar"[^>]*aria-label="Dashboard sections"/);
    expect(dashboard).not.toMatch(/<nav[^>]*id="tab-bar"/);
    expect(dashboard).toContain("btn.setAttribute('tabindex', active ? '0' : '-1')");
    expect(dashboard).toContain("e.key === 'Home'");
    expect(dashboard).toContain("e.key === 'End'");
  });

  it('fixes light-mode urgency badges, trend summary classes, reset-zoom opacity, and search placeholder', () => {
    expect(dashboard).not.toContain('text-rose-300');
    expect(dashboard).not.toContain('text-amber-300');
    expect(dashboard).not.toContain('text-blue-300');
    expect(dashboard).toContain('bg-blue-500/15 status-info');
    expect(dashboard).not.toContain("color:#059669");
    expect(dashboard).not.toContain("color:#ef4444");
    expect(dashboard).not.toContain("color:#f59e0b");
    expect(dashboard).not.toMatch(/id="trend-reset-zoom"[^>]*opacity-60/);
    expect(dashboard).not.toContain('placeholder:text-dim/40');
    expect(dashboard).not.toContain('focus:outline-none');
  });

  it('provides fullscreen chat dialog semantics, labeled controls, icon buttons, 24px targets, and live regions', () => {
    // Fullscreen dialog
    expect(dashboard).toContain("chatSection.setAttribute('role', 'dialog')");
    expect(dashboard).toContain("chatSection.setAttribute('aria-modal', 'true')");
    expect(dashboard).toContain("chatSection.setAttribute('aria-label', 'Pulse chat')");
    expect(dashboard).toContain('setChatBackgroundInert(true)');

    // Labels
    expect(dashboard).toMatch(/<select id="ollama-model"[^>]*aria-label="/);
    expect(dashboard).toMatch(/<select id="voice-select"[^>]*aria-label="/);
    expect(dashboard).toContain('<label for="gh-pat-input"');
    expect(dashboard).toContain('<label for="searx-url-input"');

    // Icon buttons + states + 24px targets
    expect(dashboard).toMatch(/<button type="button" id="voice-auto-btn"[^>]*aria-label="[^"]+"[^>]*aria-pressed="true"[^>]*min-w-6 min-h-6/);
    expect(dashboard).toMatch(/<button type="button" id="chat-settings-btn"[^>]*aria-label="[^"]+"[^>]*aria-expanded="false"[^>]*aria-controls="chat-settings-panel"[^>]*min-w-6 min-h-6/);
    expect(dashboard).toMatch(/<button type="button" id="chat-fullscreen-btn"[^>]*aria-label="[^"]+"[^>]*aria-pressed="false"[^>]*min-w-6 min-h-6/);
    expect(dashboard).toMatch(/\.voice-speak-btn\s*\{[\s\S]*min-width:\s*24px;[\s\S]*min-height:\s*24px;/);
    const speakBuilders = dashboard.match(/aria-label', 'Speak this response'/g) ?? [];
    expect(speakBuilders.length).toBe(2);

    // Live regions + search debounce
    expect(dashboard).toMatch(/id="chat-progress-label"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
    expect(dashboard).toMatch(/role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*>\s*Showing <span id="leaderboard-count"/);
    expect(dashboard).toMatch(/id="gh-pat-status"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
    expect(dashboard).toContain('}, 300);');
  });

  it('links all 7 Chart.js canvases to collapsible accessible data tables and keyboard controls', () => {
    const chartIds = [
      'chart-forecast',
      'chart-yearly',
      'chart-trend',
      'chart-share',
      'chart-distribution',
      'chart-top10',
      'chart-heatmap',
    ];
    for (const id of chartIds) {
      expect(dashboard).toContain(`id="${id}"`);
      expect(dashboard).toContain(`aria-describedby="${id}-table-desc"`);
      expect(dashboard).toContain(`id="${id}-table-desc"`);
    }
    expect(dashboard).toContain('function renderAccessibleTable(');

    // Heatmap keyboard access & cleanup
    expect(dashboard).toMatch(/<canvas id="chart-heatmap"[^>]*tabindex="0"/);
    expect(dashboard).toContain('id="heatmap-live"');
    expect(dashboard).toContain("e.key === 'ArrowRight'");
    expect(dashboard).toContain("hcPre.removeEventListener('keydown'");

    // Sparkline keyboard access & live readout
    expect(dashboard).toContain('id="sparkline-readout"');
    expect(dashboard).toMatch(/class="spark"\s+tabindex="0"/);
    expect(dashboard).toContain("s.setAttribute('tabindex', '0')");

    // Velocity Tracker keyboard scrollable region
    expect(dashboard).toMatch(/id="velocity-list"[^>]*tabindex="0"[^>]*role="region"[^>]*aria-label="Velocity Tracker"/);
  });

  it('uses semantic headings, leaderboard caption/scope, explicit Data Health text, and hidden SVGs', () => {
    expect(dashboard).toContain('<h2 class="text-xs font-medium tracking-wide uppercase text-dim">Executive snapshot</h2>');
    expect(dashboard).toContain('<h3 class="text-sm font-semibold text-heading">7-Day Download Forecast</h3>');
    expect(dashboard).toContain('<h3 class="text-xs font-medium tracking-wide uppercase text-dim mb-2">Actionable Advice</h3>');
    expect(dashboard).toContain('<h3 class="text-xs font-medium tracking-wide uppercase text-dim mb-2">Package Health</h3>');
    expect(dashboard).toContain('<h3 class="text-sm font-semibold text-heading">Portfolio Trend</h3>');
    expect(dashboard).toContain('<h2 class="text-xs font-medium tracking-wide uppercase text-dim mb-3">Actionable Insights</h2>');
    expect(dashboard).toContain('<caption class="sr-only">Package download leaderboard</caption>');
    const thCols = dashboard.match(/<th scope="col"/g) ?? [];
    expect(thCols.length).toBeGreaterThanOrEqual(7);

    // Data Health explicit text labels
    expect(dashboard).toContain("label: 'OK'");
    expect(dashboard).toContain("label: 'Partial'");
    expect(dashboard).toContain("label: 'Missing'");

    // Every <svg> tag has aria-hidden="true" and focusable="false"
    const svgs = dashboard.match(/<svg\b[^>]*>/g) ?? [];
    expect(svgs.length).toBeGreaterThan(0);
    for (const svg of svgs) {
      expect(svg).toContain('aria-hidden="true"');
      expect(svg).toContain('focusable="false"');
    }
  });
});

describe('setup.astro — landmarks, labels, disabled link, contrast & live regions', () => {
  const setup = readSite('src/pages/setup.astro');

  it('uses AppNav header slot and avoids nested <main>', () => {
    expect(setup).toContain('<AppNav slot="header" active="setup"');
    expect(setup).not.toMatch(/<main\b/);
  });

  it('associates Tracked Portfolio heading/label with #editor and removes faint focus ring', () => {
    expect(setup).toMatch(/<h2[^>]*>\s*<label for="editor">Tracked Portfolio<\/label>\s*<\/h2>/);
    expect(setup).not.toContain('focus:outline-none');
  });

  it('uses data-href on disabled #btn-dashboard and restores href on unlock', () => {
    expect(setup).toMatch(/<a id="btn-dashboard" data-href=/);
    expect(setup).not.toMatch(/<a id="btn-dashboard"[^>]*\shref=/);
    expect(setup).toMatch(/id="btn-dashboard"[\s\S]*aria-disabled="true"[\s\S]*tabindex="-1"/);
    expect(setup).toContain("const targetHref = btnDashboard.getAttribute('data-href')");
    expect(setup).toContain("btnDashboard.setAttribute('href', targetHref)");
    expect(setup).toContain("btnDashboard.removeAttribute('aria-disabled')");
    expect(setup).toContain("btnDashboard.removeAttribute('tabindex')");
  });

  it('fixes light-mode contrast, mounted live regions, validation ARIA, and 24px button height', () => {
    expect(setup).not.toContain('text-blue-400');
    expect(setup).toContain('class="status-info"');
    expect(setup).not.toMatch(/text-dim\/(25|50|60)/);
    expect(setup).not.toContain('opacity-35');
    expect(setup).toMatch(/id="validation-msg"[^>]*role="status"[^>]*aria-live="polite"/);
    expect(setup).toMatch(/id="fetch-status"[^>]*role="status"[^>]*aria-live="polite"/);
    expect(setup).toContain("editor.setAttribute('aria-invalid', 'true')");
    expect(setup).toContain("editor.setAttribute('aria-describedby', 'validation-msg')");
    expect(setup).toContain("validationMsg.setAttribute('role', level === 'error' ? 'alert' : 'status')");
    expect(setup).toContain("editor.removeAttribute('aria-invalid')");
    expect(setup).toMatch(/id="btn-export-branding"[^>]*min-h-6/);
    expect(setup).toMatch(/id="fetch-output"[^>]*tabindex="0"[^>]*role="region"[^>]*aria-label="Refresh output log"/);
  });
});

describe('Wave GG5 — WCAG 2.2 AA & runtime efficiency regressions', () => {
  const dashboard = readSite('src/pages/dashboard.astro');
  const globalCss = readSite('src/styles/global.css');
  const starlightCss = readSite('src/styles/starlight-custom.css');
  const appNav = readSite('src/components/AppNav.astro');
  const searchAstro = readSite('src/components/Search.astro');
  const astroConfig = readSite('astro.config.mjs');

  it('makes #chat-messages keyboard-scrollable and protects 24px Pulse chat button targets', () => {
    expect(dashboard).toMatch(/id="chat-messages"[^>]*tabindex="0"/);
    expect(dashboard).toContain('flex flex-wrap items-center gap-2 sm:gap-3');
    expect(globalCss).toContain('.tab-panel .flex > :not(button):not([role="button"]):not(.shrink-0)');
    expect(globalCss).toMatch(/\.voice-speak-btn\s*\{[\s\S]*min-width:\s*24px;[\s\S]*min-height:\s*24px;/);
  });

  it('makes AppNav #helpModal scrollable at 200% zoom and small viewports', () => {
    expect(appNav).toMatch(/id="helpModal"[^>]*overflow-y-auto/);
    expect(appNav).toContain('max-h-[calc(100dvh-2rem)] overflow-y-auto');
  });

  it('makes Starlight & dashboard tables keyboard-scrollable and announces search result counts', () => {
    expect(astroConfig).toContain('accessibleTablesIntegration');
    expect(starlightCss).toContain('.sl-markdown-content .sl-table-scroll');
    expect(starlightCss).toContain('.sl-markdown-content .sl-table-scroll:focus-visible');
    expect(dashboard).toMatch(/<div class="overflow-x-auto" tabindex="0" role="region" aria-label="Package download leaderboard">/);
    expect(searchAstro).toContain('MutationObserver');
    expect(searchAstro).toContain('.pagefind-ui__message');
    expect(searchAstro).toContain('data-search-live');
  });

  it('preserves hydrated sparkline dimensions and gives leaderboard & velocity sparklines text alternatives', () => {
    expect(dashboard).toContain("cls.indexOf('astro-') === 0");
    expect(globalCss).toContain('.sparkline {');
    expect(globalCss).toContain('.row-spark {');
    expect(dashboard).toContain('30-day download trend for ');
    expect(dashboard).toContain('14-day download trend for ');
    expect(dashboard).toContain('aria-hidden="true"');
  });

  it('clears >= 3:1 SC 1.4.11 contrast for light-mode chart palette and outlined button boundaries', () => {
    const match = dashboard.match(/LIGHT_CHART_PALETTE\s*=\s*\[([^\]]+)\]/);
    expect(match).not.toBeNull();
    const colors = [...match![1].matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0]);
    expect(colors.length).toBeGreaterThanOrEqual(6);
    for (const c of colors) {
      expect(contrastRatio(c, hexToRgb('#ffffff')), `${c} on #ffffff`).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(c, hexToRgb('#f4f4f5')), `${c} on #f4f4f5`).toBeGreaterThanOrEqual(3.0);
    }

    expect(globalCss).toContain('header :is(button, a)[class*="border-edge"]');
    expect(globalCss).toContain('main :is(button, a)[class*="border-edge"]');
    expect(dashboard).toMatch(/\.trend-toggle\s*\{[\s\S]*border:\s*1px solid var\(--control-edge\)/);

    // Verify --control-edge clears >= 3:1 SC 1.4.11 on all dark and light surfaces
    const darkControlMatch = globalCss.match(/:root\s*\{\s*--control-edge:\s*(#[0-9a-fA-F]{3,6})/i);
    const lightControlMatch = globalCss.match(/\[data-theme="light"\]\s*\{\s*--control-edge:\s*(#[0-9a-fA-F]{3,6})/i);
    expect(darkControlMatch).not.toBeNull();
    expect(lightControlMatch).not.toBeNull();
    for (const bg of ['#09090b', '#18181b', '#27272a']) {
      expect(contrastRatio(darkControlMatch![1], hexToRgb(bg)), `dark --control-edge on ${bg}`).toBeGreaterThanOrEqual(3.0);
    }
    for (const bg of ['#ffffff', '#f4f4f5', '#e4e4e7']) {
      expect(contrastRatio(lightControlMatch![1], hexToRgb(bg)), `light --control-edge on ${bg}`).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('keeps Pulse chat settings close button at >= 24px target size', () => {
    expect(dashboard).toMatch(/id="chat-settings-close"[^>]*min-w-6 min-h-6/);
  });

  it('provides single-pointer & keyboard zoom/pan controls, hoverable/Escape heatmap tooltip, and connector live regions', () => {
    for (const id of [
      'trend-zoom-in', 'trend-zoom-out', 'trend-pan-left', 'trend-pan-right', 'trend-reset-zoom',
      'yearly-zoom-in', 'yearly-zoom-out', 'yearly-pan-left', 'yearly-pan-right', 'yearly-reset-zoom',
    ]) {
      expect(dashboard).toContain(`id="${id}"`);
    }
    expect(dashboard).toContain('function wireChartZoomPan(');
    expect(dashboard).not.toMatch(/id="heatmap-tooltip"[^>]*pointer-events-none/);
    expect(dashboard).toContain("e.key === 'Escape'");
    expect(dashboard).toContain("heatTooltip.addEventListener('mouseenter'");
    expect(dashboard).toMatch(/id="ollama-status"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
    expect(dashboard).toMatch(/id="voice-status-label"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
    expect(dashboard).toMatch(/id="searx-status-label"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
  });

  it('guards localhost service probes and avoids eager web stats.json re-fetch & unused #chart-data fields', () => {
    expect(dashboard).toContain('function isLocalHost()');
    expect(dashboard).toContain('function isHomeTabActive()');
    expect(dashboard).toContain('VOICE_MAX_POLL_FAILS');
    expect(dashboard).not.toContain('setInterval(checkVoiceServer');
    expect(dashboard).toContain('window.__rpEnsureData = ensureCurrentStats;');
    expect(dashboard).toContain('isDesktopOrLocalRuntime()');
    expect(dashboard).not.toContain('pkgForecasts');
  });
});
