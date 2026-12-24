#!/usr/bin/env node
/**
 * Diff coverage (REPORT-ONLY): what share of the executable client source lines a pull request ADDED OR CHANGED are run by the tests.
 * Wired into ci.yml as the non-blocking job `diff-coverage`; it writes to the job summary, never comments and never exits non-zero for a low number.
 * Decision record and how to make it blocking later: docs/ci-diff-coverage.md.
 *
 *   node scripts/diffCoverage.mjs files  --base origin/main            changed countable files, one per line (repo-relative)
 *   node scripts/diffCoverage.mjs report --base origin/main --lcov coverage-diff/lcov.info [--target 80]     markdown to stdout
 *
 * Counting rule: a changed line counts only if the lcov report has a DA record for it (an executable line). Comments, types and blank lines have none,
 * so they never lower the figure. A changed file with no lcov record at all is listed as "no coverage data" and is NOT counted as 0% or 100%.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DEFAULT_TARGET = 80;

export function isCountedSource(file) {
  if (!/^client\/src\/.+\.(ts|tsx)$/.test(file)) return false;
  if (/\.d\.ts$/.test(file) || /\.test\.(ts|tsx)$/.test(file) || /\.behaviorTests\.ts$/.test(file)) return false;
  if (file.startsWith('client/src/test/') || file.startsWith('client/src/devtools/')) return false;
  return true;
}

/** Parses `git diff -U0` output into Map<file, Set<added line number>>. Deleted files and remove-only hunks add nothing. */
export function parseAddedLines(diff) {
  const added = new Map();
  let file = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line === '+++ /dev/null' ? null : line.replace(/^\+\+\+ b\//, '');
      continue;
    }
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || !file) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count === 0) continue;
    if (!added.has(file)) added.set(file, new Set());
    for (let n = start; n < start + count; n += 1) added.get(file).add(n);
  }
  return added;
}

/** @returns {Map<string, Map<number, number>>} source file -> line -> hit count */
export function parseLcov(text) {
  const files = new Map();
  let current = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('SF:')) {
      current = new Map();
      files.set(line.slice(3).trim(), current);
    } else if (line.startsWith('DA:') && current) {
      const [lineNo, hits] = line.slice(3).split(',');
      current.set(Number(lineNo), Number(hits));
    }
  }
  return files;
}

function findRecord(lcov, file) {
  const relative = file.replace(/^client\//, '');
  if (lcov.has(relative)) return lcov.get(relative);
  for (const [source, record] of lcov) if (source === file || source.endsWith(`/${file}`) || source.endsWith(`/${relative}`)) return record;
  return null;
}

export function computeDiffCoverage(added, lcov) {
  let total = 0;
  let covered = 0;
  const files = [];
  const noData = [];
  for (const [file, lines] of [...added].sort(([a], [b]) => a.localeCompare(b))) {
    if (!isCountedSource(file)) continue;
    const record = findRecord(lcov, file);
    if (!record) {
      noData.push(file);
      continue;
    }
    let fileTotal = 0;
    let fileCovered = 0;
    const uncovered = [];
    for (const lineNo of [...lines].sort((a, b) => a - b)) {
      if (!record.has(lineNo)) continue;
      fileTotal += 1;
      if (record.get(lineNo) > 0) fileCovered += 1;
      else uncovered.push(lineNo);
    }
    if (fileTotal === 0) continue;
    total += fileTotal;
    covered += fileCovered;
    files.push({ file, covered: fileCovered, total: fileTotal, uncovered });
  }
  return { total, covered, percent: total === 0 ? null : (covered / total) * 100, files, noData };
}

const ranges = (lines) => {
  const out = [];
  for (const n of lines) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  const text = out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`));
  return text.length > 12 ? `${text.slice(0, 12).join(', ')}, ...` : text.join(', ');
};

export function renderSummary(result, target = DEFAULT_TARGET) {
  const lines = ['### Diff coverage (report-only)', ''];
  if (result.percent === null) {
    lines.push('No executable client source lines changed (or none with coverage data), so there is nothing to measure.');
  } else {
    const verdict = result.percent >= target ? `meets the ${target}% target` : `is below the ${target}% target`;
    lines.push(`**${result.percent.toFixed(1)}%** of ${result.total} changed executable lines are covered (${result.covered} of ${result.total}); this ${verdict}. This check is report-only and never fails a build.`);
    lines.push('', '| File | Covered | Uncovered lines |', '|---|---|---|');
    for (const f of result.files) lines.push(`| ${f.file} | ${f.covered}/${f.total} | ${ranges(f.uncovered) || '-'} |`);
  }
  if (result.noData.length > 0) lines.push('', `No coverage data (not counted): ${result.noData.join(', ')}`);
  lines.push('', 'Measured by running only the tests related to the changed files (`vitest --changed`), so lines covered only by unrelated tests read as uncovered. Target and how to make it blocking: `docs/ci-diff-coverage.md`.');
  return lines.join('\n');
}

const arg = (argv, name, fallback) => {
  const i = argv.indexOf(name);
  return i === -1 ? fallback : argv[i + 1];
};

function gitDiff(base) {
  return execFileSync('git', ['diff', '-U0', '--no-color', `${base}...HEAD`, '--', 'client/src'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function main(argv) {
  const [command] = argv;
  const base = arg(argv, '--base', 'origin/main');
  if (command === 'files') {
    const files = [...parseAddedLines(gitDiff(base)).keys()].filter(isCountedSource).sort();
    console.log(files.join('\n'));
    return 0;
  }
  if (command === 'report') {
    const lcovPath = arg(argv, '--lcov', null);
    const target = Number(arg(argv, '--target', DEFAULT_TARGET));
    let lcov = new Map();
    try {
      lcov = parseLcov(readFileSync(lcovPath, 'utf8'));
    } catch {
      console.log('### Diff coverage (report-only)\n\nNo coverage report was produced (the test run found no related tests or failed). Nothing measured; this check never fails a build.');
      return 0;
    }
    console.log(renderSummary(computeDiffCoverage(parseAddedLines(gitDiff(base)), lcov), target));
    return 0;
  }
  console.error('usage: diffCoverage.mjs files|report --base <ref> [--lcov <path>] [--target <n>]');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
