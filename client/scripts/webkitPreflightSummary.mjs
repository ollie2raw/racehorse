#!/usr/bin/env node
/** Markdown summary of a Playwright JSON report: one row per spec file with passed / failed / skipped / flaky counts, then the failing test titles. */
import { existsSync, readFileSync } from 'node:fs';

const [file, label = ''] = process.argv.slice(2);
if (!file || !existsSync(file)) {
  console.log(`### WebKit preflight ${label}\n\nNo report was written (the run stopped before the tests; see the job log).`);
  process.exit(0);
}
const report = JSON.parse(readFileSync(file, 'utf8'));
const rows = new Map();
const failures = [];
const walk = (suite, specFile) => {
  const f = suite.file ?? specFile;
  for (const spec of suite.specs ?? []) {
    const row = rows.get(f) ?? { passed: 0, failed: 0, skipped: 0, flaky: 0 };
    const results = (spec.tests ?? []).flatMap((t) => t.results ?? []);
    const status = spec.ok ? (results.some((r) => r.retry > 0) ? 'flaky' : results.every((r) => r.status === 'skipped') ? 'skipped' : 'passed') : 'failed';
    row[status] += 1;
    rows.set(f, row);
    if (status === 'failed') failures.push(`${f}: ${spec.title}`);
  }
  for (const child of suite.suites ?? []) walk(child, f);
};
for (const s of report.suites ?? []) walk(s, s.file);
const lines = [`### WebKit preflight ${label}`, '', '| Spec | Passed | Failed | Flaky | Skipped |', '|---|---|---|---|---|'];
for (const [f, r] of [...rows.entries()].sort()) lines.push(`| ${f} | ${r.passed} | ${r.failed} | ${r.flaky} | ${r.skipped} |`);
const total = [...rows.values()].reduce((a, r) => ({ passed: a.passed + r.passed, failed: a.failed + r.failed }), { passed: 0, failed: 0 });
lines.push('', `**${total.passed} passed, ${total.failed} failed.**`);
if (failures.length) lines.push('', 'Failing:', ...failures.slice(0, 60).map((x) => `- ${x}`));
console.log(lines.join('\n'));
