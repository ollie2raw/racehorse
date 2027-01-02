#!/usr/bin/env node
/**
 * Live top-nav accent check (a devtool; NOT part of CI Gate, run by .github/workflows/live-nav-accent-check.yml on demand).
 *
 * Read-only, account-free, non-mutating: opens public routes of a deployed client in headless Chromium as a signed-out visitor and reads computed
 * styles. It never signs in, never clicks anything that writes, and sends no data anywhere. For each route and viewport it compares what the page
 * shows with the accent that mode should use, resolved from the page's OWN :root custom properties (so a changed token value cannot cause a false FAIL):
 *   top-nav selected tab text, tab underline, brand ring (desktop and phone), rating star (only rendered when signed in), phone bottom-bar active label.
 *
 *   node client/tooling/live-nav-accent/liveNavAccentCheck.mjs [--base-url https://playracehorse.com] [--expect-sha <commit>] [--summary <file>] [--self-test-fail]
 *
 * Exit 1 only when a row is FAIL. UNREACHABLE (route needs sign-in, element not rendered for a visitor, tab hidden at this width) never fails the run.
 * --self-test-fail inverts the Multiplayer expectation to prove the script can produce FAIL.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../package.json'));
const { chromium } = require('@playwright/test');

const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const baseUrl = String(opt('--base-url', 'https://playracehorse.com')).replace(/\/+$/, '');
const expectSha = opt('--expect-sha', '')?.trim();
const summaryFile = opt('--summary', process.env.GITHUB_STEP_SUMMARY || '');
const selfTestFail = argv.includes('--self-test-fail');

// mode label, public route, expected accent token (resolved on the page), whether a primary tab should be active.
const MODES = [
  { mode: 'Multiplayer', route: '/multiplayer', token: '--tier-standard', colour: 'blue', tab: 'Multiplayer' },
  { mode: 'Single Player', route: '/solo', token: '--tier-master', colour: 'purple', tab: 'Single Player' },
  { mode: 'Tournament', route: '/tournament', token: '--accent-orange', colour: 'orange', tab: 'Tournament' },
  { mode: 'Social', route: '/social', token: '--accent-teal', colour: 'teal', tab: 'Social' },
  { mode: 'Learn', route: '/learn', token: '--tier-rookie', colour: 'green', tab: 'Learn' },
  { mode: 'Daily Fritz', route: '/daily-fritz', token: '--tier-elite', colour: 'gold', tab: 'Single Player' },
  { mode: 'Puzzle Rush', route: '/puzzle-rush', token: '--tier-standard', colour: 'blue', tab: null },
];
const VIEWPORTS = [
  { name: '1280x800', width: 1280, height: 800, desktop: true },
  { name: '390x844', width: 390, height: 844, desktop: false },
];

const rows = [];
const add = (r) => rows.push(r);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readPage(page, spec) {
  return page.evaluate(
    ({ token, selfTest }) => {
      // Resolve a CSS expression to a computed colour by applying it to a throwaway element inside the nav (same custom-property scope).
      const probe = (expr, prop) => {
        const host = document.querySelector('nav[aria-label="Top navigation"]') || document.body;
        const el = document.createElement('span');
        el.style.position = 'absolute';
        el.style.visibility = 'hidden';
        if (prop === 'border-color') el.style.border = '1px solid ' + expr;
        else el.style.setProperty(prop, expr);
        host.appendChild(el);
        const out = getComputedStyle(el).getPropertyValue(prop === 'border-color' ? 'border-top-color' : prop);
        el.remove();
        return out;
      };
      const nav = document.querySelector('nav[aria-label="Top navigation"]');
      if (!nav) return { noNav: true, path: location.pathname };
      const tokenValue = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
      const exprFor = (t) => (selfTest && t === '--tier-standard' ? 'var(--tier-master)' : `var(${t})`);
      const expected = probe(exprFor(token), 'color');
      const expectedRing = probe(`color-mix(in srgb, ${exprFor(token)} 60%, transparent)`, 'border-color');
      const out = { path: location.pathname, tokenValue, expected, expectedRing };
      const ring = nav.querySelector('.rh-nav-brand img[alt="Racehorse Logo"]')?.parentElement;
      out.ring = ring ? getComputedStyle(ring).borderTopColor : null;
      const star = nav.querySelector('svg.rh-nav-stat-icon');
      out.star = star ? getComputedStyle(star).fill : null;
      const center = nav.querySelector('.rh-nav-center-desktop');
      out.centerVisible = !!center && getComputedStyle(center).display !== 'none';
      const active = nav.querySelector('.rh-nav-tab[aria-current="page"]');
      out.activeTabLabel = active ? active.firstChild?.textContent?.trim() : null;
      out.tabText = active ? getComputedStyle(active).color : null;
      const underline = active?.querySelector('.rh-glow-underline');
      out.underline = underline ? probe(underline.style.getPropertyValue('--rh-glow-underline-color') || 'transparent', 'color') : null;
      const bar = document.querySelector('nav[aria-label="Primary sections"] .rh-bottom-tab.is-active .rh-bottom-tab__label');
      out.barLabel = bar ? getComputedStyle(bar).color : null;
      out.barLabelText = bar ? bar.textContent?.trim() : null;
      return out;
    },
    { token: spec.token, selfTest: selfTestFail },
  );
}

const compare = (spec, vp, element, expected, got, unreachableReason) => {
  const base = { mode: spec.mode, route: spec.route, viewport: vp.name, element, expected: `${spec.colour} ${expected ?? ''}`.trim() };
  if (unreachableReason) return add({ ...base, got: '-', status: 'UNREACHABLE', note: unreachableReason });
  add({ ...base, got, status: got === expected ? 'PASS' : 'FAIL', note: '' });
};

async function checkMode(browser, spec, vp) {
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  // Welcome modal and cookie-style first-visit state are local only; set the same flag the e2e config sets so the nav is not covered.
  await context.addInitScript(() => { try { localStorage.setItem('hasSeenWelcome', '1'); } catch { /* ignore */ } });
  const page = await context.newPage();
  try {
    const res = await page.goto(baseUrl + spec.route, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (res && res.status() >= 400) {
      for (const el of ['tab text', 'underline', 'ring', 'star']) compare(spec, vp, el, '', '', `HTTP ${res.status()} (bot challenge or error page)`);
      return;
    }
    await page.waitForSelector('nav[aria-label="Top navigation"]', { timeout: 30000 }).catch(() => {});
    // Let the lazy screen mount, register its accent and finish the 150-300 ms colour transitions; settle when two reads agree.
    let data = null;
    let prev = '';
    for (let i = 0; i < 20; i += 1) {
      await sleep(500);
      data = await readPage(page, spec);
      const snap = JSON.stringify(data);
      if (!data.noNav && snap === prev && (spec.tab === null || !vp.desktop || data.activeTabLabel)) break;
      prev = snap;
    }
    if (!data || data.noNav) {
      for (const el of ['tab text', 'underline', 'ring', 'star']) compare(spec, vp, el, '', '', 'top nav not rendered (sign-in gate, redirect or challenge page)');
      return;
    }
    const redirected = data.path.replace(/\/+$/, '') !== spec.route;
    const why = redirected ? `route redirected to ${data.path} (needs sign-in or is gated)` : '';
    if (vp.desktop) {
      if (spec.tab === null) {
        compare(spec, vp, 'tab text', '', '', 'no primary tab is active on this screen by design');
        compare(spec, vp, 'underline', '', '', 'no primary tab is active on this screen by design');
      } else if (!data.activeTabLabel) {
        const r = why || `no active "${spec.tab}" tab (tab not shown: feature off or screen gated)`;
        compare(spec, vp, 'tab text', '', '', r);
        compare(spec, vp, 'underline', '', '', r);
      } else {
        const wrongTab = data.activeTabLabel !== spec.tab;
        const r = wrongTab ? `active tab is "${data.activeTabLabel}", expected "${spec.tab}"` : why;
        if (wrongTab) add({ mode: spec.mode, route: spec.route, viewport: vp.name, element: 'active tab label', expected: spec.tab, got: data.activeTabLabel, status: 'FAIL', note: '' });
        compare(spec, vp, 'tab text', data.expected, data.tabText, r && !wrongTab ? r : '');
        compare(spec, vp, 'underline', data.expected, data.underline, r && !wrongTab ? r : '');
      }
    } else {
      compare(spec, vp, 'tab text', '', '', 'top-nav tabs are desktop-only; phone uses the bottom bar');
      compare(spec, vp, 'underline', '', '', 'top-nav tabs are desktop-only; phone uses the bottom bar');
      if (spec.tab === null) compare(spec, vp, 'bottom-bar label', '', '', 'no primary tab is active on this screen by design');
      else if (!data.barLabel) compare(spec, vp, 'bottom-bar label', '', '', why || 'bottom bar not rendered or no active item');
      else compare(spec, vp, 'bottom-bar label', data.expected, data.barLabel, why);
    }
    compare(spec, vp, 'brand ring', data.expectedRing, data.ring, data.ring ? why : 'ring not found');
    compare(spec, vp, 'rating star', data.expected, data.star, data.star ? why : 'not rendered for a signed-out visitor (rating block needs an account); owner checks by eye');
  } catch (err) {
    for (const el of ['tab text', 'underline', 'ring', 'star']) compare(spec, vp, el, '', '', `could not load: ${String(err?.message ?? err).split('\n')[0]}`);
  } finally {
    await context.close();
  }
}

