#!/usr/bin/env node
/**
 * iOS-mode bundle check for the TestFlight preflight (scripts/testflightPreflight.sh).
 *
 * `bundle-ratchet-baseline.json` is the CI WEB build. An iOS-mode build (`vite build --mode ios`) is larger for known reasons, so the
 * web ratchet always reports growth on it: that is not a regression. This script compares an iOS-mode build against the web baseline
 * PLUS a small, explicit allowance for the documented iOS-only delta (see docs/ops/ios-bundle-growth-check-2026-12-24.md). Anything
 * past the allowance, any other chunk that grew, and any other new large chunk is still a failure. The real gate for web growth stays
 * the CI-equivalent web build plus `checkBundleRatchet.mjs`.
 *
 *   node scripts/checkIosBundleDelta.mjs [distDir]    (default: dist; exit 1 on a problem beyond the allowance)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findGrowth, summarise } from './checkBundleRatchet.mjs';

const CLIENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Bytes the iOS-mode build may add on top of the web baseline. `chunks`: extra bytes allowed on a chunk the baseline tracks.
 * `newChunks`: absolute maximum for a large chunk the web build does not have. `total`: extra bytes allowed in total JS.
 * Measured 2026-12-28 on a clean-source iOS-mode build (Node 24, inert VITE_* values, shared node_modules) against the web baseline:
 * BotMatchScreen +13,037 B; total JS -435,374 B (iOS leaves out the hidden surfaces, so it is SMALLER overall); no `module` chunk with inert values.
 * With the real `.env.ios` the PostHog `module` chunk (about 270 kB, from docs/ops/ios-bundle-growth-check-2026-12-24.md, not re-measured here)
 * appears, so `total` is set to -150,000 (measured -435,374 plus that chunk is about -165,000, leaving about 15 kB of headroom) and `module`
 * is capped at 280,000 B.
 */
export const IOS_ALLOWANCE = { total: -150_000, chunks: { BotMatchScreen: 13_100 }, newChunks: { module: 280_000 } };

/** The web baseline with the iOS allowance added. Pure. */
export function adjustedBaseline(baseline, allowance) {
  const chunks = { ...baseline.chunks };
  for (const [stem, extra] of Object.entries(allowance.chunks ?? {})) chunks[stem] = (chunks[stem] ?? 0) + extra;
  for (const [stem, max] of Object.entries(allowance.newChunks ?? {})) chunks[stem] = max;
  return { ...baseline, total: baseline.total + (allowance.total ?? 0), chunks };
}

/** Problems of an iOS-mode summary against the web baseline plus the allowance. */
export function findIosProblems(current, baseline, allowance = IOS_ALLOWANCE) {
  return findGrowth(current, adjustedBaseline(baseline, allowance));
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;

function main() {
  const dist = resolve(process.argv[2] ?? join(CLIENT_ROOT, 'dist'));
  const assets = join(dist, 'assets');
  const files = readdirSync(assets)
    .filter((f) => f.endsWith('.js'))
    .map((file) => ({ file, size: statSync(join(assets, file)).size }));
  const current = summarise(files);
  const baseline = JSON.parse(readFileSync(join(CLIENT_ROOT, 'bundle-ratchet-baseline.json'), 'utf8'));
  const problems = findIosProblems(current, baseline);
  for (const [stem, extra] of Object.entries(IOS_ALLOWANCE.chunks)) {
    console.log(`ios-bundle: INFO ${stem} ${kb(current.chunks[stem] ?? 0)} vs web baseline ${kb(baseline.chunks[stem] ?? 0)} (allowed +${kb(extra)})`);
  }
  for (const [stem, max] of Object.entries(IOS_ALLOWANCE.newChunks)) {
    console.log(`ios-bundle: INFO ${stem} ${kb(current.chunks[stem] ?? 0)} (iOS-only chunk, allowed up to ${kb(max)})`);
  }
  console.log(`ios-bundle: INFO total JS ${kb(current.total)} vs web baseline ${kb(baseline.total)} (allowed ${IOS_ALLOWANCE.total >= 0 ? "+" : "-"}${kb(Math.abs(IOS_ALLOWANCE.total))})`);
  if (problems.length > 0) {
    for (const p of problems) {
      console.error(
        p.allowed === null
          ? `ios-bundle: unexpected new chunk "${p.name}" is ${kb(p.found)}`
          : `ios-bundle: ${p.name} is ${kb(p.found)}, past web baseline plus the iOS allowance (${kb(p.allowed)})`,
      );
    }
    process.exit(1);
  }
  console.log('ios-bundle: OK (within the web baseline plus the documented iOS-only delta; the web ratchet is the CI gate)');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
