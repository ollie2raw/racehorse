#!/usr/bin/env node
// Offline, read-only checker for the real-phone gate recordings folder (docs/ops/real-phone-gate-kit.md, docs/ops/testflight-first-build.md section 9).
//
//   node scripts/phoneGateRecordingsCheck.mjs <build-folder>      e.g. ~/Documents/Racehorse-Device-Pass/1.0-1
//
// Expected layout (exactly what testflight-first-build.md section 9 documents):
//   <version>-<build>/phone-A/flow-<NN>-A-<YYYY-MM-DD>.mov          NN = 01..12
//   <version>-<build>/phone-B/flow-<NN>-B-<YYYY-MM-DD>.mov
//   re-run after a fix:  flow-05-A-2027-01-02-rerun1.mov
//   extra D1..D3 clips:  flow-02-A-2027-01-02-D1-tile-sound.mov
//   build number evidence (one screenshot per phone, in the build folder): build-screen-A.png, build-screen-B.png (.jpg and .heic also accepted)
// It only lists folders and reads file sizes. It reads no file contents, opens no network connection, writes nothing, and refuses a folder
// inside a git checkout (the repo is public; recordings must never be in it). Exit code: 0 complete and clean, 1 gaps or problems, 2 usage/refusal.
import { lstatSync, readdirSync, realpathSync, existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FLOW_COUNT = 12;
export const PHONES = ['A', 'B'];
const BUILD_DIR = /^\d+\.\d+(\.\d+)?-\d+$/;
const BUILD_SCREEN = /^build-screen-([AB])\.(png|jpe?g|heic)$/i;
const FILE = /^flow-(\d{2})-([AB])-(\d{4}-\d{2}-\d{2})(?:-(rerun\d+)|-(D[1-3](?:-[a-z0-9]+(?:-[a-z0-9]+)*)?))?\.mov$/;

/** Refuse a path inside any git checkout. Resolves the nearest existing folder physically so `..` and symlinks cannot hide a repo. */
export function assertOutsideGit(input) {
  if (!input) throw new Error('usage: node scripts/phoneGateRecordingsCheck.mjs <build-folder>');
  if (input.split(/[\\/]/).includes('..')) throw new Error("refusing: the path must not contain '..'");
  const abs = isAbsolute(input) ? input : resolve(process.cwd(), input);
  let parent = abs;
  while (!existsSync(parent)) parent = dirname(parent);
  let d = realpathSync(parent);
  for (;;) {
    if (existsSync(join(d, '.git'))) throw new Error(`refusing: ${abs} is inside a git checkout (${d}); keep recordings outside the repo`);
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return abs;
}

const pad = (n) => String(n).padStart(2, '0');

/** Pure-ish: reads the folder tree and returns a structured report. */
export function checkRecordings(buildDir) {
  const problems = [];
  const name = buildDir.split(/[\\/]/).filter(Boolean).pop() ?? '';
  if (!BUILD_DIR.test(name)) problems.push(`build folder name "${name}" should look like <version>-<build>, for example 1.0-1`);
  const cells = {}; // key `${phone}${flow}` -> { clips, empty, reruns }
  for (const p of PHONES) for (let f = 1; f <= FLOW_COUNT; f++) cells[`${p}${pad(f)}`] = { clips: 0, empty: 0, reruns: 0, extras: 0 };
  let entries;
  try { entries = readdirSync(buildDir); } catch (e) { return { problems: [`cannot read ${buildDir}: ${e.code ?? e.message}`], cells, buildName: name, ok: false }; }
  const expected = new Set(PHONES.map((p) => `phone-${p}`));
  for (const e of entries.sort()) {
    if (e.startsWith('.')) continue; // .DS_Store and similar
    if (BUILD_SCREEN.test(e)) continue;
    if (!expected.has(e)) problems.push(`unexpected entry "${e}" in the build folder (expected phone-A and phone-B only)`);
  }
  for (const p of PHONES) {
    const dir = join(buildDir, `phone-${p}`);
    let files;
    try { files = readdirSync(dir); } catch { problems.push(`missing folder phone-${p}`); continue; }
    const seen = new Map(); // lower-cased name -> original
    const baseDates = new Map(); // flow -> Set of dates of base clips
    for (const f of files.sort()) {
      if (f.startsWith('.')) continue;
      const lower = f.toLowerCase();
      if (seen.has(lower)) { problems.push(`phone-${p}: duplicate name differing only by case: ${seen.get(lower)} / ${f}`); continue; }
      seen.set(lower, f);
      const st = lstatSync(join(dir, f));
      if (st.isSymbolicLink() || !st.isFile()) { problems.push(`phone-${p}/${f}: not a regular file`); continue; }
      const m = FILE.exec(f);
      if (!m) { problems.push(`phone-${p}/${f}: name does not match flow-<NN>-${p}-<YYYY-MM-DD>[-rerunN|-D1..D3-slug].mov`); continue; }
      const [, nn, letter, date, rerun, extra] = m;
      const flow = Number(nn);
      if (flow < 1 || flow > FLOW_COUNT) { problems.push(`phone-${p}/${f}: flow number ${nn} is outside 01..${pad(FLOW_COUNT)}`); continue; }
      if (letter !== p) { problems.push(`phone-${p}/${f}: phone letter ${letter} does not match the folder`); continue; }
      const cell = cells[`${p}${nn}`];
      if (st.size === 0) { cell.empty++; problems.push(`phone-${p}/${f}: zero-byte file`); continue; }
      if (extra) { cell.extras++; continue; }
      cell.clips++;
      if (rerun) cell.reruns++;
      else {
        if (!baseDates.has(nn)) baseDates.set(nn, new Set());
        baseDates.get(nn).add(date);
      }
    }
    for (const [nn, dates] of baseDates) if (dates.size > 1) problems.push(`phone-${p}: flow ${nn} has base clips for ${dates.size} different dates (${[...dates].sort().join(', ')}); rename later ones with -rerunN`);
  }
  const buildScreens = { A: false, B: false };
  for (const e of entries) { const m = BUILD_SCREEN.exec(e); if (m && lstatSync(join(buildDir, e)).isFile() && lstatSync(join(buildDir, e)).size > 0) buildScreens[m[1].toUpperCase()] = true; }
  for (const p of PHONES) if (!buildScreens[p]) problems.push(`missing build-number screenshot build-screen-${p}.png (TestFlight app page showing version and build)`);
  const missing = { A: [], B: [] };
  for (const p of PHONES) for (let f = 1; f <= FLOW_COUNT; f++) if (cells[`${p}${pad(f)}`].clips === 0) missing[p].push(pad(f));
  const ok = problems.length === 0 && missing.A.length === 0 && missing.B.length === 0;
  return { problems, cells, missing, buildScreens, buildName: name, ok };
}

export function formatReport(r) {
  const out = [`Build folder: ${r.buildName}`, '', 'Flow  phone A      phone B'];
  const cell = (c) => (c.clips > 0 ? `ok${c.reruns ? ` (+${c.reruns} rerun)` : ''}${c.extras ? ` [${c.extras} extra]` : ''}` : c.empty ? 'EMPTY' : 'MISSING');
  for (let f = 1; f <= FLOW_COUNT; f++) out.push(`${pad(f)}    ${cell(r.cells[`A${pad(f)}`]).padEnd(12)} ${cell(r.cells[`B${pad(f)}`])}`);
  if (r.missing) out.push('', `Missing on phone A: ${r.missing.A.join(' ') || 'none'}`, `Missing on phone B: ${r.missing.B.join(' ') || 'none'}`);
  if (r.problems.length) out.push('', 'Problems:', ...r.problems.map((p) => `  - ${p}`));
  out.push('', r.ok ? 'RESULT: all 24 recordings and both build screenshots present, no problems. This checks files only, not that any flow passed.' : 'RESULT: INCOMPLETE or has problems.');
  return out.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  let dir;
  try { dir = assertOutsideGit(process.argv[2]); } catch (e) { console.error(e.message); process.exit(2); }
  const report = checkRecordings(dir);
  console.log(formatReport(report));
  process.exit(report.ok ? 0 : 1);
}
