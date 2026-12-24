# Alerting: what tells us something is broken

Tier A (docs and CI). Written 2026-12-23 after main sat red for 27 hours with merges continuing (`docs/audits/regression-triage-2026-12-23.md`, follow-up F1).
Three layers: a red `main`, a down production server, and errors inside the running app. Each row says who gets told, by what, and what is still the owner's to set up.

## 1. Red main (code, repo side: `.github/workflows/red-main.yml`)

What it does: when a watched workflow finishes on `main` (a push, the nightly schedule or a manual run), the job `Red main alert` runs `client/scripts/redMain.mjs`.

| Run result on main | What happens |
|---|---|
| failed (failure, timed out) | Opens ONE issue titled `red-main: <workflow> is failing on main`, label `red-main`, listing the failed jobs, the run URL and the commit range since the last green run of that workflow (the first bad commit is in that range). |
| failed again while that issue is open | Comments on the same issue (no second issue). |
| green | Comments and closes that issue. |
| pull request, other branch, cancelled, skipped | Ignored. |

Watched workflows (`on.workflow_run.workflows` in the file, names must match exactly): `CI`, `Production smoke (nightly)`, `Rules property (nightly)`, `Daily Fritz Authority Soak`, `Post-deploy check`.
Not watched on purpose: `Security posture` (fails weekly for a known reason, triage F5) and the synthetic health check (it runs every 15 minutes and would comment 96 times a day; see section 2).

Permissions: `contents: read`, `actions: read` (list the failed jobs), `issues: write`. No secrets are used by the issue part. It is a separate workflow, not a CI Gate input, so it can never block a merge.

How you get told: GitHub emails everyone who watches the repository when an issue opens. Make sure your own watch setting includes issues (Watch, Custom, Issues). That is the whole default channel and costs nothing.

Optional Slack message (not set up; needs an owner secret): add the repository secret `SLACK_WEBHOOK_URL` (a Slack "incoming webhook" URL). When it exists, the workflow also posts one line when a red-main issue is first opened. When the secret is absent the step prints "not set" and does nothing.

Not verified: GitHub Actions workflows cannot be run from the author machine. The decision logic is unit tested (`client/scripts/redMain.test.ts`); the workflow wiring is checked by reading. The job only acts on `main`, so it cannot be rehearsed from a branch; the first real proof is the next red or green run on main, and the first read of the issue it makes.

To add a workflow to the watch list: add its exact `name:` to `workflows:` in `red-main.yml`.

## 2. Production uptime (what exists, what is waiting on the owner)

| Piece | State | Who is told | Owner step |
|---|---|---|---|
| Render health check (the service's own health probe on `/healthz`) | Platform feature: restarts an unresponsive instance | Render dashboard and email to the account owner | Confirm in Render, service, Settings, that Health Check Path is set (read it; paste it back). |
| UptimeRobot monitor on `/ping` (`docs/ops/hosting-cost-plan.md`, B7) | Exists; its job is to keep a free-tier instance awake as much as to alert | UptimeRobot email | Confirm the monitor is up, its interval is 5 minutes, and an alert contact (your email) is attached. After the Render Standard plan (OWNER_ACTIONS row 16) the instance no longer sleeps; keep the monitor as the outside view. |
| Synthetic production health check (PR #676, `Synthetic health check (production)`) | Held until the four secrets exist | GitHub emails watchers of the repo when a scheduled run fails | OWNER_ACTIONS rows 6 and 16(d): add `SYNTHETIC_SUPABASE_URL`, `SYNTHETIC_SUPABASE_ANON_KEY`, `SYNTHETIC_EMAIL`, `SYNTHETIC_PASSWORD`, then merge #676. |
| Public endpoint read | `/health`, `/healthz`, `/ready`, and the daily endpoint expecting 401 are checked by hand after each code merge (`CLAUDE.md`, definition of done 7) | The lead | None. |

Follow-up once #676 has merged and run cleanly for a week: add `Synthetic health check (production)` to the red-main watch list (the 6-hourly `Post-deploy check` is already watched: at most 4 comments a day) ONLY together with a rule that comments are throttled (otherwise one outage writes 96 comments a day), or let GitHub's own failed-run email stand for it.

## 3. Errors inside the running app

Sentry (client and server share one project): `docs/ops/sentry-alerting-setup.md` is the as-built record. The paid plan, for quota and alert reach, is OWNER_ACTIONS row 16(c).

## 4. What the owner must set up, in one list

1. Watch the repository for Issues (GitHub, repository, Watch, Custom, Issues). Free; gives the red-main email.
2. Optional: `SLACK_WEBHOOK_URL` repository secret for a Slack line on a new red-main issue.
3. Confirm the Render Health Check Path and the UptimeRobot alert contact (read and paste back).
4. The four `SYNTHETIC_*` secrets (rows 6 and 16 of `docs/OWNER_ACTIONS.md`), then #676 can merge.
5. Branch protection requiring CI Gate (row 13) stops a red merge; red-main only tells you after the fact. They complement each other.
