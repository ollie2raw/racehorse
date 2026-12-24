# Generated status tables

Tier A (tooling). Script: `client/scripts/statusTables.mjs` (tests: `statusTables.test.ts`, injected `gh` and probes). Sample output: `docs/ops/samples/status-tables-sample.md` (a snapshot, will age).

It rebuilds the facts that go stale by hand: production endpoints, open pull requests, CI on main, and the PR state behind each OWNER_ACTIONS row. Read-only: `gh pr list`, `gh run list` and plain GETs of `/health`, `/healthz`, `/ready` and the daily endpoint (expects 401 signed out). No secrets, no writes unless `--file` is given.

| Table (region name) | Source |
|---|---|
| `production` | public endpoints (`RACEHORSE_SERVER_URL` overrides the host) |
| `open-prs` | `gh pr list --state open`: tier from the title `(Tier X)` or a `tier-x` label, draft, CI rollup, review decision |
| `ci` | last 8 `CI` runs on main, with a RED or green verdict from the latest finished run |
| `owner-status` | PR numbers named in each OWNER_ACTIONS row, with open, merged or closed |

## Use
```
node client/scripts/statusTables.mjs                         # print all tables
node client/scripts/statusTables.mjs --only ci               # one table
node client/scripts/statusTables.mjs --file docs/X.md        # rewrite the marked regions that file declares
node client/scripts/statusTables.mjs --file docs/X.md --check  # exit 1 if a region is stale or missing; writes nothing
```
A region in a markdown file looks like `<!-- generated:start open-prs -->` ... `<!-- generated:end -->`. Only text between the markers is replaced. The `_Generated ..._` timestamp line is ignored when checking, so a timestamp alone is never "stale".

## Status and rules
- `--check` is a report. It is NOT wired into CI Gate and must stay out of it (a table that goes stale as PRs open would block unrelated merges).
- `docs/LEAD_STATE.md` stays coordinator-edited. This PR adds no markers to it; the coordinator can adopt a region by pasting the marker lines around a table and running `--file docs/LEAD_STATE.md`. The prose columns of LEAD_STATE (what a PR is for) remain hand-written: the generated PR table gives title, tier and CI only.
- Observed while testing: the production release `/health` reports (`012c8629`) differs from the one recorded in LEAD_STATE (`67408a23`), which is what this script is for.
- Not verified: `owner-status` was only run against test data; the `production` table was run once against the live server.
