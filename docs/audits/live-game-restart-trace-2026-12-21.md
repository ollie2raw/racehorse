# What a player in a live game experiences when the server restarts (2026-12-21)

Investigation only; no code changed. Question: a deploy replaces the game server while two people are mid-game. What happens to them, what does Render do (from our docs), and what is the smallest next step towards deploys that do not interrupt games.

## 1. Method (local, no production)
- Local stack from `server/scripts/loadtest/setup-local-stack.sh` (Postgres, PostgREST, a gateway standing in for Supabase), server `LIVE_SESSION_LOG_ENTRIES=true` (S1 on), the real server entry point under `tsx`.
- One real two-player private match played over Socket.IO to 12 accepted moves (hand 1), then `SIGTERM` to the server process, which is what a Render deploy sends to the old instance. Two runs.
- The two clients then reconnect the way the app does: first attempt after about 1 s, growing to 5 s, with jitter (`client/src/multiplayer/socketReconnectPolicy.ts`: 40 attempts, 1 to 5 s), identify, and re-join the room. One player also "taps" the instant the connection is up, before re-joining. A tap is also sent 60 ms after SIGTERM.
- The script is a throwaway adaptation of `server/scripts/rankedRestartChaos.ts` (not committed). Times are from one laptop with a 1 to 1.5 s server boot; **Render's boot is slower** (a cold Node start on a small instance), so every "boot" figure below is a floor.

## 2. The timeline, step by step (time zero = SIGTERM to the old process)
| When | What happens | What the player sees |
|---|---|---|
| +0.00 s | The old server stops accepting new work and sends every client `server:shutdown`. | Both players' screens show "Server is updating. Reconnecting you to your match..." |
| +0.01 s | Both connections drop. | The board stays on screen, frozen. |
| +0.03 s | The old process has flushed its state and exits (code 0). Here the room was idle between moves; a busy server takes longer (in the load runs, 0.4 to 1.1 s with 800 rooms). | |
| +0.06 s | A tap made 60 ms after SIGTERM. | **The tap is never answered** (the connection was already gone). It was not applied: the recovered state equals the last state both players saw. In the app the tile snaps back. |
| +1.0 s | The new process answers `/healthz` (local figure; Render: not measured). | Still reconnecting. |
| +2.1 s | Both clients reconnect on their first attempt, identify, and re-join. The room is restored from the database ("hydrated" for the first to arrive, "already in memory" for the second). | The board comes back at the same position. |
| +2.1 s | A tap made the instant the connection is up, **before the room is re-joined**, is refused: "Room not found." (first player to arrive) or "Player seat not found for socket." (second). | The tile snaps back with that text. The next tap, a moment later, works. (The closed pull request #652 tried to make these taps wait; it was not merged, see below.) |
| +2.2 to +3.2 s | Four more moves are accepted in both runs. | Normal play. |

Result of both runs: the match state came back **identical** (sequence 20 and 21 before and after), nobody lost a move that had been acknowledged, nobody lost the game, and the total interruption was about 2 seconds locally. The cost is that **every live game is interrupted by every deploy**; it is recovered, not preserved. In production the interruption is the new instance's boot time plus up to 5 s of reconnect back-off, so expect on the order of 5 to 20 s, not measured.

## 3. At busier moments (earlier measurements, same machine, local stack)
- At 800 players a graceful restart gave re-join p50 about 3 s and p95 4.8 s; at 1,600 p95 24.5 s, max 50 s, with 418 refused acks and 4 failed re-joins (`docs/CAPACITY_2026-12.md` section 5).
- Today's four clean main runs at 1,600 (section 11 of that doc and the comment on #652): each restart produced 5 to 16 "Room not found." and 8 to 27 "seat not found" acks, all from taps made before the re-join, and 0 `match_abandoned`.
- `match_abandoned` acks (taps on a match that was already forfeited) show up when the machine is busy: re-joins are slow, the opponent's 30 s disconnect grace (plus 120 s final grace) runs out, the match is forfeited, and later taps on that room are correctly refused. At today's scale (a few games at a time) this needs a long outage, not a normal deploy.

## 4. What Render does when a deploy replaces the server (from our docs; mostly unverified)
- **Trigger:** Render's Git integration auto-deploys on a push to `main` that changes server **or client** code; doc-only pushes do not (`docs/guardrail-5-staging-canary-scoping.md`, confirmed by `HARDENING_PLAN.md`; there is no `render.yaml`). **So merging a client-only change also restarts the game server and interrupts live games.** There is no branch protection on `main` (GitHub says so), so a merge deploys at once.
- **SIGTERM:** the server code assumes Render sends SIGTERM to the old process and gives it time: the graceful shutdown budget is 25 s (`gracefulShutdown.ts`), "headroom inside the platform's termination grace" (`docs/CAPACITY_PHASE1_WRITE_VOLUME_DESIGN.md` P2.1).
- **Overlap:** `docs/multiplayer-status.md:51` says old and new processes overlap; the code's `/ready` comment says "a deploy keeps the old instance serving and replaces this one". Both are the repo's beliefs about Render, not facts read from Render.
- **Not known (the design doc's own list, P2.4):** that the new instance is started and health-checked before the old is signalled, and on which path (`/ready` or `/healthz`); the real grace between SIGTERM and SIGKILL on your plan; whether traffic moves to the new instance the moment the old one is signalled and whether existing websockets stay open during the grace; whether your plan allows two instances at once.
- **What production's `/health` showed at 19:30 PST on 2026-12-21 (public endpoint, no credentials):** release `ecedc6e3`, up for about 5.1 hours (so it is not sleeping), `liveRooms: 0`, `liveSessionLogEntries: false`, and a CPU quota of 0.15 (`cpuThrottle.quotaCpus`), which suggests a small instance; the plan itself I cannot see.

## 5. Smallest next step towards drain-style deploys
The design is already written (`docs/CAPACITY_PHASE1_WRITE_VOLUME_DESIGN.md`, Phase 2: pieces A, B, C, each behind a flag). I recommend, in order:
1. **Step 0: no code, owner, about 15 minutes.** In the Render dashboard read the four unknowns above (plan and instance size; whether a deploy starts the new instance before stopping the old one and which health path it checks; the shutdown delay/grace setting; whether two instances can run at once) and write them into `docs/ops/`. Without these, pieces A and B may do nothing.
   Meanwhile, **an operating rule that costs nothing:** merge anything that changes server or client code only when `https://racehorse.onrender.com/health` shows `"liveRooms":0` (and `reviewYield.liveRooms: 0`), and say so in the merge note. I did exactly this today before merging.
2. **Step 1: piece A, Tier C (server code on the live-match path), kill switch `DRAIN_ENABLED`, default off.** On SIGTERM enter a `draining` state: `/ready` returns 503 at once and new rooms and queueing are refused, while play in existing rooms continues until today's shutdown runs unchanged. With the flag off the code path is byte-for-byte today's. It is the smallest piece, needs no database change, is useful only if Render stops routing new connections to an instance whose `/ready` is 503 (step 0 answers that), and is rolled back by unsetting the flag. Piece B (let games finish up to a deadline) comes only after step 0 shows the grace is long enough; piece C (jittered reconnect) matters only at hundreds of live games.
Not built.

## 6. Not verified
Anything on Render or production; the real boot and reconnect times there; what the app shows in the second between the tap and the snap-back (I did not drive the real client); behaviour with games that are mid-animation or mid-draw; Daily Fritz (single player, local save) which is unaffected by a server restart except for its server verification calls; tournament matches (off).
