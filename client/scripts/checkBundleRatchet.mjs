#!/usr/bin/env node
/**
 * Bundle ratchet: the built JS may not quietly grow. `check-bundle-size.mjs` holds a few hand-set ceilings that are far
 * above today's sizes (index limit 700 kB against ~564 kB), so a chunk can gain 100 kB before anything fails. This compares
 * against a committed baseline of what each chunk weighs now: a chunk may keep its size and may only shrink.
 *
 *   node scripts/checkBundleRatchet.mjs            check dist/assets (exit 1 on growth)
 *   node scripts/checkBundleRatchet.mjs --update   rewrite the baseline to the current sizes
 *
 * Chunks are matched by their name without the content hash. Only chunks of TRACKED_MIN_BYTES or more are listed one by
 * one; everything smaller is covered by the total. A new large chunk fails on purpose: splitting code out is fine, but it
 * should be a visible decision, so run --update in the same PR and say why. Shrinking never fails; run --update in the
 * same PR so the room it freed cannot be spent again later.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { checkBuiltCssOrder } from './cssOrderCheck.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = join(CLIENT_ROOT, 'dist', 'assets');
const BASELINE_PATH = join(CLIENT_ROOT, 'bundle-ratchet-baseline.json');

/** Chunks at or above this size get their own line in the baseline. */
export const TRACKED_MIN_BYTES = 10_000;
/** The gzip figure also moves with the zlib build (a newer Node compresses the same bytes a little differently: 1.1 kB seen between a laptop and CI). */
export const GZIP_TOLERANCE_BYTES = 3_000;
/** Build-to-build wobble that is not growth (a different minifier pass, a hash length). */
export const TOLERANCE_BYTES = 1_000;

/** `index-BWsEKhTp.js` -> `index`; `lesson-v2-Cx1.js` -> `lesson-v2`. */
export function chunkStem(file) {
  return file.replace(/\.js$/, '').replace(/-[A-Za-z0-9_-]{8}$/, '');
}

/** `[{ file, size }]` -> `{ total, chunks: { stem: size } }`, listing only the chunks worth tracking. */
export function summarise(files) {
  const chunks = {};
  let total = 0;
  for (const { file, size } of files) {
    total += size;
    if (size < TRACKED_MIN_BYTES) continue;
    const stem = chunkStem(file);
    chunks[stem] = (chunks[stem] ?? 0) + size;
  }
  return { total, chunks };
}

/** Everything that grew past the baseline (plus tolerance), and every large chunk the baseline has never seen. */
export function findGrowth(current, baseline) {
  const problems = [];
  if (current.total > baseline.total + TOLERANCE_BYTES) {
    problems.push({ name: 'total JS', allowed: baseline.total, found: current.total });
  }
  for (const [stem, size] of Object.entries(current.chunks)) {
    const allowed = baseline.chunks[stem];
    if (allowed === undefined) problems.push({ name: stem, allowed: null, found: size });
    else if (size > allowed + TOLERANCE_BYTES) problems.push({ name: stem, allowed, found: size });
  }
  return problems;
}

/** Baseline entries that are now noticeably smaller, so the PR knows to lower them. */
export function findSlack(current, baseline) {
  const slack = [];
  if (current.total < baseline.total - TOLERANCE_BYTES) slack.push({ name: 'total JS', allowed: baseline.total, found: current.total });
  for (const [stem, allowed] of Object.entries(baseline.chunks)) {
    const size = current.chunks[stem] ?? 0;
    if (size < allowed - TOLERANCE_BYTES) slack.push({ name: stem, allowed, found: size });
  }
  return slack;
}

/** Chunk files the page's HTML, and then their own static imports, pull in. Dynamic `import()` is deliberately not followed. */
export function initialJsChunkFiles(html, readSource) {
  const seen = new Set();
  const queue = [];
  for (const m of html.matchAll(/<script[^>]*\ssrc="\/assets\/([^"]+\.js)"/g)) queue.push(m[1]);
  for (const m of html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="\/assets\/([^"]+\.js)"/g)) queue.push(m[1]);
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    const source = readSource(file);
    if (source === null) continue;
    seen.add(file);
    // `import{a}from"./x.js"`, `import"./x.js"` and `export{a}from"./x.js"`; a call such as `import("./x.js")` has a paren and is skipped.
    for (const m of source.matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:[^'"()]*?\s*from\s*)?["']\.\/([^"']+\.js)["']/g)) queue.push(m[1]);
  }
  return seen;
}

/** Stylesheet stems in the order index.html links them (the cascade order). */
export function eagerCssStems(html) {
  return [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="\/assets\/([^"]+\.css)"/g)].map((m) => m[1].replace(/\.css$/, '').replace(/-[A-Za-z0-9_-]{8}$/, ''));
}

/** Growth of the initial load, and any forbidden chunk in it. `section` is the baseline's `initialJs`; an old baseline without one is skipped. */
export function findInitialJsProblems(current, section) {
  if (!section) return [];
  const problems = [];
  if (current.files.length === 0) problems.push({ name: 'initial JS parse found no files', allowed: 1, found: 0 });
  if (current.gzip > section.gzip + GZIP_TOLERANCE_BYTES) {
    problems.push({ name: 'initial JS (gzip)', allowed: section.gzip, found: current.gzip });
  }
  // Raw bytes do not depend on the compressor, so this is the tight, machine-independent bound.
  if (section.raw !== undefined && current.raw !== undefined && current.raw > section.raw + TOLERANCE_BYTES) {
    problems.push({ name: 'initial JS (raw)', allowed: section.raw, found: current.raw });
  }
  // The eager stylesheets and their order are the cascade. Vite emits an imported chunk's CSS before the entry's own, so splitting the
  // global CSS between chunks reorders equal-specificity rules; a change here must be a reviewed decision (run --update and say why).
  if (section.eagerCss && current.css && JSON.stringify(current.css) !== JSON.stringify(section.eagerCss)) {
    problems.push({ name: `eager stylesheets changed from [${section.eagerCss.join(', ')}] to [${current.css.join(', ')}]`, allowed: 0, found: 1 });
  }
  for (const stem of section.forbidden ?? []) {
    if (current.files.some((f) => chunkStem(f) === stem)) problems.push({ name: `${stem} loaded up front`, allowed: 0, found: 1 });
  }
  return problems;
}

