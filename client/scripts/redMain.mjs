#!/usr/bin/env node
/**
 * Red-main alert: keeps ONE open GitHub issue (label `red-main`) per watched workflow while that workflow is failing on main.
 *
 * Why: on 2026-12-22/23 main was red for 27 hours and merges continued because nobody was looking (docs/audits/regression-triage-2026-12-23.md, F1).
 * Run by .github/workflows/red-main.yml on `workflow_run`. Reads the run from environment variables, talks to GitHub only through the `gh` CLI,
 * and never reads or prints a secret.
 *
 *   failed push / schedule / manual run on main   open the issue, or comment on the open one (dedupe by title)
 *   green run on main                             comment and close the open issue
 *   anything else (pull request, other branch, cancelled, skipped)   nothing
 *
 * It prints `action=<opened|commented|closed|none>`, `issue=<n>` and `title=<text>` lines to stdout (and to $GITHUB_OUTPUT when set).
 * The optional Slack step in the workflow keys off `action`.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const LABEL = 'red-main';
const RED_CONCLUSIONS = ['failure', 'timed_out', 'startup_failure'];
const RED_EVENTS = ['push', 'schedule', 'workflow_dispatch'];

export const issueTitle = (workflow) => `red-main: ${workflow} is failing on main`;

/** @returns {'red'|'green'|'ignore'} */
export function classifyRun(run) {
  if (run.headBranch !== 'main') return 'ignore';
  if (!RED_EVENTS.includes(run.event)) return 'ignore';
  if (RED_CONCLUSIONS.includes(run.conclusion)) return 'red';
  if (run.conclusion === 'success') return 'green';
  return 'ignore';
}

export function failedJobs(jobs) {
  return jobs.filter((job) => job.conclusion === 'failure' || job.conclusion === 'timed_out');
}

export function buildBody({ run, jobs, lastGreenSha }) {
  const lines = [
    `**${run.workflow}** failed on \`main\` (${run.event}).`,
    '',
    `- Run: ${run.runUrl}`,
    `- Head: \`${run.headSha}\``,
  ];
  lines.push(
    lastGreenSha
      ? `- Commits since the last green run: https://github.com/${run.repo}/compare/${lastGreenSha}...${run.headSha} (the first bad commit is in this range)`
      : '- No earlier green run was found to compare against.',
  );
  lines.push('', '**Failing jobs**');
  if (jobs.length === 0) lines.push('- (no failed job could be listed; open the run)');
  for (const job of jobs) lines.push(`- [${job.name}](${job.html_url})`);
  lines.push(
    '',
    'Fix or revert before merging anything else. This issue is updated by `.github/workflows/red-main.yml` and closes itself on the next green run of the same workflow.',
  );
  return lines.join('\n');
}

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * @param {{ run: object, gh: (args: string[], input?: string) => string }} options  `gh` returns stdout and throws on failure.
 * @returns {{ action: 'opened'|'commented'|'closed'|'none', issue?: number }}
 */
export function handleRun({ run, gh }) {
  const kind = classifyRun(run);
  if (kind === 'ignore') return { action: 'none' };

  const title = issueTitle(run.workflow);
  const open = parse(gh(['issue', 'list', '--label', LABEL, '--state', 'open', '--limit', '100', '--json', 'number,title'])) ?? [];
  const existing = open.find((issue) => issue.title === title);

  if (kind === 'green') {
    if (!existing) return { action: 'none' };
    gh(['issue', 'comment', String(existing.number), '--body-file', '-'], `${run.workflow} is green again on \`main\`: ${run.runUrl} (\`${run.headSha}\`). Closing.`);
    gh(['issue', 'close', String(existing.number)]);
    return { action: 'closed', issue: existing.number };
  }

  let jobs = [];
  try {
    jobs = failedJobs(parse(gh(['api', `repos/${run.repo}/actions/runs/${run.runId}/jobs?per_page=100`]))?.jobs ?? []);
  } catch {
    jobs = [];
  }
  let lastGreenSha = null;
  try {
    const green = parse(gh(['run', 'list', '--repo', run.repo, '--workflow', run.workflow, '--branch', 'main', '--status', 'success', '--limit', '1', '--json', 'headSha'])) ?? [];
    lastGreenSha = green[0]?.headSha ?? null;
  } catch {
    lastGreenSha = null;
  }
  const body = buildBody({ run, jobs, lastGreenSha });

  if (existing) {
    gh(['issue', 'comment', String(existing.number), '--body-file', '-'], `Still red: ${run.workflow} failed again on \`main\`.\n\n${body}`);
    return { action: 'commented', issue: existing.number };
  }
  const url = gh(['issue', 'create', '--title', title, '--label', LABEL, '--body-file', '-'], body).trim();
  return { action: 'opened', issue: Number(url.split('/').pop()) };
}

function realGh(args, input) {
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });
}

function main() {
  const env = process.env;
  const run = {
    repo: env.GITHUB_REPOSITORY,
    runId: env.RUN_ID,
    runUrl: env.RUN_URL,
    workflow: env.RUN_WORKFLOW,
    headSha: env.RUN_HEAD_SHA,
    headBranch: env.RUN_HEAD_BRANCH,
    event: env.RUN_EVENT,
    conclusion: env.RUN_CONCLUSION,
  };
  const missing = Object.entries(run).filter(([, value]) => !value).map(([key]) => key);
  if (missing.length > 0) {
    console.error(`redMain: missing input(s): ${missing.join(', ')}`);
    process.exit(1);
  }
  // Make sure the label exists (idempotent); a failure here must not stop the alert.
  try {
    realGh(['label', 'create', LABEL, '--color', 'B60205', '--description', 'main is failing in CI', '--force']);
  } catch {
    /* label may already exist or labels may be restricted */
  }
  const result = handleRun({ run, gh: realGh });
  const lines = [`action=${result.action}`, `issue=${result.issue ?? ''}`, `title=${issueTitle(run.workflow)}`];
  console.log(lines.join('\n'));
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
