#!/usr/bin/env node
/**
 * Production-build smoke (a devtool; CI does NOT run it).
 *
 * CI's Playwright shards use the Vite dev server, which never exercises Rollup's chunk graph. A bad manualChunks change can ship a
 * ReferenceError, a "Cannot access X before initialization" (circular chunk order) or a missing dynamic-import chunk that no CI job sees.
 * This serves a built `dist` (gzip, SPA fallback, /api answered 503) and drives it in headless Chromium as a signed-out guest:
 * Home (cold, then reload), the main hubs, the sign-in dialog, Play vs Fritz through setup, a started match and a few moves,
 * and finally `import()`s every JS chunk of the build so the lazy review/analyzer/lesson chunks are evaluated too.
 *
 *   npm run build --prefix client && node client/tooling/prod-smoke/prodSmoke.mjs [distDir] [--moves 4] [--lenient]
 *
 * Strict by default (pass --lenient only to debug a moved selector). Exit 1 on: a page error; ANY console.error that is not on the
 * allow-list below (the mocked /api 503s and the missing Supabase configuration are expected; everything else is a finding); a non-/api
 * 404 or failed request; a chunk that fails to evaluate; a step that could not be driven (a skipped step is a failure, not a pass); or a
 * Play vs Fritz match in which fewer than 3 moves were placed.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../package.json'));
const { chromium } = require('@playwright/test');
const args = process.argv.slice(2);
const dist = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(here, '../../dist'));
const moves = Number(args[args.indexOf('--moves') + 1]) || 4;
const strict = !args.includes('--lenient');
const MIN_MOVES = 3;
// console.error text that is expected here (ResizeObserver loop is Chromium layout noise the app logs): the mocked /api answers 503, and the build has no Supabase project configured.
// Known 404: this watermark is not shipped and BoardWatermark falls back to another image on error. Each such 404 also logs one console.error.
const ALLOWED_404 = [/\/arena-watermark-r\.webp$/];
let allowed404Logs = 0;
const ALLOWED_CONSOLE = [/Failed to load resource: the server responded with a status of 503/, /Supabase is not configured/i, /VITE_SUPABASE/, /ResizeObserver loop completed with undelivered notifications/];
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p.startsWith('/api') || p.startsWith('/league') || p.startsWith('/health')) { res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{}'); }
  let f = path.join(dist, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    // A missing file with an extension is a missing asset (so the 404 check can fire); only extension-less paths are SPA routes.
    if (path.extname(p)) { res.writeHead(404); return res.end('not found'); }
    f = path.join(dist, 'index.html');
  }
  const ext = path.extname(f);
  let body = fs.readFileSync(f);
  const h = { 'content-type': types[ext] ?? 'application/octet-stream', 'cache-control': 'no-store' };
  if (/\.(js|css|html|json|svg)$/.test(ext)) { body = zlib.gzipSync(body); h['content-encoding'] = 'gzip'; }
  res.writeHead(200, h); res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
await ctx.addInitScript(() => { try { localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage unavailable */ } });
const page = await ctx.newPage();
const fatal = [];
const notes = [];
let step = 'start';
page.on('pageerror', (e) => fatal.push(`[${step}] pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && /status of 404/.test(m.text()) && allowed404Logs > 0) { allowed404Logs -= 1; return; } if (m.type() === 'error' && !ALLOWED_CONSOLE.some((re) => re.test(m.text()))) fatal.push(`[${step}] console.error: ${m.text().slice(0, 300)}`); });
page.on('response', (r) => { if (r.status() !== 404 || /\/api\//.test(r.url())) return; if (ALLOWED_404.some((re) => re.test(r.url()))) { allowed404Logs += 1; return; } fatal.push(`[${step}] 404 ${r.url()}`); });
page.on('requestfailed', (r) => { if (!/\/api\//.test(r.url()) && !/net::ERR_ABORTED/.test(r.failure()?.errorText ?? '')) fatal.push(`[${step}] request failed ${r.url()} ${r.failure()?.errorText}`); });

const visited = [];
async function run(name, fn) {
  step = name;
  try { await fn(); visited.push(`OK    ${name}`); } catch (e) {
    const why = String(e.message).split('\n')[0].slice(0, 120);
    visited.push(`SKIP  ${name} (${why})`);
    if (strict) fatal.push(`[${name}] step could not be driven: ${why}`);
  }
}
const settle = () => page.waitForTimeout(1200);

await run('Home cold', async () => { await page.goto(base + '/'); await settle(); });
await run('Home reload (warm)', async () => { await page.reload(); await settle(); });
for (const [name, route] of [['Daily Fritz hub', '/daily-fritz'], ['Puzzle Rush hub', '/puzzle-rush'], ['Learn', '/learn'], ['Settings', '/settings'], ['Journey', '/journey'], ['Single Player hub', '/solo'], ['Saved games', '/games'], ['Stats', '/stats'], ['Legal (terms)', '/terms']]) {
  await run(name, async () => { await page.goto(base + route); await settle(); });
}
await run('Sign-in dialog', async () => {
  await page.goto(base + '/'); await settle();
  await page.getByRole('button', { name: /sign in to play|sign in|create account|guest/i }).first().click({ timeout: 4000 });
  await settle();
});
await run('Play vs Fritz setup', async () => {
  await page.goto(base + '/'); await settle();
  await page.getByText('Solo', { exact: true }).first().click({ timeout: 5000 });
  await page.getByText('Play vs Fritz', { exact: false }).first().click({ timeout: 5000 });
  await page.getByText('Start Match', { exact: false }).first().waitFor({ timeout: 10000 });
});
await run(`Play vs Fritz match, ${moves} moves`, async () => {
  const start = page.getByText('Start Match', { exact: false }).first();
  await start.click({ timeout: 5000 });
  await page.locator('.bot-match-screen, .game-screen').first().waitFor({ timeout: 20000 });
  const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
  const zone = page.locator('.placement-zone.active').first();
  const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
  const boneyard = page.locator('[class*="boneyard"]').first();
  let played = 0;
  for (let i = 0; i < 120 && played < moves; i += 1) {
    if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: 3000 }).catch(() => {});
    else if (await zone.isVisible().catch(() => false)) { if (await zone.click({ timeout: 3000 }).then(() => true, () => false)) played += 1; }
    else if (await playable.isVisible().catch(() => false)) await playable.click({ timeout: 3000 }).catch(() => {});
    else if (await boneyard.isVisible().catch(() => false)) await boneyard.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(800);
  }
  notes.push(`match: placed ${played} of ${moves} requested moves`);
  if (played < MIN_MOVES) { fatal.push(`[match] only ${played} move(s) placed, need at least ${MIN_MOVES}`); }
});
await run('Evaluate every JS chunk (import())', async () => {
  await page.goto(base + '/'); await settle();
  const files = fs.readdirSync(path.join(dist, 'assets')).filter((f) => f.endsWith('.js'));
  const failed = await page.evaluate(async (list) => {
    const out = [];
    for (const f of list) {
      // The review worker is a classic worker script, not a module that can be imported on the page.
      if (/^reviewWorker-/.test(f)) continue;
      try { await import(/* @vite-ignore */ `/assets/${f}`); } catch (e) { out.push(`${f}: ${e?.message ?? e}`); }
    }
    return out;
  }, files);
  notes.push(`chunks imported: ${files.length}, failed: ${failed.length}`);
  for (const f of failed) fatal.push(`[chunk import] ${f}`);
});

await browser.close(); server.close();
console.log(visited.join('\n')); console.log(notes.join('\n'));
if (fatal.length) { console.error(`\nFAIL: ${fatal.length} problem(s)\n${[...new Set(fatal)].join('\n')}`); process.exit(1); }
console.log('\nPASS: zero page errors, fatal console errors, 404s or failed chunks');
