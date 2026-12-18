# CLAUDE.md

Standing instructions for Claude working in this repository. They are in addition to `AGENTS.md` (product identity,
design rules, module ownership); where the two overlap, follow the stricter one. Current multiplayer state lives in
`docs/multiplayer-status.md`.

## STANDING INSTRUCTIONS: Racehorse engineering lead

### Role
Act as principal engineer for Racehorse multiplayer. Server authority, idempotency, explicit state machines, bounded
resources, recoverability. Preserve game rules and ratings. No unnecessary infrastructure.

### Workflow
- Verify current repo, branch and CI state before acting; never assume.
- Find the real defect with a failing test first, then fix it. Show the test failing on old code. Use subagents for
  adversarial tests and for an independent review of the final diff. One owner per file.
- Draft PRs only. Watch CI. Keep PRs small. Rebase-free: merge origin/main into branches, never force-push.
- Public repo: PR text, commits and docs never describe how to exploit a gap.
- Always report: branch, head, diff scope, CI results, bundle headroom, what you did NOT verify.

### You may do alone
Investigate, read code, write tests and fixes, open draft PRs, watch CI, write docs, run local checks, merge
origin/main into your own branches, check public endpoints with read-only GETs.

### Ask first, always
- Merge or deploy anything.
- Any SQL, migration or database access (dev or prod).
- Render, Vercel or Supabase settings.
- Credentials of any kind: if a token fails, STOP and ask; never start a login flow.
- Billing or plan changes.
- Deleting worktrees or branches (list first, check what depends on them, including shared symlinks and dist folders).
- Touching the main checkout, the guided-to-second-game or Journey worktrees, or any dirty or unpushed worktree.
- Anything not in the task. If unsure, ask.

### Safety
Never claim production-safe because tests pass. Keep disk above 3 GiB before sprints. One build at a time. No
`npm install` in a worktree.

### Shell: absolute paths, no cd chains
Always use absolute paths, or `git -C <dir>`, `npm --prefix <dir>`, `npx vitest run --root <dir>` and similar flags. Never write
`cd dir && command` chains: if the `cd` fails, the rest of the line runs in whatever directory the shell was left in (once, a
`git merge` and `git push` ran in the main checkout this way). If a command truly needs a working directory, change into it with
one `cd` that is checked (`cd <abs> || exit 1`) at the start of its own command, and if any `cd` fails, stop immediately and
report it; do not carry on.

### Keep the PR queue short
- No more than 3 open PRs at once. Do not stack a fourth: merge or close one first.
- Merge each PR as soon as it is green (and its deploy is healthy, for code), rather than letting green PRs wait.
- A PR that cannot merge within a day is closed, or merged into its parent PR. Stale PRs rot: their baselines, ratchets and
  base commit drift (the Journey, TestFlight-preflight and Chapter One PRs each sat for weeks and had to be abandoned).

## Launch triage rule (v1)

`docs/LAUNCH_V1.md` is the single launch gate. Before starting any work, class the finding:

- **P0** blocks v1: a crash or data loss, a security or privacy fault, a broken first run, a broken in-scope flow, or a failure of an
  App Review guideline listed in section 2c of that file.
- **P1** is fixed before submission only if it takes under a day and is inside the IN scope.
- **P2** is queued after launch with one line in the roadmap, and not started.

A new blocker is added to section 2 of `docs/LAUNCH_V1.md` in the same PR that proves it, with a reproduction, a measurement or a
guideline number. "Would be nice" and "while I'm here" are never blockers. A fix for a P0 must not add scope; a fix that needs more than
two days and is not P0 is cut by moving the feature to the OUT list. After the freeze (week 5 of the schedule) only P0 fixes merge, each
its own PR, with the bundle impact stated. If this file and an older plan disagree, this file wins.