/** The built eager CSS must follow the source evaluation order (scripts/cssOrderCheck.mjs). Returns the problems (and prints them). */
function checkCssOrderOfDist() {
  const html = readFileSync(join(CLIENT_ROOT, 'dist', 'index.html'), 'utf8');
  const texts = [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="\/assets\/([^"]+\.css)"/g)].map((m) => readFileSync(join(ASSETS, m[1]), 'utf8'));
  const result = checkBuiltCssOrder(CLIENT_ROOT, texts);
  for (const p of result.problems) {
    console.error(`bundle-ratchet: CSS order: ${p.file} (first rule ${p.anchor}) is in the built CSS before an earlier-evaluated stylesheet; the cascade changed`);
  }
  if (result.problems.length > 0) console.error('Fix the import order or the manualChunks split in vite.config.ts so dist CSS follows module evaluation order (see scripts/cssOrderCheck.mjs).');
  else console.log(`bundle-ratchet: CSS order OK (${result.checked} of ${result.files} stylesheets anchored in evaluation order; not anchored: ${result.unanchored.join(', ') || 'none'})`);
  return result.problems;
}

function measureInitialJs() {
  const html = readFileSync(join(CLIENT_ROOT, 'dist', 'index.html'), 'utf8');
  const files = [...initialJsChunkFiles(html, (f) => (existsSync(join(ASSETS, f)) ? readFileSync(join(ASSETS, f), 'utf8') : null))];
  const gzip = files.reduce((sum, f) => sum + gzipSync(readFileSync(join(ASSETS, f))).length, 0);
  const raw = files.reduce((sum, f) => sum + statSync(join(ASSETS, f)).size, 0);
  return { gzip, raw, files, css: eagerCssStems(html) };
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;

function main() {
  const update = process.argv.includes('--update');
  if (!existsSync(ASSETS)) {
    console.error('bundle-ratchet: dist/assets is missing; run `npx vite build` first.');
    process.exit(1);
  }
  const files = readdirSync(ASSETS)
    .filter((f) => f.endsWith('.js'))
    .map((file) => ({ file, size: statSync(join(ASSETS, file)).size }));
  const current = summarise(files);

  if (update) {
    const sorted = Object.fromEntries(Object.entries(current.chunks).sort(([a], [b]) => a.localeCompare(b)));
    const previous = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : {};
    const initial = measureInitialJs();
    const initialJs = { raw: initial.raw, gzip: initial.gzip, forbidden: previous.initialJs?.forbidden ?? [], eagerCss: initial.css };
    writeFileSync(BASELINE_PATH, `${JSON.stringify({ total: current.total, initialJs, chunks: sorted }, null, 2)}\n`);
    console.log(`bundle-ratchet: baseline written (${kb(current.total)} total, ${Object.keys(sorted).length} tracked chunks)`);
    return;
  }

  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  const orderProblems = checkCssOrderOfDist();
  const initial = measureInitialJs();
  const growth = [...findGrowth(current, baseline), ...findInitialJsProblems(initial, baseline.initialJs)];
  if (growth.length > 0 || orderProblems.length > 0) {
    for (const g of growth) {
      console.error(
        g.name === 'initial JS parse found no files'
          ? 'bundle-ratchet: no entry script or modulepreload was found in dist/index.html; the initial-JS measure is broken, not small'
          : g.name.startsWith('eager stylesheets changed')
          ? `bundle-ratchet: ${g.name}; the cascade order depends on it (see vite.config.ts app-core)`
          : g.name.endsWith('loaded up front')
          ? `bundle-ratchet: ${g.name}; it must stay behind a dynamic import (see initialJs.forbidden in the baseline)`
          : g.allowed === null
          ? `bundle-ratchet: new chunk "${g.name}" is ${kb(g.found)}; run --update if it is intended`
          : `bundle-ratchet: ${g.name} grew from ${kb(g.allowed)} to ${kb(g.found)} (tolerance ${kb(TOLERANCE_BYTES)})`,
      );
    }
    if (growth.length > 0) console.error('Shrink it, or run `node scripts/checkBundleRatchet.mjs --update` and justify the growth in the PR.');
    process.exit(1);
  }
  for (const s of findSlack(current, baseline)) {
    console.log(`bundle-ratchet: ${s.name} is down to ${kb(s.found)} (baseline ${kb(s.allowed)}); run --update to lock it in`);
  }
  if (baseline.initialJs && initial.raw < (baseline.initialJs.raw ?? Infinity) - TOLERANCE_BYTES) {
    console.log(`bundle-ratchet: initial JS is down to ${kb(initial.gzip)} gzip (baseline ${kb(baseline.initialJs.gzip)}; raw ${kb(initial.raw)}); run --update to lock it in`);
  }
  console.log(`bundle-ratchet: OK (${kb(current.total)} total JS, ${kb(initial.gzip)} gzip initial JS across ${initial.files.length} chunks)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
