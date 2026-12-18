# Multiplayer playtest suite

Automated two-player playtests for the live multiplayer paths: private rooms, quick match, offers, seat deadlines,
reconnects, server restarts and an auth outage. Each scenario drives **two real browser contexts on iPhone-sized
viewports** (390x844, switched to 844x390 once a game board is up, because the app asks phones to rotate) against the
**real client and the real game server**. It is a test suite only: it changes no product code.

## Safety: local only

Everything runs on loopback and nothing can reach a hosted service.

- `supervisor.mts` starts a **fake Supabase** (`fakeSupabase.ts`, in memory, 127.0.0.1:3392) and the game server
  (127.0.0.1:3391). The game server is started with an explicit environment: the fake URL and a fake key. Every inherited
  Supabase, database, Sentry, PostHog, Render and Vercel variable is dropped, and the supervisor refuses to start the
  server unless its Supabase URL is the local stub.
- The Vite client is started with `VITE_SUPABASE_URL` pointing at the same stub and a fake anon key.
- There is no real account, token, database or credential anywhere in the suite. Accounts are `tok_<uuid>` tokens that only
  the stub understands.

## Run it

```
npm run e2e:mp-playtest --prefix client              # all nine scenarios once (about 8 to 10 minutes)
npx playwright test -c playwright.mp-playtest.config.ts 05      # one scenario by number
npm run e2e:mp-playtest:flaky --prefix client        # every scenario 10 times in one boot, then the flakiness report
node mp-playtest/report.mjs test-results/mp-playtest.json       # turn any JSON report into the per-scenario summary
```

It needs the same dependencies as the normal e2e run (Playwright's Chromium) and ports 3391, 3392, 3393 and 5391 free.
Failures attach the server's recent log, each player's visible text, page console warnings and a screenshot.

## Scenarios

| # | Scenario | Passes when |
|---|---|---|
| 1 | Private room, both players offline together for 5 s | both reconnect, both stay seated, both can play a move |
| 2 | Quick match | two signed-in accounts are matched, reach the game and each play 2 moves |
| 3 | Cancel | A searches then cancels, B searches; B is matched with a third player (not A) and A is idle and never received an offer |
| 4 | A leaves the matchmaking screen right after the offer | B reaches a clear end state (notice or usable screen) with a way out |
| 5 | Seat deadline | one side never takes its seat; the other gets the "match cancelled" notice after about 30 s, with a way back |
| 6 | Reconnect during an offer | A drops and rejoins on a new connection while B never seats; A is told the match is gone |
| 7 | Server restart mid-game | both reconnect to the same game and can move; the report says exactly what was lost |
| 8 | Auth outage | with the stub auth returning 503, a signed-in player who reconnects is never shown as a guest and recovers when auth returns |
| 9 | Hard kill right after a move | informational, never fails: records what the players see and what recovers |
| 11 | Idle forfeit (real time, about 3.5 minutes) | a connected player to move who makes no move is warned at about 2:00 and forfeits at about 3:00 (`missed_turns`, the opponent wins), both clients told exactly once |

Waits are event driven: authoritative `state:update` sequence numbers, socket events (`queue:matched`,
`room:match_abandoned`, ...), the stub's own auth counters, and visible UI state. The only timed gates are the ones a
scenario defines itself (the 5 s outage in scenario 1).

## What the fake Supabase does and does not model

It implements `/auth/v1/user`, a small PostgREST-style table store (`eq` / `in` filters, upsert, `return=representation`),
the `persist_room_live_session` and `next_room_writer_epoch` RPCs, and an outage switch. It does **not** implement row
level security, the database triggers and fences from `supabase/migrations`, or any RPC beyond those two (the others
answer `null`). Findings about durability are therefore findings about what the server asks the database to store, not
about the database's own fences. Treat a durability result as a lead to confirm against a real local Postgres.

## First 10x run (local, fake database)

Each scenario run 10 times in one boot. Pass counts: 1: 9/10, 2: 8/10, 3: 10/10, 4: 0/10, 5: 10/10, 6: 10/10,
7: 0/10, 8: 10/10, 9: 10/10 (informational). Medians: 3 about 7 s, 5 and 6 about 36 s, 8 about 10 s, 1 and 2 about
100 s, 7 about 175 s.

**Flaky (harness, not product):** scenarios 1 and 2 each failed on the same pattern: the move-playing helper timed out
because one player's tile placement did not register (one move took about 125 s). The helper, not the game, is the
suspect; do not gate on 1 and 2 until it is fixed.

**Candidate product bugs (unconfirmed; the stub database has no fences, so durability results are leads):**

1. *Server restart mid-game (scenario 7).* After a restart both clients show "Connection restored. Match recovered"
   but no state update arrives, and the client does not re-send `room:join`. In `useMultiplayerConnection.ts`,
   `trySavedRoomAutoJoin` returns early while the session still holds a joined room code. Reproduce:
   `npx playwright test -c playwright.mp-playtest.config.ts 07`. Note: in the 10x run scenario 7 also hit the
   flaky helper during game setup, so its 0/10 mixes both causes; the "no state after restart" failure was seen in
   isolated runs.
2. *A leaves the matchmaking screen right after the offer (scenario 4).* B is seated in a dealt game, A never seats,
   and B receives no `room:match_abandoned` notice within 75 s (scenario 5, where A never joins at all, cancels at
   about 30 s). Caveat: the scenario 4 phone was still portrait, so B's text shows "Rotate to Play"; the missing
   cancel event is the evidence, not the text. Reproduce: `... 04`.

Nothing in product code was changed. Nightly CI: not enabled; scenarios 3, 5, 6, 8 are stable (10/10) and could gate
first.

## Adding a scenario

Put `NN-name.spec.ts` in `mp-playtest/scenarios/`, use `kit.ts` (`makeAccount`, `newPlayer`, `openQuickMatch`,
`playUntilEachMoved`, `watchEvents`, `waitEvent`, `dropRoomJoin`, `sup('/restart')`, ...), call `installDiagnostics` and
reset the stub in `beforeEach`. Never add a fixed sleep: wait on an event or a condition.

## Proposed nightly job (NOT enabled)

Do not enable this until the 10-run flakiness report is clean for every scenario that is meant to gate. A reasonable
shape, to be added as `.github/workflows/mp-playtest-nightly.yml` only after review:

```yaml
name: MP playtest (nightly)
on:
  schedule: [{ cron: '17 5 * * *' }]
  workflow_dispatch: {}
jobs:
  playtest:
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: npm run build -w @racehorse/game-core && npm run build -w @racehorse/review-engine
      - run: npx playwright install --with-deps chromium
      - run: npm run e2e:mp-playtest --prefix client
      - uses: actions/upload-artifact@v4
        if: always()
        with: { name: mp-playtest-results, path: client/test-results }
```

It needs no secrets. Start it as report-only (`continue-on-error: true`) and promote individual scenarios to gating
once they have a clean run history.