async function deployMarkers() {
  const lines = [];
  try {
    const res = await fetch(baseUrl + '/', { headers: { 'user-agent': 'racehorse-live-nav-accent-check (read-only)' } });
    const html = await res.text();
    lines.push(`index.html: HTTP ${res.status}`);
    for (const h of ['etag', 'last-modified', 'age', 'x-vercel-cache']) if (res.headers.get(h)) lines.push(`header ${h}: ${res.headers.get(h)}`);
    const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]))];
    lines.push(`asset hashes (${assets.length}): ${assets.join(', ') || 'none found'}`);
    const metas = [...html.matchAll(/<meta[^>]+name="(?:version|build|commit|release|deployment)[^"]*"[^>]*>/gi)].map((m) => m[0]);
    lines.push(`commit/version meta tags: ${metas.join(' ') || 'none'}`);
    if (expectSha) {
      let hit = false;
      for (const a of assets.filter((x) => x.endsWith('.js'))) {
        const t = await (await fetch(baseUrl + a)).text();
        if (t.includes(expectSha) || t.includes(expectSha.slice(0, 12))) { hit = true; break; }
      }
      lines.push(`expected commit ${expectSha.slice(0, 12)} found in script assets: ${hit ? 'yes' : 'NO (stale deploy, or build without VITE_APP_VERSION)'}`);
    } else {
      lines.push('commit tie: the deploy sha is baked into a script asset; pass --expect-sha to test for it (not printed otherwise)');
    }
  } catch (err) {
    lines.push(`could not read index.html: ${String(err?.message ?? err).split('\n')[0]}`);
  }
  return lines;
}

