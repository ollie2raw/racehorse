# Daily Fritz: turning `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` off (rollback)

Status: written 2026-12-22 from the code on `main` and a **local rehearsal** (section 4). Production has the flag **ON**. This document changes nothing: no flag, no verifier.

## 1. What the flag does
`DAILY_FRITZ_TRANSACTIONAL_COMMANDS=true` (read once at server start, so a change needs a Render restart) makes Daily Fritz save through the verified, transactional path: each hand/game is a revisioned command, the day's challenge is published, and every attempt carries `challenge_id`, `revision` and `ranking_version` (currently 2). Off, the server writes the older JSON-only attempt rows and does not read those columns.

## 2. What turning it OFF does (code reading, confirmed by the rehearsal where marked)
| Question | Answer |
|---|---|
| New players starting today | Get an old-style attempt: no `challenge_id`, no `ranking_version` (rehearsal: both null). |
| Daily warm-up | Stops pre-publishing the next day's challenge row. |
| Event telemetry | The new telemetry columns are no longer written. |
| Players with an attempt already in progress | **The code intends to refuse them** with 503 `authority_temporarily_unavailable` ("Your progress is safe", retry), and the old runbook says "must never fall back to legacy writes". **The rehearsal did not see that.** With the flag off, a resumed in-flight attempt answered 200 and the next hand was accepted and advanced the hand counter. Cause (code reading): with the flag off the attempt query no longer selects `challenge_id`, so the attempt looks old-style and the refusal check never fires. So the rollback does **not** freeze in-flight players; it moves them onto the old write path. |
| Finished players | Unchanged (start answers 409 "already locked"). Their stored `ranking_version` stays 2. |
| The leaderboard while off | The day's board is ranked with the version its attempts carry. Off, the server cannot read `ranking_version`, so the board is ranked with **version 1** (the original ordering) instead of 2. In the rehearsal all four finished rows kept their order, but a day where v1 and v2 would order players differently will reorder. The board returns to version 2 when the flag is turned back on. |
| `/ready` while off | `dailyFritzAuthority: {enabled:false, ok:true}`. |
| Ratings / ranked games | Not touched by this flag. |
| Data written while off | Old-style rows. The rehearsal finished all of them correctly after turning the flag back on (their stored version was already 2), but attempts **started** while off stay old-style (no challenge, no version) for the day. |

## 2b. How this squares with "a day never reorders"
The code comment on the leaderboard says a board must never silently change its order, and normally that holds: every attempt stores the ranking version of the challenge it started under, and a day is always ranked by the version its attempts carry (a day whose attempts disagree, or carry none, uses version 1). **While the flag is off that guarantee does not hold**, because the server stops reading the stored version: the same finished attempts are ranked as if they carried none, that is, with version 1. The data is not changed, so the order returns to version 2 the moment the flag is turned back on; but anyone looking at the board while it is off sees the version 1 order, and ranks shown to a player who finishes during that time are version 1 ranks. So: the stored results are never reordered permanently, the displayed order can change temporarily. On a day where versions 1 and 2 order players the same way (as in the rehearsal) nobody sees a difference.

## 3. Decision rule
Use it only when **all** are true (and read section 2: it does not stop or protect in-flight players, and it can change the displayed order): (a) Daily Fritz writes are failing or being rejected for many players (verifier/transactional errors in the logs, `/ready` authority probe false, or players reporting "couldn't verify this hand"); (b) the cause is the transactional path and not the database or Render being down (check `/healthz` first: if the database is down, this flag cannot help); (c) a code fix cannot ship within about an hour. Do **not** use it for slowness (it does not speed anything up), for one player's problem, or to "pause" the day: it does not freeze players. Prefer a code revert of the offending change if the problem started with a deploy.
Steps: set the variable to `false` on Render (this restarts the service: do it when `/health` shows `reviewYield.liveRooms` 0 if you can), wait for `/ready`, confirm `dailyFritzAuthority.enabled` is false, play one Daily Fritz yourself. To return: set it back to `true`, restart, confirm `/ready` shows enabled true, and re-read today's leaderboard (it returns to version 2). Record the time of every change.
Watch after turning it off: new starts succeed; in-flight players continue; the board looks sane; no spike of 5xx. Then fix forward and turn it back on; the longer it is off, the more old-style attempts the day holds.

## 4. Rehearsal (local, throwaway database, no production)
`server/scripts/loadtest/dfRollbackRehearsal.ts`. 12 players: 4 finish the set, 4 stop after 3 hands of game 1, 4 stop after game 1; then restart with the flag off; every player tries to carry on, a new player starts, the board is read; restart with the flag on; the in-flight players finish. Result (2026-12-22): phase A all accepted, board version 2; phase B in-flight players answered 200 (not 503), finished players 409, a new player 200, board version 1 with the same order; phase C all 8 in-flight players resumed and completed, board version 2 with 12 rows, no player lost a result. Reproduce:
```
LT_FULL_SCHEMA=1 LT_USERS=40 server/scripts/loadtest/setup-local-stack.sh <new-empty-folder-outside-the-repo>
. <folder>/env.sh ; cd server
node --import tsx scripts/loadtest/dfSpike.ts --players 1 --ramp-seconds 0 --out <folder>/runs/s1      # records the valid run
node --import tsx scripts/loadtest/dfRollbackRehearsal.ts --script <folder>/runs/s1/df-script-<date>.json --out <elsewhere>
server/scripts/loadtest/stop-local-stack.sh <folder> --delete
```
Not verified: production behaviour (data volume, real clients; a real client may handle the first off-path answer differently); whether a ranked day that mixes old-style and v2 attempts orders differently (only four same-order players were checked); the 503 path the code intends (never reached here). **Finding for the owner:** the rollback does not behave as the runbook says for in-flight players; fixing that is a code change to the verifier-adjacent routes and was not made.
