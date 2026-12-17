#!/usr/bin/env node
/**
 * Turn a Playwright JSON report from the playtest suite into a short per-scenario report:
 * pass/fail counts, flakiness (mixed results across repeats), timing, and the evidence of the LAST run.
 *   node mp-playtest/report.mjs [test-results/mp-playtest.json] > report.md
 */
import fs from 'node:fs';

const file = process.argv[2] ?? 'test-results/mp-playtest.json';
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const rows = new Map();
function walk(suite) {
  for (const s of suite.suites ?? []) walk(s);
  for (const spec of suite.specs ?? []) {
    const row = rows.get(spec.title) ?? { title: spec.title, runs: [] };
    for (const t of spec.tests) for (const r of t.results) row.runs.push(r);
    rows.set(spec.title, row);
  }
}
for (const s of data.suites ?? []) walk(s);
const evidenceOf = (run) => {
  const out = {};
  for (const a of run.attachments ?? []) {
    if (!a.body || /^(page-state|server-log|page-errors)/.test(a.name) || a.contentType !== 'application/json') continue;
    try { out[a.name] = JSON.parse(Buffer.from(a.body, 'base64').toString('utf8')); } catch { /* ignore */ }
  }
  return out;
};
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0; };
const lines = ['# Multiplayer playtest report', ''];
for (const row of [...rows.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))) {
  const passed = row.runs.filter((r) => r.status === 'passed').length;
  const failed = row.runs.length - passed;
  const times = row.runs.map((r) => r.duration);
  const verdict = row.title.startsWith('9.') ? 'INFO' : failed === 0 ? 'PASS' : passed === 0 ? 'FAIL' : 'FLAKY';
  lines.push(`## ${row.title}`, `- result: **${verdict}** (${passed}/${row.runs.length} passed)`, `- timing: median ${(pct(times, 50) / 1000).toFixed(1)} s, p90 ${(pct(times, 90) / 1000).toFixed(1)} s`);
  const failure = row.runs.find((r) => r.status !== 'passed');
  if (failure) lines.push(`- first failure: ${(failure.error?.message ?? 'n/a').replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0].slice(0, 220)}`);
  const last = row.runs[row.runs.length - 1];
  const ev = last ? evidenceOf(last) : {};
  for (const [name, body] of Object.entries(ev)) lines.push(`- evidence (${name}, last run): \`${JSON.stringify(body).slice(0, 600)}\``);
  lines.push('');
}
console.log(lines.join('\n'));
