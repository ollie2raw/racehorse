# S1 (`LIVE_SESSION_LOG_ENTRIES`): enable and rollback runbook (2026-12-21)

Evidence: `docs/CAPACITY_2026-12.md` section 11 (quiet-window measurements) and section 10 (earlier runs). Flag default is unchanged (off).
This runbook changes no setting. Everything here is for the owner to run, in production, on a day with no tournament in progress.

## Go / no-go

**GO, staged, for a first step only** (one deploy, watch, then decide). Reasons, all measured on a local stack, never on production:
- Restart with games in progress, flag flipped across the restart in both directions (off->on, on->off), plus off->off and on->on: recovered state equal to the last state a client saw, two ranked rows with ratings, archive contiguous, in 5-point and 60-point games (section 11).
- Database request bytes -82% to -83%, Postgres CPU roughly halved at 1,600 players.

**Not proven:** anything on real Supabase (latency, RPC permissions, migration state), memory at 1,600 after garbage collection, and the "Room not found" burst after a restart (below). A no-go on any of these is a reason to roll back, not to debug live.

## Before enabling (read-only checks)
1. Migrations `2026-10-05_room_live_session_entries.sql` and `2026-10-16_room_live_session_generation_fence.sql` applied: the one-statement query in `docs/OWNER_CHECKLIST_2026-12-21.md` row 9a shows the function version. If missing the server falls back to full-row writes with a warning (safe, ineffective).
2. Render instance has headroom: with S1 on, peak RSS was up to about +300 MiB at 1,600 simulated players (about -90 MiB at 800). Free tier memory is 512 MiB: **do not enable on an instance near that limit.**
3. No live tournament window (6pm / 9pm Eastern) in the next hour; a restart is part of the change.

## Enable
1. Render dashboard -> service -> Environment -> add `LIVE_SESSION_LOG_ENTRIES=true`. Saving restarts the service (SIGTERM drain, about 0.5-1 s measured locally).
2. Expect for about 30-40 s: some players see a reconnect; a burst of "Room not found." / "Player seat not found for socket." acks while rooms rehydrate (local: 17-32 and 26-151, all in the restarted process). Players are re-seated by the client's own rejoin.
3. Watch for 15 minutes: Render memory graph (flat, below 80% of the limit), error logs for `persist_room_live_session`, `log entries write failed`, `room_live_sessions write refused` (any of these = go to Rollback). Supabase dashboard: API request size and database CPU should fall.

## Rollback (no data step is needed)
1. Delete the variable (or set `false`) and save: the service restarts.
2. Rooms written while S1 was on live as entries; the restarted server hydrates them (tested: on->off, storage after kill = entries, recovered state identical to last seen, ranked rows and archive correct). Next write of each room goes back to a full row.
3. Do not delete rows from `room_live_session_entries` by hand; the generation fence (`racehorse.room_restore`) owns them.
4. If the service will not start at all, the previous deploy can be restored from Render's deploy history; the flag is read only at start-up.

## Triggers to roll back at once
Memory above 80% of the limit; any `persist_room_live_session` error rate above a few per minute; players reporting a game that did not resume after a restart; ack error bursts that do not die down after 60 s.

## Rehearsing against a throwaway Supabase project later
`server/scripts/rankedRestartChaos.ts` refuses any non-loopback `SUPABASE_URL` unless `CHAOS_CONFIRM_THROWAWAY` equals that exact hostname. It has **not** been run against any hosted project. Never point it at production or the shared dev project.
