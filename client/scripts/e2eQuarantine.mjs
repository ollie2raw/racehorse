#!/usr/bin/env node
/**
 * Helpers for the Playwright quarantine policy (docs/CODE_HEALTH_2026-12.md section 4c).
 *
 *   changed-specs   stdin: file paths changed by a PR (one per line, repo-relative).
 *                   stdout: the changed or new e2e spec files, relative to client/, one per line.
 *                   Used to run exactly those with --repeat-each=10 and no retries.
 *   summary FILE    FILE: a Playwright JSON report. stdout: a Markdown summary of the quarantined run, and
 *                   `::warning` lines for the failures so they show on the run page. Never exits non-zero for a failed
 *                   test: the quarantine job is deliberately not part of the CI Gate.
 *
 * A spec is quarantined by tagging its describe or test: `test.describe('title', { tag: '@quarantine' }, () => { ... })`.
 * playwright.config.ts excludes `@quarantine` from the blocking run and runs only those, with no retries, when
 * E2E_QUARANTINE=only (npm run e2e:quarantine).
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SPEC_RE = /^client\/e2e\/(?:.+\/)?[^/]+\.spec\.ts$/;

/**
 * Specs that cannot be repeated 10x against one server, with the reason. They touch the Daily Fritz store, which the e2e server keeps in
 * memory keyed by date (DAILY_FRITZ_MEMORY_STORE), so the second repeat finds the first one's attempt (see DF_SERIAL_DESKTOP_SPECS and the
 * mobile-390 split in playwright.config.ts). They still run once in the blocking job. Not verified spec by spec: this is the conservative
 * list from the config's own audit of shared state, and a spec can be removed once it is shown to repeat cleanly.
 */
export const REPEAT_EXEMPT = new Map([
  ['e2e/daily-fritz-v2.spec.ts', 'Daily Fritz store is date-keyed server state'],
  ['e2e/daily-fritz-server-restore.spec.ts', 'Daily Fritz store is date-keyed server state'],
  ['e2e/daily-fritz-render-loop.spec.ts', 'Daily Fritz store is date-keyed server state'],
  ['e2e/desktop-shell-regressions.spec.ts', 'Daily Fritz store is date-keyed server state'],
  ['e2e/mobile-390.spec.ts', 'its Daily Fritz tests start a real attempt in the date-keyed store'],
]);

/** All changed e2e spec files, relative to client/, sorted and de-duplicated. @param {string[]} changedFiles repo-relative paths */
function allChangedSpecs(changedFiles) {
  return [...new Set(changedFiles.map((f) => f.trim()).filter((f) => SPEC_RE.test(f)))]
    .sort()
    .map((f) => f.slice('client/'.length));
}

/** The changed specs to repeat: everything except REPEAT_EXEMPT. @param {string[]} changedFiles as printed by `git diff --name-only --no-renames --diff-filter=AM` */
export function changedSpecs(changedFiles) {
  return allChangedSpecs(changedFiles).filter((f) => !REPEAT_EXEMPT.has(f));
}

/** The changed specs that are exempt from the repeat, with the reason. @param {string[]} changedFiles */
export function exemptChangedSpecs(changedFiles) {
  return allChangedSpecs(changedFiles).filter((f) => REPEAT_EXEMPT.has(f)).map((f) => ({ spec: f, reason: REPEAT_EXEMPT.get(f) }));
}

/** Workflow commands are one line and treat % and newlines specially. @param {string} text */
export function escapeWorkflowCommand(text) {
  return String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/**
 * Flatten a Playwright JSON report into one row per test.
 * `outcome` is Playwright's own: expected (passed), unexpected (failed), flaky (passed on retry), skipped.
 * @param {any} report
 */
export function flattenReport(report) {
  const rows = [];
  const walk = (suite, titles) => {
    const here = suite.title ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const failing = (test.results ?? []).find((r) => r.status === 'failed' || r.status === 'timedOut');
        const message = String(failing?.error?.message ?? '').replace(/\x1b\[[0-9;]*m/g, '').split('\n').find((l) => l.trim()) ?? '';
        rows.push({
          file: spec.file ?? suite.file ?? '',
          title: [...here, spec.title].filter(Boolean).join(' > '),
          project: test.projectName ?? '',
          outcome: test.status,
          message: message.slice(0, 200),
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const suite of report?.suites ?? []) walk(suite, []);
  return rows;
}

/** @param {any} report */
export function summarizeQuarantine(report) {
  const rows = flattenReport(report);
  const count = (o) => rows.filter((r) => r.outcome === o).length;
  const failed = rows.filter((r) => r.outcome === 'unexpected' || r.outcome === 'flaky');
  const lines = [
    '## Quarantined Playwright specs (not part of the CI Gate)',
    '',
    `Run with retries 0. ${rows.length} test(s): ${count('expected')} passed, ${count('unexpected')} failed, ${count('skipped')} skipped.`,
    '',
  ];
  if (rows.length === 0) {
    lines.push('No test carries `@quarantine`. Nothing ran.');
  } else {
    lines.push('| Spec | Test | Project | Result | First error line |', '|---|---|---|---|---|');
    for (const r of rows) {
      const result = r.outcome === 'expected' ? 'passed' : r.outcome === 'unexpected' ? '**FAILED**' : r.outcome;
      lines.push(`| ${r.file} | ${r.title.replace(/\|/g, '/')} | ${r.project} | ${result} | ${r.message.replace(/\|/g, '/')} |`);
    }
  }
  lines.push('', 'Quarantine is for at most 7 days per spec; see docs/CODE_HEALTH_2026-12.md section 4c.');
  const warnings = failed.map((r) => `::warning title=Quarantined spec failed::${escapeWorkflowCommand(`${r.file} :: ${r.title}`)}`);
  return { markdown: lines.join('\n'), warnings, failed: failed.length, total: rows.length };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, arg] = process.argv.slice(2);
  if (mode === 'changed-specs') {
    const files = (await readStdin()).split('\n');
    for (const spec of changedSpecs(files)) console.log(spec);
    for (const { spec, reason } of exemptChangedSpecs(files)) console.error(`::notice title=Not repeated 10x::${escapeWorkflowCommand(`${spec}: ${reason}`)}`);
  } else if (mode === 'summary' && arg) {
    let report;
    try {
      report = JSON.parse(readFileSync(arg, 'utf8'));
    } catch (error) {
      console.log(`## Quarantined Playwright specs\n\nNo report was produced (${error instanceof Error ? error.message : error}).`);
      process.exit(0);
    }
    const { markdown, warnings } = summarizeQuarantine(report);
    console.log(markdown);
    for (const w of warnings) console.error(w);
  } else {
    console.error('usage: e2eQuarantine.mjs changed-specs < files | e2eQuarantine.mjs summary report.json');
    process.exit(2);
  }
}
