#!/usr/bin/env node
/**
 * Status tables: regenerates the facts that go stale in docs/LEAD_STATE.md and docs/OWNER_ACTIONS.md from `gh` and the public health endpoints.
 * READ-ONLY: it runs `gh pr list`, `gh run list` and plain GETs of /health, /healthz, /ready and the daily endpoint (which must answer 401 signed out).
 * It never edits a file unless you pass --file, and then only the text between marker lines:
 *
 *     <!-- generated:start open-prs -->
 *     ...replaced on every run...
 *     <!-- generated:end -->
 *
 * Tables (names for --only and for the markers): production, open-prs, ci, owner-status.
 *
 *   node client/scripts/statusTables.mjs                          print every table to stdout
 *   node client/scripts/statusTables.mjs --only open-prs          print one
 *   node client/scripts/statusTables.mjs --file docs/x.md         rewrite the regions that file declares
 *   node client/scripts/statusTables.mjs --file docs/x.md --check exit 1 if a declared (or --only named) region is stale or missing; writes nothing
 *
 * `--check` is a report, not a gate: it is not wired into CI Gate. The `_Generated ..._` line is ignored when comparing, so the timestamp alone never
 * makes a region stale. docs/LEAD_STATE.md stays coordinator-edited; see docs/ops/status-tables.md.
 * Environment: RACEHORSE_SERVER_URL (default https://racehorse.onrender.com), OWNER_ACTIONS_FILE (default docs/OWNER_ACTIONS.md, for owner-status).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const TABLES = ['production', 'open-prs', 'ci', 'owner-status'];
const START = /^<!-- generated:start ([a-z0-9-]+) -->$/;
const END = '<!-- generated:end -->';
const GENERATED_LINE = /^_Generated /;

const esc = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const short = (sha) => String(sha ?? '').slice(0, 8);
const stamp = (now) => `_Generated ${now.toISOString()} from gh and the public health endpoints. Do not edit between the markers._`;

/** @param {Array<{status?: string, conclusion?: string, state?: string}>} checks */
export function rollupState(checks) {
  if (!checks || checks.length === 0) return 'no checks';
  const upper = (value) => String(value ?? '').toUpperCase();
  const failing = checks.filter((c) => ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED', 'ERROR'].includes(upper(c.conclusion || c.state))).length;
  if (failing > 0) return `failing (${failing})`;
  const running = checks.some((c) => (c.status !== undefined && upper(c.status) !== 'COMPLETED') || ['PENDING', 'EXPECTED'].includes(upper(c.state)));
  return running ? 'running' : 'green';
}

const tierOf = (pr) => {
  const fromTitle = /\(Tier ([ABC])\b/i.exec(pr.title ?? '');
  if (fromTitle) return fromTitle[1].toUpperCase();
  for (const label of pr.labels ?? []) {
    const fromLabel = /tier[- ]?([abc])\b/i.exec(label.name ?? '');
    if (fromLabel) return fromLabel[1].toUpperCase();
  }
  return '?';
};

export function renderOpenPrs(prs, now = new Date()) {
  if (prs.length === 0) return `${stamp(now)}\n\nNo open pull requests.`;
  const rows = [...prs].sort((a, b) => a.number - b.number).map((pr) => {
    const parts = [];
    if (pr.isDraft) parts.push('draft');
    parts.push(`CI ${rollupState(pr.statusCheckRollup)}`);
    if (pr.reviewDecision === 'APPROVED') parts.push('approved');
    if (pr.reviewDecision === 'CHANGES_REQUESTED') parts.push('changes requested');
    return `| #${pr.number} | ${esc(pr.title)} | ${tierOf(pr)} | ${parts.join('; ')} |`;
  });
  return [stamp(now), '', '| PR | What | Tier | State |', '|---|---|---|---|', ...rows].join('\n');
}

export function renderCi(runs, now = new Date()) {
  if (runs.length === 0) return `${stamp(now)}\n\nNo CI runs found on main (no CI runs listed).`;
  const finished = runs.find((r) => r.status === 'completed' && !['cancelled', 'skipped', ''].includes(r.conclusion ?? ''));
  let verdict = 'main status unknown (no finished CI run in the list)';
  if (finished) verdict = finished.conclusion === 'success' ? `main is green (last finished CI run \`${short(finished.headSha)}\`)` : `main is RED (last finished CI run \`${short(finished.headSha)}\`: ${finished.conclusion})`;
  const rows = runs.map((r) => {
    const minutes = Math.round((Date.parse(r.updatedAt) - Date.parse(r.createdAt)) / 60000);
    const result = r.status === 'completed' ? r.conclusion || 'completed' : r.status;
    return `| \`${short(r.headSha)}\` | ${r.event} | ${result} | ${r.createdAt.replace('T', ' ').replace(/:\d\dZ$/, 'Z')} | ${r.status === 'completed' ? `${minutes} min` : 'running'} | ${esc(r.displayTitle)} |`;
  });
  return [stamp(now), '', `**${verdict}**`, '', '| Commit | Event | Result | Started (UTC) | Duration | Title |', '|---|---|---|---|---|---|', ...rows].join('\n');
}

const PROBES = [
  { key: 'health', path: '/health', expect: 200 },
  { key: 'healthz', path: '/healthz', expect: 200 },
  { key: 'ready', path: '/ready', expect: 200 },
  { key: 'daily', path: '/api/daily-fritz/today', expect: 401, label: '/api/daily-fritz/today (signed out)' },
];

export function renderProduction(probes, now = new Date()) {
  const rows = PROBES.map((probe) => {
    const result = probes[probe.key] ?? { error: 'not probed' };
    const name = `\`${probe.label ?? probe.path}\``;
    if (result.error) return `| ${name} | - | unreachable (${esc(result.error)}) | |`;
    const verdict = result.status === probe.expect ? 'ok' : 'UNEXPECTED';
    let detail = '';
    if (probe.key === 'health' && result.body) {
      const liveRooms = result.body.reviewYield?.liveRooms ?? result.body.liveRooms;
      detail = [result.body.release ? `release \`${short(result.body.release)}\`` : '', liveRooms !== undefined ? `liveRooms ${liveRooms}` : ''].filter(Boolean).join(', ');
    }
    return `| ${name} | ${result.status} | ${verdict} (expects ${probe.expect}) | ${detail} |`.replace(`${verdict} (expects ${probe.expect})`, verdict);
  });
  return [stamp(now), '', '| Endpoint | Status | Result | Detail |', '|---|---|---|---|', ...rows].join('\n');
}

export function renderOwnerStatus(ownerActionsText, prs, now = new Date()) {
  const byNumber = new Map(prs.map((pr) => [pr.number, String(pr.state).toLowerCase()]));
  const rows = [];
  for (const line of ownerActionsText.split('\n')) {
    const row = /^\| (\d+) \|/.exec(line);
    if (!row) continue;
    const refs = [...new Set([...line.matchAll(/#(\d+)/g)].map((m) => Number(m[1])))];
    const text = refs.length === 0 ? 'no PR named' : refs.map((n) => (byNumber.has(n) ? `#${n} ${byNumber.get(n)}` : `#${n} not found`)).join(', ');
    rows.push(`| ${row[1]} | ${text} |`);
  }
  return [stamp(now), '', '| Row | PR state |', '|---|---|', ...rows].join('\n');
}

// ---- marked regions -------------------------------------------------------------------------------------------------------------------------

function scanRegions(text) {
  const lines = text.split('\n');
  const regions = [];
  for (let i = 0; i < lines.length; i += 1) {
    const start = START.exec(lines[i].trim());
    if (!start) continue;
    const end = lines.findIndex((line, j) => j > i && line.trim() === END);
    if (end === -1) throw new Error(`region "${start[1]}" has a start marker but no matching end marker`);
    regions.push({ name: start[1], start: i, end });
  }
  return { lines, regions };
}

export const regionNames = (text) => scanRegions(text).regions.map((r) => r.name);

/** @param {Record<string, string>} generated  name -> markdown; regions without an entry are left as they are. */
export function applyRegions(text, generated) {
  const { lines, regions } = scanRegions(text);
  const out = [];
  let cursor = 0;
  for (const region of regions) {
    out.push(...lines.slice(cursor, region.start + 1));
    if (generated[region.name] !== undefined) out.push(...generated[region.name].split('\n'));
    else out.push(...lines.slice(region.start + 1, region.end));
    cursor = region.end;
  }
  out.push(...lines.slice(cursor));
  return out.join('\n');
}

const normalise = (block) => block.split('\n').filter((line) => !GENERATED_LINE.test(line.trim())).join('\n').trim();

export function staleRegions(text, generated) {
  const { lines, regions } = scanRegions(text);
  const stale = [];
  for (const [name, markdown] of Object.entries(generated)) {
    const region = regions.find((r) => r.name === name);
    if (!region) {
      stale.push(name);
      continue;
    }
    if (normalise(lines.slice(region.start + 1, region.end).join('\n')) !== normalise(markdown)) stale.push(name);
  }
  return stale;
}

// ---- running --------------------------------------------------------------------------------------------------------------------------------

const PR_FIELDS = 'number,title,isDraft,reviewDecision,labels,statusCheckRollup';
const RUN_FIELDS = 'databaseId,status,conclusion,headSha,event,createdAt,updatedAt,displayTitle';
const json = (text) => JSON.parse(text || '[]');

export async function generate(name, deps) {
  const now = deps.now();
  if (name === 'open-prs') return renderOpenPrs(json(deps.gh(['pr', 'list', '--state', 'open', '--limit', '100', '--json', PR_FIELDS])), now);
  if (name === 'ci') return renderCi(json(deps.gh(['run', 'list', '--workflow', 'CI', '--branch', 'main', '--limit', '8', '--json', RUN_FIELDS])), now);
  if (name === 'production') {
    const probes = {};
    for (const probe of PROBES) probes[probe.key] = await deps.probe(probe.path);
    return renderProduction(probes, now);
  }
  if (name === 'owner-status') {
    const owner = deps.readFile(deps.ownerActionsFile ?? 'docs/OWNER_ACTIONS.md');
    const prs = json(deps.gh(['pr', 'list', '--state', 'all', '--limit', '500', '--json', 'number,state']));
    return renderOwnerStatus(owner, prs, now);
  }
  throw new Error(`unknown table "${name}"`);
}

/** @returns {Promise<number>} exit code: 0 ok, 1 stale or missing region (--check) or a failed read, 2 usage error */
export async function run(argv, deps) {
  const args = { only: null, file: null, check: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--check') args.check = true;
    else if (argv[i] === '--only') args.only = argv[++i];
    else if (argv[i] === '--file') args.file = argv[++i];
    else {
      deps.log(`unknown argument ${argv[i]}`);
      return 2;
    }
  }
  if (args.only && !TABLES.includes(args.only)) {
    deps.log(`unknown table "${args.only}"; known: ${TABLES.join(', ')}`);
    return 2;
  }
  if (args.check && !args.file) {
    deps.log('--check needs --file');
    return 2;
  }

  if (!args.file) {
    for (const name of args.only ? [args.only] : TABLES) deps.log(`<!-- generated:start ${name} -->\n${await generate(name, deps)}\n${END}\n`);
    return 0;
  }

  const text = deps.readFile(args.file);
  const declared = regionNames(text);
  const unknown = declared.filter((n) => !TABLES.includes(n));
  if (unknown.length > 0) {
    deps.log(`${args.file} declares unknown region(s): ${unknown.join(', ')}`);
    return 2;
  }
  const wanted = args.only ? [args.only] : declared;
  const generated = {};
  for (const name of wanted) generated[name] = await generate(name, deps);
  const missing = wanted.filter((n) => !declared.includes(n));

  if (args.check) {
    const stale = [...new Set([...missing, ...staleRegions(text, generated)])];
    if (stale.length === 0) {
      deps.log(`status tables current in ${args.file}: ${wanted.join(', ') || '(no regions declared)'}`);
      return 0;
    }
    deps.log(`status tables STALE or missing in ${args.file}: ${stale.join(', ')}`);
    return 1;
  }
  if (missing.length > 0) {
    deps.log(`${args.file} has no marked region for: ${missing.join(', ')}`);
    return 1;
  }
  deps.writeFile(args.file, applyRegions(text, generated));
  deps.log(`updated ${wanted.join(', ') || '(nothing: no regions declared)'} in ${args.file}`);
  return 0;
}

function realDeps() {
  const base = (process.env.RACEHORSE_SERVER_URL ?? 'https://racehorse.onrender.com').replace(/\/$/, '');
  return {
    gh: (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }),
    probe: async (path) => {
      try {
        const response = await fetch(`${base}${path}`, { method: 'GET', signal: AbortSignal.timeout(15000) });
        let body;
        if (path === '/health') body = await response.json().catch(() => undefined);
        return { status: response.status, body };
      } catch (error) {
        return { error: error?.name === 'TimeoutError' ? 'timeout' : 'network error' };
      }
    },
    now: () => new Date(),
    readFile: (file) => readFileSync(file, 'utf8'),
    writeFile: (file, text) => writeFileSync(file, text),
    log: (message) => console.log(message),
    ownerActionsFile: process.env.OWNER_ACTIONS_FILE,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2), realDeps()).then((code) => process.exit(code), (error) => {
    console.error(`statusTables: ${error.message}`);
    process.exit(1);
  });
}
