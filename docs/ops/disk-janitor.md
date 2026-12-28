# Disk janitor

Owner ruling 2026-12-28: disk must never block lane work again. `scripts/diskJanitor.sh` is the cleanup tool. It is
macOS bash 3.2, uses `perl -e 'alarm ...'` instead of `timeout`, and is a DRY RUN unless you pass `--apply`.

## Run it

```
scripts/diskJanitor.sh            # dry run: report and "WOULD DELETE" lines, deletes nothing
scripts/diskJanitor.sh --apply    # performs the allow-listed cleanups, logs each to ~/Library/Logs/rh-disk-janitor.log
```

It prints free GiB and the top consumers (worktrees, ms-playwright, DerivedData, ~/.npm, /private/tmp/claude-501,
iOS DeviceSupport, CoreSimulator; every `du` is capped at 25 s, `RH_JANITOR_DU_SECS`), then one final status line.
Exit code: 0 ok, 3 if free space is below `RH_DISK_ALERT_GIB` (default 20), 2 usage error. Exit 3 is what an alert hangs on.

## What `--apply` may delete (and nothing else)

1. Worktrees under `/Users/olivermorid/racehorse-dominoes/.claude/worktrees/*` whose branch has a merged PR
   (`gh pr list --head <branch> --state merged`), a clean `git status --porcelain` (untracked `node_modules`
   symlinks ignored), no unpushed commits, no open PR and no running process. `node_modules` symlinks are unlinked
   first, then plain `git worktree remove` (no `--force`; a failure leaves the worktree). Branches are not deleted.
   Dirty or unpushed worktrees print `NEEDS BACKUP`: bundle them to `~/Documents/racehorse-backups/` by hand first.
   If `gh` fails, the worktree is kept.
2. Caches: ms-playwright older browser revisions only when the folder is over 1.5 GiB (the newest revision of each
   browser is always kept); `~/.npm/_cacache` via `npm cache clean --force` only when over 1 GiB; DerivedData entries
   older than 7 days; files older than 3 days inside `scratchpad`, `tasks`, `task-output` and `shots` directories under
   `/private/tmp/claude-501`.
3. Per-worktree budget: every worktree prints its size, flagged above 0.5 GiB. In clean worktrees with no running
   process, `dist`, `dist-ios`, `test-results` and `playwright-report` (at the worktree root, `client/`, `server/`) are
   removed unless they hold tracked files.

Never touched: the main checkout, `_shared`, `guided-to-second-game`, `legal-844`, any worktree with an open PR, any
dirty or unpushed worktree, `~/Documents/racehorse-backups`, `~/Documents/Racehorse-Security-Evidence`,
`~/racehorse-dominoes-native-main`, branches `backup/*`, `/tmp/rh-heavy.lock` and other lanes' lock dirs, `*.sh` and
`images/` in the tmp tree. Every delete goes through one allow-list check (`is_allowed`) that refuses anything else.

## Scheduling (not installed; for the owner to approve)

Nothing here creates a launchd job, cron entry or hook. Options once approved:

- In a Claude session: `/loop 1h /Users/olivermorid/racehorse-dominoes/scripts/diskJanitor.sh --apply`
- launchd: a LaunchAgent with `ProgramArguments` = `/bin/bash`, the script path and `--apply`, and `StartInterval` 3600.

## Guard knobs (set at Claude launch; the hook itself is not edited)

`rh-disk-guard.sh` blocks heavy commands (xcodebuild, npm ci, git clone, playwright, build:ios, simctl create, cap sync)
below `RH_DISK_FLOOR_GIB` (default 5.5) and warns below `RH_DISK_WARN_GIB` (default 6). Launching Claude with
`RH_DISK_WARN_GIB=20` makes it warn at 20 GiB while the block floor stays at 5.5. `RH_HOOKS_OFF=1` disables all hooks
and is not recommended. The janitor's own alert level is separate: `RH_DISK_ALERT_GIB` (default 20).

## Shared node_modules (no per-worktree install)

Worktrees live in `.claude/worktrees/<name>/`. Node resolution walks up from `<name>/client/` to
`.claude/worktrees/node_modules`, which is a symlink to `.claude/worktrees/_shared/node_modules`. Lane recipes also
symlink `<worktree>/node_modules` to the main checkout's `node_modules`. Either way there is no `npm install` in a worktree,
which is what keeps a worktree near 0.25 GiB instead of 0.8 GiB. (Read from the layout; not exercised by running a build.)

## Lane rule

Before handing back, a lane removes its own `dist`, `dist-ios`, `test-results` and `playwright-report` (and its
`node_modules` symlinks if it leaves the worktree for removal). The janitor is the backstop, not a substitute.

## Test knobs

`RH_JANITOR_HOME`, `_MAIN`, `_WT_ROOT`, `_TMP_ROOT`, `_GH`, `_REPO`, `_LOG`, `_PW_CAP_KB`, `_DF_PATH` repoint the script
at a fixture tree and a stub `gh`; leave them unset in normal use.
