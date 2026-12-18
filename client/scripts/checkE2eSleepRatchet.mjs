#!/usr/bin/env node
/**
 * E2E sleep ratchet: per-file counts of `waitForTimeout(` in client/e2e may never go UP.
 *
 * A fixed sleep waits for time, not for the thing the test needs, so it is both too short on a slow runner (a flake) and too long on a
 * fast one. docs/CODE_HEALTH_2026-12.md found 148 of them across 36 files next to the flakiest specs. Rewriting them all at once is not
 * safe, so this compares against a committed baseline: a new file starts at zero, an existing file may keep what it has and may only
 * shrink. Wait on the condition instead (expect(locator), expect.poll, page.waitForFunction).
 *
 *   node scripts/checkE2eSleepRatchet.mjs            check (exit 1 on any increase)
 *   node scripts/checkE2eSleepRatchet.mjs --update   rewrite the baseline to the current counts
 *
 * Lowering a count never fails, but run --update in the same PR so the room it freed cannot be spent again later.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const E2E_DIR = join(CLIENT_ROOT, 'e2e');
const BASELINE_PATH = join(CLIENT_ROOT, 'e2e-sleep-baseline.json');

const SLEEP = /\bwaitForTimeout\s*\(/g;

/** Sleeps in one file's text. Comments are ignored, so a comment that explains why a sleep was removed does not count. */
export function countSleeps(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  return (code.match(SLEEP) ?? []).length;
}

/** Every file whose count went up against the baseline; a file missing from the baseline counts from zero. */
export function findRegressions(current, baseline) {
  const regressions = [];
  for (const [file, found] of Object.entries(current)) {
    const allowed = baseline[file] ?? 0;
    if (found > allowed) regressions.push({ file, allowed, found });
  }
  return regressions;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(?:ts|tsx|mjs|js)$/.test(entry)) out.push(path);
  }
  return out;
}

export function measureAll() {
  const result = {};
  for (const path of walk(E2E_DIR).sort()) {
    const count = countSleeps(readFileSync(path, 'utf8'));
    if (count > 0) result[relative(CLIENT_ROOT, path).split('\\').join('/')] = count;
  }
  return result;
}

function main() {
  const current = measureAll();
  if (process.argv.includes('--update')) {
    writeFileSync(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`e2e-sleep-ratchet: baseline written for ${Object.keys(current).length} files`);
    return;
  }
  if (!existsSync(BASELINE_PATH)) {
    console.error('e2e-sleep-ratchet: e2e-sleep-baseline.json is missing; run with --update');
    process.exit(1);
  }
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  const regressions = findRegressions(current, baseline);
  if (regressions.length > 0) {
    console.error('e2e-sleep-ratchet: these e2e files use MORE waitForTimeout() than the committed baseline allows:');
    for (const r of regressions) console.error(`  ${r.file}: ${r.found} (allowed ${r.allowed})`);
    console.error('Wait for the condition the test needs (expect(locator), expect.poll, page.waitForFunction), not for time. Never raise the baseline to make this pass.');
    process.exit(1);
  }
  const total = Object.values(current).reduce((a, n) => a + n, 0);
  console.log(`e2e-sleep-ratchet: OK (${total} sleeps in ${Object.keys(current).length} files)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
