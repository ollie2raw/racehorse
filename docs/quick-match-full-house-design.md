# Quick Match "full house" limit: design only (2026-12-22)

Status: **design, not built.** Question: at a measured number of live games, a new Quick Match searcher should be offered a Fritz practice game while they wait, instead of being queued into a server that is already full. Nothing here changes matchmaking today.

## 1. What exists today (verified in the repo and in `docs/CAPACITY_2026-12.md` sections 11 and 12)
- The server has a ranked queue, a pairing loop and a 90 s `queue:timeout`. It has **no** server-side bot back-fill (confirmed by search and by the Quick Match harness).
- The client already has an optional "Play Fritz instead (unrated)" offer, flag `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` (off until a device pass; `docs/quick-match-fritz-backfill-design.md`). It is shown after a wait, plays on the player's device and sends `queue:leave`; it never changes rated into unrated games the other way round.
- The server already knows how many games are live: `reviewYield.liveRooms` and `liveRoomsNow` in public `/health`.
- Measured (section 12, local laptop, S1 on): Quick Match pairing is not the first limit: 1,600 searchers pair in p50 10 ms and p95 87 ms, the pairing pass costs 89 ms worst case at 1,600 waiting; the Daily Fritz verified write path saturates first (about 200 requests per second, between 300 and 400 simultaneous starters); live games were measured up to 1,600 players (800 games) in sections 2 to 3 and 11.
- **Unknown:** the number of live games production can carry. The only production facts are `cpuThrottle.quotaCpus 0.15` and about 110 MB RSS at idle (public `/health`, 2026-12-21). The laptop numbers do not transfer to that instance.

## 2. Proposal
**Limit:** an env value `QUICK_MATCH_FULL_HOUSE_GAMES` (integer; **0 or unset = off = today's behaviour**). It is meant to be set from a measurement on the real instance, not from this document: the owner (or the lead with the owner's approval) runs the section 12 harness against a staging copy of the same Render plan and sets the value at about 70 % of the first breaking point.
**Rule:** when `liveRooms >= limit`, `queue:join` still queues the player as today (nobody is refused) but its ack carries `fullHouse: true` and a suggested wait. The client, when the existing offer is enabled, shows the Fritz practice offer **immediately** with the line "The online lobby is busy. Play Fritz while you wait?" instead of after the normal delay; accepting sends `queue:leave` as the existing offer does. The player can decline and keep waiting.
**Hysteresis:** leave the state when `liveRooms <= 0.9 x limit`, so the flag does not flap; log the transitions.
**Never:** reject a join, break an existing game, change ratings, pair a player with a bot, or touch tournament or private rooms.
**Kill switch and rollback:** unset the variable (restart); with it unset the code path is not reached.

## 3. Tier, effort, tests
Tier C (server code on the queue path and a client copy change). About 1.5 days: a small pure function (live count, limit, previous state, to state), the ack field, the client message behind the existing offer flag, a metric in `/health` (`quickMatchFullHouse: boolean`), unit tests for the function and hysteresis, a harness case (`quickMatchLoad.ts` with `--live-games N` is **not built**; for now the limit can be exercised by setting the limit low on a local stack).

## 4. Why not build it now
There is no measured number to put in it (the production instance has never been load-tested), the client offer it depends on is still behind an unrun device pass, and the harness shows Quick Match itself is not the bottleneck. The first useful step is the **measurement**: run section 12 and the live-game runs of sections 3 and 11 against a staging service on the same Render plan as production (owner action: a second small Render service pointed at a throw-away Supabase project).