const markers = await deployMarkers();
const browser = await chromium.launch();
for (const vp of VIEWPORTS) for (const spec of MODES) await checkMode(browser, spec, vp);
await browser.close();

const esc = (s) => String(s).replace(/\|/g, '\\|');
const table = [
  '| mode | route | viewport | element | expected | got | result | note |',
  '|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${esc(r.mode)} | ${esc(r.route)} | ${r.viewport} | ${esc(r.element)} | ${esc(r.expected)} | ${esc(r.got)} | ${r.status} | ${esc(r.note)} |`),
].join('\n');
const count = (s) => rows.filter((r) => r.status === s).length;
const report = [
  `## Live nav accent check: ${baseUrl}${selfTestFail ? ' (SELF-TEST: wrong expectation on purpose)' : ''}`,
  '',
  `PASS ${count('PASS')}, FAIL ${count('FAIL')}, UNREACHABLE ${count('UNREACHABLE')}`,
  '',
  '### Deploy markers',
  ...markers.map((m) => `- ${m}`),
  '',
  table,
  '',
  'Read-only: signed-out visitor, public routes, computed styles only. Expected colours are resolved from the page\'s own :root tokens. Rows marked UNREACHABLE need a signed-in account (or a width where the element is not drawn) and are for the owner to check by eye.',
].join('\n');
console.log(report);
if (summaryFile) fs.appendFileSync(summaryFile, report + '\n');
process.exit(count('FAIL') > 0 ? 1 : 0);
