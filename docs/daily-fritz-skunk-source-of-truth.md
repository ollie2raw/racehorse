# Daily Fritz skunk — source of truth

Daily Fritz is a **best-of-3** daily set. Skunk rules apply on **any game (1, 2, or 3)** but only **games 1 and 2** can change set outcome mechanically.

## Definition

A **skunk** is winning a game while the **opponent’s final score is under 30** (0–29). A score of **30 or more** is never a skunk.

Implementation: `isDailyFritzSkunk(losingScore)` where `losingScore` is the defeated side’s points.

## Mechanical set impact (games 1–2 only)

Only a skunk in **game 1** or **game 2** can end the full set early by counting as **two game wins** for the skunking side:

| Scenario | Set result | Notes |
|----------|------------|--------|
| Player skunks Fritz in **game 1** | Player wins set immediately; published score **2–0** | `instantSkunk: true`; skunk counts as two game wins |
| Fritz skunks player in **game 1** | Fritz wins set **0–2** immediately | `instantSkunk: true` |
| Player skunks Fritz in **game 2** after winning game 1 | Player wins set **2–0** (two games played) | Two real wins; G2 skunk is metadata |
| Player skunks Fritz in **game 2** after losing game 1 (1–1) | Player wins set immediately | G2 skunk ends set at **1–1 games played** |
| Fritz skunks player in **game 2** after player won game 1 (1–1) | **Fritz wins set immediately** | G2 skunk ends set at **1–1 games played** |
| Fritz skunks player in **game 2** after Fritz won game 1 | Fritz wins set **0–2** (two games played) | Two real Fritz wins; G2 skunk is metadata |

Skunk does **not** apply after the set is already decided (e.g. no further games once a side has two wins).

## Game 3 — metadata only

A skunk in **game 3** is still detected and stored (`skunk: true`, “Decider Skunk” badges, leaderboard rank tiers) because the loser was under 30.

It has **no mechanical set impact**: the set is already going to a decider at 1–1, and the winner is determined by that single game win (set finishes **2–1**). Game 3 skunk does **not** inflate game counts or trigger `instantSkunk`.

## Leaderboard ranking (two versions)

How a day's board is ordered is a **ranking version**, published with the day's challenge (`rankingVersion`, `DAILY_FRITZ_RANKING_VERSION` in
`server/src/dailyFritzPublishedChallenge.ts`) and pinned by every attempt when it starts. A day is always ranked with the version it was published with,
so changing the rule never reorders an earlier board: `buildDailyFritzLeaderboard` reads the version from the day's attempts
(`resolveDailyFritzLeaderboardRankingVersion`: one agreed supported version, else version 1) and `sortDailyFritzLeaderboard(rows, version)` applies it.
The leaderboard response carries `ranking_version`, and the screen explains it in one line ("How ranking works").
Neither the verifier nor the scoring contract changes: the version only decides the order of finished sets.

Wins always rank above losses. Losses are ordered the same way in both versions (games won, games lost, margin, finish time).

**Which version a day uses.** A day uses the version its attempts pinned. The transactional path (`DAILY_FRITZ_TRANSACTIONAL_COMMANDS` on; **on in production**, read from the
server's public `/ready` on 2026-12-20) pins it from the published challenge. The legacy path (flag off) publishes no challenge and does not write or read
`ranking_version`, so its attempts are unpinned; an unpinned day uses version 2 from `DAILY_FRITZ_RANKING_V2_FIRST_RUN_DATE` (2026-12-22) and version 1 before it, so v2 applies
with the flag either way. A pinned version always wins over the date.

### Version 1 (every day whose challenge was published before this change was deployed; kept unchanged)

Only a player who **wins the set by skunking Fritz** receives skunk priority. Every such result ranks above a normal set win regardless of point
differential. Player skunks rank by earliest game (game 1, then game 2, then game 3); player skunks in the same game rank by total point differential.
Then: games won, games lost, total point differential, earlier finish.

### Version 2 (challenges published after this change is deployed; owner-approved)

A day whose challenge row already exists when the change deploys keeps version 1 for that whole day. A day whose challenge is not published yet when it deploys
is published as version 2.

For set wins, in this order:

1. **Fewest games lost**, on the published score. A first-game skunk publishes 2-0 (0 lost); a second-game skunk after a lost first game publishes 1-1 (1 lost).
2. **Skunk tier**: a player-earned skunk outranks none, and an earlier skunk outranks a later one (game 1, then game 2, then game 3).
3. **Total point margin** (larger first).
4. Earlier finish.

The board of 2026-12-20 shows the difference (set scores and margins as published; nonniee won 1-1 with a game 2 skunk, hafnerjan 2-1 with a game 3 skunk,
oliver 2-0 with no skunk):

| Player | Set | Skunk | Margin | Version 1 | Version 2 |
|---|---|---|---|---|---|
| oliver | 2-0 | none | +69 | 3rd | **1st** (lost 0 games) |
| nonniee | 1-1 | game 2 | +17 | **1st** | 2nd (lost 1, earlier skunk) |
| hafnerjan | 2-1 | game 3 | +51 | 2nd | 3rd (lost 1, later skunk) |

Golden tests: `server/src/dailyFritzRanking.test.ts` (this board under both versions, one case per rule in this document under both versions, tiebreaks,
version resolution, and that a stored version 1 challenge stays valid while a new one publishes version 2).

## Normal (non-skunk) games

Each non-skunk win counts as **one** game toward the best-of-3. First side to **two** game wins wins the set (2–0, 2–1, 0–2, or 1–2).

## Code references

| Area | File |
|------|------|
| Server rules + set assembly | `server/src/dailyFritzSkunk.ts` |
| Server tests | `server/src/dailyFritzSkunk.test.ts`, `server/src/dailyFritzRanking.test.ts` |
| Client labels / overlays / ranking line / SKUNK WIN badge | `client/src/dailyFritz/skunk.ts`, `DailyFritzLeaderboardScreen.tsx` |

## QA checklist

- [ ] G1 player skunk → set 2–0, no game 2
- [ ] G1 Fritz skunk → set 0–2, no game 2
- [ ] G1 player win, G2 Fritz skunk (player &lt; 30) → Fritz wins set immediately
- [ ] G1 Fritz win, G2 player skunk (Fritz &lt; 30) → player wins set immediately at 1–1
- [ ] G1 player win, G2 player skunk → set 2–0
- [ ] G1/G2 loser at 30+ → no skunk flag
- [ ] G3 decider skunk → skunk badge present, set 2–1, `instantSkunk: false`
- [ ] Version 2 day: a clean 2-0 outranks a skunk that took a third game; a G1 skunk outranks a plain 2-0 (both lost 0)
- [ ] Version 1 day (any earlier date): order unchanged, and the screen says "skunk wins first"
- [ ] A set won by skunking Fritz shows SKUNK WIN beside the set score (also at 1-1); a lost set never does
