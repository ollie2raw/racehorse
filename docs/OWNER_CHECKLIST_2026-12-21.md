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
| 3 | Supabase SQL editor, **read-only**: the two queries in `docs/audits/migration-if-not-exists-drift-2026-12-21.md` section C; paste me the output | Settles whether #634 (7 telemetry names dropped) and the Daily Fritz constraint drift matter in production |
| 4 | Decide #639 (Vercel: only `main` deploys) and whether to delete the duplicate Vercel project `racehorsedominoes` in the Vercel dashboard | PR pushes used the 100-deployments-per-day quota and main showed "rate limited" |
| 5 | Decide the write-volume path in `docs/CAPACITY_PHASE1_WRITE_VOLUME_DESIGN.md` section 9: turn on the existing append mode (S1) first, or go straight to the journal | It is the first thing that limits concurrent players |
| 5a | Decide how the history scrubber should behave **while viewing a past move**, in a small desktop browser window (under 450 px tall; the iPhone app and phone browsers are not affected). Today it overlaps the YOU score card by 30 to 68 px there (measured on every test run). **Option A:** hide the turn-status pill while you step back through moves (nothing is lost but "whose turn"; the scrubber keeps its "LIVE +N" chip). **Option B:** keep the pill and drop the green dot and the "+N" new-move count from the chip (smaller, but you no longer see how many moves you missed). Default if you do not decide by **2026-12-28**: leave as is (desktop-only, cosmetic). Source: PR for `fix/web-tile-strip-and-scrubber-viewing` | Last open piece of the layout work |

## By 2026-12-28
| # | What | Source |
|---|---|---|
| 6 | Render: choose the plan (the readiness doc recommends Standard, 1 vCPU / 2 GB, always on, one instance); confirm the region matches Supabase | `docs/RENDER_SUPABASE_LAUNCH_READINESS.md`; DP 15 |
| 7 | Supabase: verify daily backups exist and run one restore drill into the dev project; decide Pro | DP 20; readiness doc |
| 8 | Confirm in Render whether `MP_RECORDS_ENABLED`, `TOURNAMENTS_ENABLED`, `DF_HAND_RECORDS_ENABLED` and `PROGRESS_SYNC_ENABLED` are set (their state is not visible to me) | `docs/LAUNCH_STATUS.md` section 0 |
| 9 | Apply the production moderation migrations, run the 14-item live check with two test accounts, apply the E2 migration | DP 17, 18; any SQL is your approval |
| 10 | Support mailbox receiving mail; Supabase custom SMTP; Site URL; delete the **duplicate DMARC record** at Namecheap | DP 16 |
| 11 | Commission or choose the 1024x1024 icon | DP 6 |
| 12 | Check the Daily Fritz leaderboard on **Tue 12-22**: it should show the "How ranking works" line for the new ordering | `docs/LAUNCH_STATUS.md` section 0 |

## Week of 2027-01-04
| # | What | Source |
|---|---|---|
| 13 | Signing: Apple ID in Xcode, App ID `com.racehorse.dominoes`, certificates and profiles, App Store Connect record (needs enrolment active) | DP 2 to 5 |
| 14 | Real `client/.env.ios` and the five `VITE_LEGAL_*` values; I then run `npm run build:ios` for the first time | DP 8 |
| 15 | Signed archive, upload, Internal Testing group with both testers (and test accounts A, B, C with reachable inboxes) | DP 9, 10, 19 |
| 16 | Enter the App Privacy answers once M1 (Coarse Location vs the policy) is decided | DP 23, 24 |

## 2027-01-11: device pass on two iPhones (`docs/DEVICE_PASS.md`)
Turn on the Quick Match "Play Fritz instead" flag only on a test build, and only after the Quick Match flows pass. Fritz pace (polish batch 4)
waits for this pass.

## 2027-01-15: code freeze
Only P0 fixes merge, each its own PR with a stated bundle impact.

## Open owner decisions already recorded
Accepted: the Quick Match offer's bundle cost (+6.5 kB raw, +2.4 kB gzip; flag off). Pending: #634 (migration), #639 (Vercel), the write path.
