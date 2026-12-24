#!/usr/bin/env node
/**
 * Daily seed mirror: once a day, reads the PUBLIC Daily Fritz seed-commitments list and files a timestamped copy where the server's own operator
 * cannot rewrite history: a separate public archive repository (owner-created) and, as a no-secret fallback, a workflow artifact.
 * Run by .github/workflows/daily-seed-mirror.yml. Design: docs/ops/daily-seed-mirror.md.
 *
 * Fail-soft by construction: every path returns exit code 0. It never pushes to the repository it runs in, never prints the token, and does nothing
 * when the endpoint is not live yet (404 before the cutover), answers an error, or returns something that is not the commitments list.
 *
 * Archive paths, in order of preference:
 *   1. DEPLOY_KEY (secret DAILY_SEED_MIRROR_DEPLOY_KEY: a write deploy key on the archive repo only): shallow `git clone` over SSH, one new file, push.
 *      GitHub's SSH host keys are pinned from https://api.github.com/meta (no trust-on-first-use); if they cannot be fetched nothing is pushed.
 *   2. MIRROR_TOKEN (optional old fallback, contents:write fine-grained token): `gh api` PUT of the one file.
 * Environment: SEED_URL, OUT_FILE, ARCHIVE_REPO (owner/name, a repository VARIABLE), DEPLOY_KEY, MIRROR_TOKEN, GITHUB_REPOSITORY, RUNNER_TEMP.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const pad = (n) => String(n).padStart(2, '0');

/** One new file per run, named by the UTC timestamp: a run can never overwrite an earlier snapshot. */
export function archivePath(now) {
  const stamp = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}T${pad(now.getUTCHours())}-${pad(now.getUTCMinutes())}-${pad(now.getUTCSeconds())}Z`;
  return `snapshots/${now.getUTCFullYear()}/${stamp}.json`;
}

export function buildSnapshot({ now, url, status, body }) {
  return `${JSON.stringify({ fetched_at: now.toISOString(), source: url, http_status: status, response: body }, null, 2)}\n`;
}

/**
 * Validates and lowercases an `owner/name` repository value. Returns null for anything else: empty, extra segments, URL or scp forms, a `.git` suffix,
 * whitespace, `..` or a `.` segment. The result is what both the SSH path and the token path use, and what the own-repo comparison sees.
 */
export function normaliseRepo(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) return null;
  if (value.includes('..') || /\.git$/i.test(value)) return null;
  if (value.split('/').some((part) => part === '.')) return null;
  return value.toLowerCase();
}

const shq = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;
const SENSITIVE_ENV = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i;

const BOT_NAME = 'github-actions[bot]';
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';

/** Everything that must never reach a log: the secrets, each line of the key, and their base64. */
function secretsToHide(env) {
  const hidden = [];
  for (const value of [env.MIRROR_TOKEN, env.DEPLOY_KEY]) {
    if (!value) continue;
    hidden.push(value, Buffer.from(value).toString('base64'));
    for (const line of String(value).split(/\r?\n/)) if (line.trim().length >= 8) hidden.push(line.trim(), Buffer.from(line.trim()).toString('base64'));
  }
  return hidden.sort((a, b) => b.length - a.length);
}

/**
 * Pushes one new file to the archive repo with a deploy key over SSH. Throws on any failure (the caller logs a scrubbed message and carries on).
 * The key file (mode 600) lives only in a fresh temp directory and is removed in `finally`.
 */
async function pushWithDeployKey(deps, { repo, path, content }) {
  const { env } = deps;
  let hostKeys;
  try {
    const meta = await deps.fetchJson('https://api.github.com/meta');
    hostKeys = meta.status === 200 && Array.isArray(meta.body?.ssh_keys) ? meta.body.ssh_keys.filter((k) => typeof k === 'string' && k.trim()) : [];
  } catch {
    hostKeys = [];
  }
  if (hostKeys.length === 0) throw new Error('could not fetch GitHub SSH host keys over HTTPS; refusing to connect without them');

  const dir = deps.tmpDir();
  const keyFile = `${dir}/deploy_key`;
  try {
    deps.writeSecretFile(keyFile, `${env.DEPLOY_KEY.replace(/\r\n?/g, '\n').trim()}\n`);
    const knownHosts = `${dir}/known_hosts`;
    deps.writeFile(knownHosts, `${hostKeys.map((k) => `github.com ${k.trim()}`).join('\n')}\n`);
    // The child processes get no variable that looks like a key, token or secret (DEPLOY_KEY, MIRROR_TOKEN, GH_TOKEN, ...).
    const gitEnv = {
      ...Object.fromEntries(Object.entries(env).filter(([name]) => !SENSITIVE_ENV.test(name))),
      GIT_SSH_COMMAND: `ssh -F /dev/null -i ${shq(keyFile)} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${shq(knownHosts)}`,
      GIT_TERMINAL_PROMPT: '0',
    };
    const repoDir = `${dir}/repo`;
    deps.exec('git', ['clone', '--depth', '1', `git@github.com:${repo}.git`, repoDir], { env: gitEnv });
    deps.writeFile(`${repoDir}/${path}`, content);
    deps.exec('git', ['add', '--', path], { env: gitEnv, cwd: repoDir });
    deps.exec('git', ['-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`, 'commit', '-m', `seed commitments snapshot ${path}`], { env: gitEnv, cwd: repoDir });
    deps.exec('git', ['push', 'origin', 'HEAD:refs/heads/main'], { env: gitEnv, cwd: repoDir });
  } finally {
    try {
      deps.rm(keyFile);
      deps.rm(dir);
    } catch {
      /* best effort; the workflow also removes it */
    }
  }
}

