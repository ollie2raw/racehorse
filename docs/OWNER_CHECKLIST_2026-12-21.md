# Owner checklist (dated 2026-12-21)

One page: what only you can do, in the order the dates force. Anchors: **device pass starts 2027-01-11**, **code freeze 2027-01-15**,
**earliest honest submission 2027-01-22 only if Apple Developer enrolment started on or before 2026-12-21 as an individual** (an organisation
needs a D-U-N-S number and moves everything 2 to 4 weeks right: `docs/LAUNCH_STATUS.md`). Row numbers like "DP 4" are rows of the table in
`docs/DEVICE_PASS.md` section 5 (the full Apple prerequisite list); this page does not repeat them.

## Today, 2026-12-21 (each is minutes)
| # | What | Why now |
|---|---|---|
| 1 | **Start Apple Developer Program enrolment** (DP 1) if you have not; tell me the date it started | It is the long pole. Everything below that needs Apple waits for it |
| 2 | GitHub: Settings, General, tick **Allow auto-merge**; Settings, Branches, add a rule on `main` requiring the **CI Gate** check | Without it `--auto` merges before CI finishes (it did, twice, on 2026-12-20/21) and rules in files stop nothing |
| 3 | ~~Supabase SQL editor, read-only: the two queries~~ **DONE 2026-12-21.** Results recorded in `docs/audits/migration-if-not-exists-drift-2026-12-21.md` section D: production has no event CHECK on `mp_authority_events` (so #634 changed nothing there, and is merged), and the five Daily Fritz constraints exist by name (definitions not compared) | Closed |
| 4 | **Done 2026-12-22: #639 (Vercel: only `main` deploys) is merged** and verified (throwaway branch: no deployment; main still deploys to production). The duplicate project `racehorsedominoes` was deleted 2026-12-21. Nothing left to do; if production ever stops updating, see `docs/ops/LAUNCH_DAY_RUNBOOK.md` | verification in `docs/LAUNCH_STATUS.md` section 0 |
| 5 | Decide the write-volume path in `docs/CAPACITY_PHASE1_WRITE_VOLUME_DESIGN.md` section 9: turn on the existing append mode (S1) first, or go straight to the journal | It is the first thing that limits concurrent players |
| 5a | Decide how the history scrubber should behave **while viewing a past move**, in a small desktop browser window (under 450 px tall; the iPhone app and phone browsers are not affected). Today it overlaps the YOU score card by 30 to 68 px there (measured on every test run). **Option A:** hide the turn-status pill while you step back through moves (nothing is lost but "whose turn"; the scrubber keeps its "LIVE +N" chip). **Option B:** keep the pill and drop the green dot and the "+N" new-move count from the chip (smaller, but you no longer see how many moves you missed). Default if you do not decide by **2026-12-28**: leave as is (desktop-only, cosmetic). Source: PR for `fix/web-tile-strip-and-scrubber-viewing` | Last open piece of the layout work |

## By 2026-12-28
| # | What | Source |
|---|---|---|
| 6 | Render: choose the plan (the readiness doc recommends Standard, 1 vCPU / 2 GB, always on, one instance); confirm the region matches Supabase | `docs/RENDER_SUPABASE_LAUNCH_READINESS.md`; DP 15 **Superseded 2026-12-26:** stay on free Render (SPEND GATE); not an open decision. |
| 7 | Supabase: verify daily backups exist and run one restore drill into the dev project; decide Pro | DP 20; readiness doc |
| 8a | **Set `TOURNAMENTS_ENABLED=false` on Render and redeploy; confirm `/health` shows tournaments off.** Owner ruling 2026-12-26: tournaments stay dark until after launch (intent recorded; flag value to be confirmed by the owner after the flip; not done by us) | `docs/multiplayer-status.md` section 8 |
| 8 | Confirm in Render whether `MP_RECORDS_ENABLED`, `TOURNAMENTS_ENABLED`, `DF_HAND_RECORDS_ENABLED` and `PROGRESS_SYNC_ENABLED` are set (their state is not visible to me) | `docs/LAUNCH_STATUS.md` section 0 Server `TOURNAMENTS_ENABLED` observed `true` 2026-12-26 by the lead (owner to confirm intent); the others are not observed. See `docs/multiplayer-status.md` section 8. |
| 9 | Moderation: the tables `user_reports` and `user_blocks` already **exist** in production (your query), so apply nothing blindly. Still open: run the 14-item live check with two test accounts, and confirm E2 with the query in row 9a | DP 17, 18; any SQL that changes data is your approval |
| 9b | **Row-9a result received 2026-12-21.** S1 function: current (`p_restore` 1, fence marker 1, total 1, generations table and guard present), so **S1 is enabled-ready, no migration needed** (enable steps: `docs/S1_ENABLE_AND_ROLLBACK.md`). **E2: APPLIED AND VERIFIED by you on 2026-12-21** (before `SET NULL`, after `CASCADE`, 0 orphaned rows). Nothing more to do except to glance at the next weekly Security posture run (0 findings expected). Moderation 14-item live check: **still open** | `docs/ops/e2-owner-steps.md` |
| 9a | **Run this ONE read-only statement** in the Supabase SQL editor (production) and paste the single result row back. It proves what "exists" does not: whether E2 is applied and which version of the S1 function is live. Expected when everything is applied: `e2_review_completion_jobs_user_id_fk` = `review_completion_jobs_user_id_fkey => CASCADE`; `s1_function_versions_with_p_restore` = 1; `s1_function_bodies_with_fence_marker` = 1; `s1_function_total` = 1; `fence_generations_table` = `room_live_session_generations`; `fence_generation_guard_function` = 1. `SET NULL` means E2 is not applied; a 0 in the p_restore or marker columns means the S1 function is the old version (do not enable S1 until the 2026-10-16 fence migration is applied, an owner-approved step). Validated on a scratch Postgres built from the repo's migrations (missing table, SET NULL, CASCADE, new and old function). See the SQL block under the table | Settles E2 and the S1 function version |
| 10 | Support mailbox receiving mail; Supabase custom SMTP; Site URL; delete the **duplicate DMARC record** at Namecheap | DP 16 |
| 11 | Commission or choose the 1024x1024 icon | DP 6 |
| 12 | Check the Daily Fritz leaderboard on **Tue 12-22**: it should show the "How ranking works" line for the new ordering | `docs/LAUNCH_STATUS.md` section 0 |

## Week of 2027-01-04
| # | What | Source |
|---|---|---|
| 13 | Signing: Apple ID in Xcode, App ID `com.playracehorse.dominoes`, certificates and profiles, App Store Connect record (needs enrolment active) | DP 2 to 5 |
| 14 | Real `client/.env.ios` and the five `VITE_LEGAL_*` values; I then run `npm run build:ios` for the first time | DP 8 |
| 15 | Signed archive, upload, Internal Testing group with both testers (and test accounts A, B, C with reachable inboxes) | DP 9, 10, 19 |
| 16 | Enter the App Privacy answers once M1 (Coarse Location vs the policy) is decided | DP 23, 24 |

## 2027-01-11: device pass on two iPhones (`docs/DEVICE_PASS.md`)
Turn on the Quick Match "Play Fritz instead" flag only on a test build, and only after the Quick Match flows pass. Fritz pace (polish batch 4)
waits for this pass.

## 2027-01-15: code freeze
Only P0 fixes merge, each its own PR with a stated bundle impact.

## Added 2026-12-22 (owner actions and decisions)
- **Read and decide (Tier C, open PRs):** #675 display names from the verified profile; #674 health endpoints; #677 profile endpoints; #679 socket events; #680 small hardening; #678 account deletion anonymises old match logs; #681 the DRAFT migration behind it (owner steps in `docs/ops/anonymise-deleted-player-owner-steps.md`, apply only after #678 is understood; run its "before" query first).
- **Merge rule for server PRs:** read public `/health`; merge only when `reviewYield.liveRooms` is 0.
- **Synthetic health check (#676):** create a dedicated test account and add four repository secrets (`docs/ops/synthetic-health-check-owner-steps.md`); until then it only runs the public checks.
- **Native share sheet (#682):** off; the first Xcode build is where it is compiled for the first time (`docs/ops/native-share-sheet-owner-steps.md`).
- **Daily Fritz rollback (#684):** read the finding: turning the flag off does not freeze in-flight players. Decide whether to fix that before launch day.
- **Real-device pass:** everything the WebKit preflight cannot cover (touch drags, pinch, safe areas, VoiceOver) still needs the real phones.

## Open owner decisions already recorded
Accepted: the Quick Match offer's bundle cost (+6.5 kB raw, +2.4 kB gzip; flag off). Pending: #634 (migration), #639 (Vercel), the write path.

## Query for row 9a (read-only, one statement, one result row)
```sql
select
  (select coalesce(string_agg(c.conname || ' => ' || case c.confdeltype when 'c' then 'CASCADE' when 'n' then 'SET NULL' when 'a' then 'NO ACTION' when 'r' then 'RESTRICT' else c.confdeltype::text end, '; '), 'no foreign key on user_id (or table missing)')
     from pg_constraint c
    where c.conrelid = to_regclass('public.review_completion_jobs') and c.contype = 'f'
      and c.conkey @> array[(select a.attnum from pg_attribute a where a.attrelid = c.conrelid and a.attname = 'user_id')]) as e2_review_completion_jobs_user_id_fk,
  (select count(*) from pg_proc p
    where p.proname = 'persist_room_live_session' and 'p_restore' = any (coalesce(p.proargnames, '{}'::text[]))) as s1_function_versions_with_p_restore,
  (select count(*) from pg_proc p
    where p.proname = 'persist_room_live_session' and pg_get_functiondef(p.oid) like '%racehorse.room_restore%') as s1_function_bodies_with_fence_marker,
  (select count(*) from pg_proc p where p.proname = 'persist_room_live_session') as s1_function_total,
  to_regclass('public.room_live_session_generations') as fence_generations_table,
  (select count(*) from pg_proc p where p.proname = 'guard_room_live_session_generation') as fence_generation_guard_function;
```

## State at the weekly usage limit (2026-12-22, evening): what is left, exactly
The agent usage limit was reached; it resets 2026-12-25 06:00 America/New_York. Nothing below was merged beyond what the report says.
- **Done and pushed, waiting on CI then a merge pass:** #676 (+ write footprint and tidy-up SQL), #684 (+ runbook and rollback doc matched to the rehearsal), #685, #686, #691, #693 (one-command test script), #688 (draft), #683, #687, #689, #682 (bundle fixed, cancel = dismissed, privacy manifest: no new entry), #692 (+ 400-finisher test; touches only the name lookup), #680/#679 (updated), #681 (distinct placeholder, trigger guard, owner steps).
- **Independent reviews posted:** #675 (no blockers, 2 medium), #674 (no blockers, 2 medium). **Not yet reviewed:** #677, #678, #681, #679, #680, #692, #682.
- **Partial work saved on branches (nothing lost):** `wip/dispfix2` (#675 review fixes: failing tests committed, fix not written), `wip/healthfix2` (#674 review fixes: failing tests, fix not written), `wip/leaveroom` (Leave Room clipped at 667: partial), `ci/loadtest-hosted-target` (hosted-target guard for the load harness: partial), `proposal/guided-board-tile-size` (#690, unchanged: the all-steps check was not done).
- **Not started:** the Tier C merge sequence (item 4), the fresh-clone run of `npm run test:all` (#693) with totals, the full suites and restart-chaos on a fresh main after the Tier C merges, the second measurement window (Quick Match games that finish at 400 and 800; Daily Fritz at 600 after #692), the `compact-touch-targets` diagnostic, and #678's second call to the anonymise function after the auth delete.
- **Main checkout (read this):** my earlier `reset` removed uncommitted work from 2026-12-11 (Journey canonical files and small edits) that I had by mistake committed as `b3c49b67`. It is kept in the local branch `backup/owner-wip-from-main-checkout` and in `~/Documents/racehorse-backups/main-checkout-fix-*`. To get it back as uncommitted files: `git -C /Users/olivermorid/racehorse-dominoes restore --source=backup/owner-wip-from-main-checkout --worktree -- client/src/journey/canonical client/src/journey/lessons/greedyHands client/src/learn/howToPlay/howToPlayModules.ts packages/game-core/src/__tests__/goOutBonusRounding.test.ts k-summary.py`
