#!/usr/bin/env node
// Offline, read-only checker for the moderation live-check evidence folder (docs/ops/moderation-live-check-script.md section 9).
//
//   node scripts/moderationEvidenceCheck.mjs <evidence-folder>      e.g. ~/Documents/Racehorse-Moderation-Evidence/2027-01-05
//
// Every required evidence stem must exist once as <stem>.<png|jpg|jpeg|heic|txt|pdf|mov>, non-empty. It lists folder names and file sizes
// only: it reads no file contents, opens no network connection, writes nothing, and refuses a folder inside a git checkout (the repo is
// public). It does not judge PASS or FAIL. Exit code: 0 complete and clean, 1 gaps or problems, 2 usage/refusal.
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REQUIRED_STEMS = [
  'S0-baseline-counts',
  'S1-friends-list-A', 'S1-friends-list-B',
  'S2a-report-panel-friends-profile', 'S2b-report-panel-feed', 'S2c-report-panel-online-now', 'S2d-report-panel-rivals',
  'S2e-report-panel-leaderboard', 'S2f-report-panel-direct-link', 'S2g-report-panel-live-match', 'S2h-report-toast',
  'S2i-daily-leaderboard-no-link',
  'S3a-block-confirm', 'S3b-blocked-toast', 'S3c-friends-list-A-after', 'S3c-friends-list-B-after', 'S3d-friend-request-refused',
  'S3e-room-not-found', 'S3f-feed-A-after', 'S3g-sql-q-block-friend',
  'S4-adminqa1', 'S4-officialtest', 'S4-shitake_fan', 'S4-ab',
  'S5a-friends-A-before-delete', 'S5b-delete-confirm-B', 'S5c-friends-A-after', 'S5d-profile-link-A-after', 'S5e-sql-reports-after',
  'S6a-sql-read-reports', 'S6b-sql-overdue',
  'S7a-support-sent', 'S7b-support-reply',
  'SF-results',
];
export const OPTIONAL_STEMS = ['S4-control', 'S6c-sql-mark-handled-result', 'S7c-auto-reply'];
const EXT = /\.(png|jpe?g|heic|txt|pdf|mov)$/i;

/** Refuse a path inside any git checkout. Resolves the nearest existing folder physically so `..` and symlinks cannot hide a repo. */
export function assertOutsideGit(input) {
  if (!input) throw new Error('usage: node scripts/moderationEvidenceCheck.mjs <evidence-folder>');
  if (input.split(/[\\/]/).includes('..')) throw new Error("refusing: the path must not contain '..'");
  const abs = isAbsolute(input) ? input : resolve(process.cwd(), input);
  let parent = abs;
  while (!existsSync(parent)) parent = dirname(parent);
  let d = realpathSync(parent);
  for (;;) {
    if (existsSync(join(d, '.git'))) throw new Error(`refusing: ${abs} is inside a git checkout (${d}); keep evidence outside the repo`);
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return abs;
}

/** Reads names and sizes only. */
export function checkEvidence(dir) {
  const problems = [];
  let entries;
  try { entries = readdirSync(dir); } catch (e) { return { problems: [`cannot read ${dir}: ${e.code ?? e.message}`], missing: [...REQUIRED_STEMS], ok: false }; }
  const known = new Set([...REQUIRED_STEMS, ...OPTIONAL_STEMS]);
  const have = new Set();
  for (const e of entries.sort()) {
    if (e.startsWith('.')) continue;
    if (e.includes('@')) { problems.push(`${e}: name looks like it contains an e-mail address; rename it`); continue; }
    const m = EXT.exec(e);
    const stem = m ? e.slice(0, m.index) : e;
    if (!m || !known.has(stem)) { problems.push(`${e}: unexpected name (expected <step-id>-<slug> with a png, jpg, heic, txt, pdf or mov extension)`); continue; }
    const st = lstatSync(join(dir, e));
    if (st.isSymbolicLink() || !st.isFile()) { problems.push(`${e}: not a regular file`); continue; }
    if (st.size === 0) { problems.push(`${e}: zero-byte file`); continue; }
    if (have.has(stem)) { problems.push(`${e}: second file for ${stem}`); continue; }
    have.add(stem);
  }
  const missing = REQUIRED_STEMS.filter((s) => !have.has(s));
  return { problems, missing, ok: problems.length === 0 && missing.length === 0 };
}

export function formatReport(r) {
  const out = [`Required: ${REQUIRED_STEMS.length}, missing: ${r.missing.length}`];
  if (r.missing.length) out.push('Missing:', ...r.missing.map((s) => `  - ${s}`));
  if (r.problems.length) out.push('Problems:', ...r.problems.map((p) => `  - ${p}`));
  out.push(r.ok ? 'RESULT: every expected evidence file is present. This checks files only, not that any step passed.' : 'RESULT: INCOMPLETE or has problems.');
  return out.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  let dir;
  try { dir = assertOutsideGit(process.argv[2]); } catch (e) { console.error(e.message); process.exit(2); }
  const report = checkEvidence(dir);
  console.log(formatReport(report));
  process.exit(report.ok ? 0 : 1);
}
