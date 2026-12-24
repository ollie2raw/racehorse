#!/usr/bin/env node
/**
 * Daily seed mirror: once a day, reads the PUBLIC Daily Fritz seed-commitments list and files a timestamped copy where the server's own operator
 * cannot rewrite history: a separate public archive repository (owner-created) and, as a no-secret fallback, a workflow artifact.
 * Run by .github/workflows/daily-seed-mirror.yml. Design: docs/ops/daily-seed-mirror.md.
 *
 * Fail-soft by construction: every path returns exit code 0. It never pushes to the repository it runs in, never prints the token, and does nothing
 * when the endpoint is not live yet (404 before the cutover), answers an error, or returns something that is not the commitments list.
 *
 * Environment: SEED_URL, OUT_FILE, ARCHIVE_REPO (owner/name, a repository VARIABLE), MIRROR_TOKEN (the DAILY_SEED_MIRROR_TOKEN secret, contents:write on
 * the archive repo only), GITHUB_REPOSITORY.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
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

const isCommitmentList = (body) => body !== null && typeof body === 'object' && body.ok === true && Array.isArray(body.commitments);

/** @returns {Promise<number>} always 0 */
export async function mirror(deps) {
  const { env } = deps;
  const token = env.MIRROR_TOKEN ?? '';
  const say = (message) => deps.log(token ? String(message).split(token).join('***') : String(message));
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

  if (!token || !env.ARCHIVE_REPO) {
    say('seed mirror: no DAILY_SEED_MIRROR_TOKEN or DAILY_SEED_MIRROR_REPO, so no archive push (the workflow artifact still holds the snapshot)');
    return 0;
  }
  if (env.ARCHIVE_REPO.toLowerCase() === String(env.GITHUB_REPOSITORY ?? '').toLowerCase()) {
    say('seed mirror: refusing to push to the repository this workflow runs in');
    return 0;
  }
  try {
    await deps.putArchive({ repo: env.ARCHIVE_REPO, path: archivePath(now), token, content: snapshot });
    say(`seed mirror: archived ${archivePath(now)} to ${env.ARCHIVE_REPO}`);
  } catch (error) {
    say(`seed mirror: archive push failed (${error?.message ?? 'error'}); not fatal`);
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
    writeFile: (path, text) => writeFileSync(path, text),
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