const isCommitmentList = (body) => body !== null && typeof body === 'object' && body.ok === true && Array.isArray(body.commitments);

/** @returns {Promise<number>} always 0 */
export async function mirror(deps) {
  const { env } = deps;
  const token = env.MIRROR_TOKEN ?? '';
  const deployKey = env.DEPLOY_KEY ?? '';
  const hidden = secretsToHide(env);
  const say = (message) => {
    const scrubbed = hidden.reduce((text, secret) => text.split(secret).join('***'), String(message));
    // A workflow annotation must be a single line.
    deps.log(scrubbed.startsWith('::warning::') ? scrubbed.replace(/\s*\r?\n\s*/g, ' ') : scrubbed);
  };
  const now = deps.now();

  let answer;
  try {
    answer = await deps.fetchJson(env.SEED_URL);
  } catch (error) {
    say(`seed mirror: could not read the endpoint (${error?.message ?? 'error'}); nothing archived`);
    return 0;
  }
  if (answer.status === 404) {
    say('seed mirror: endpoint not live yet (404 before the cutover); nothing to archive');
    return 0;
  }
  if (answer.status !== 200 || !isCommitmentList(answer.body)) {
    say(`seed mirror: endpoint answered ${answer.status} or an unexpected body; nothing archived`);
    return 0;
  }

  const snapshot = buildSnapshot({ now, url: env.SEED_URL, status: answer.status, body: answer.body });
  deps.writeFile(env.OUT_FILE, snapshot);
  say(`seed mirror: wrote ${env.OUT_FILE} (${answer.body.commitments.length} dates)`);

  if ((!deployKey && !token) || !env.ARCHIVE_REPO) {
    say('seed mirror: no deploy key (or token) or no DAILY_SEED_MIRROR_REPO, so no archive push (the workflow artifact still holds the snapshot)');
    return 0;
  }
  const repo = normaliseRepo(env.ARCHIVE_REPO);
  if (!repo) {
    say('::warning::seed mirror: DAILY_SEED_MIRROR_REPO is invalid (expected owner/name, no URL, no .git); nothing pushed');
    return 0;
  }
  if (repo === String(env.GITHUB_REPOSITORY ?? '').toLowerCase()) {
    say('seed mirror: refusing to push to the repository this workflow runs in');
    return 0;
  }
  const path = archivePath(now);
  try {
    if (deployKey) await pushWithDeployKey(deps, { repo, path, content: snapshot });
    else await deps.putArchive({ repo, path, token, content: snapshot });
    say(`seed mirror: archived ${path} to ${repo}`);
  } catch (error) {
    say(`::warning::seed mirror: archive push failed (${error?.message ?? 'error'}); not fatal`);
  }
  return 0;
}

function realDeps() {
  return {
    now: () => new Date(),
    fetchJson: async (url) => {
      const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(20000) });
      const body = await response.json().catch(() => null);
      return { status: response.status, body };
    },
    writeFile: (path, text) => {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    },
    writeSecretFile: (path, text) => writeFileSync(path, text, { mode: 0o600 }),
    tmpDir: () => mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'seed-mirror-')),
    rm: (path) => rmSync(path, { force: true, recursive: true }),
    exec: (file, args, opts) => execFileSync(file, args, { ...opts, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    putArchive: async ({ repo, path, token, content }) => {
      execFileSync('gh', ['api', '-X', 'PUT', `repos/${repo}/contents/${path}`, '-f', `message=seed commitments snapshot ${path}`, '-f', `content=${Buffer.from(content).toString('base64')}`], {
        env: { ...process.env, GH_TOKEN: token },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    },
    log: (message) => console.log(message),
    env: process.env,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mirror(realDeps()).then(
    (code) => process.exit(code),
    () => process.exit(0),
  );
}
