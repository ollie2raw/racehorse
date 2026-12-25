# Spectating: post-launch product ruling (owner, 2026-12-25)

Status: RULING RECORDED, NOTHING TO BUILD NOW. Spectating is not part of v1 and stays hidden in the app (`docs/LAUNCH_V1.md`).

## The ruling
- Spectating arrives AFTER launch.
- It is FRIENDS-ONLY and OPT-IN: a player chooses to let accepted friends watch; nobody else can.
- There is NO public Live surface (no public list of games, no "watch anyone").
- There is NO delay: friends see the game as it happens.
- What a spectator sees: the board, the scores and the tile counts. A spectator NEVER sees any player's hand.
- A player may opt in to reveal THEIR OWN hand to their friends; nobody else's hand is ever revealed by that choice, and it is off by default.

## What this changes in the existing design
- The server's current spectator support (the rated-room spectate flow, the 60 second delay default and the join snapshot ring from the 2026-12 hardening work; shared contract types in `match-protocol`) was built for a public, delayed model. It is dormant in v1 (the client does not expose it) and is to be REDESIGNED for this ruling before any client work: friends-only access check, opt-in flag per game, no delay, hand never in the spectator payload (the allowlist masking and deep-scan tests already enforce "no hands to spectators"; the optional own-hand reveal needs its own explicit, per-player, per-game flag and a separate payload field).
- Properties any implementation must keep: server authority; the spectator payload is built from an allowlist; a spectator cannot act or influence the game; a blocked player can never spectate the blocker; spectating does not change ratings or results; bounded resources (spectators per room).
- Tier: any server change here touches room lifecycle and masking: Tier C (owner reads before merge), plus client work (Tier B).

## Not now
No code, flags or UI for this before the first App Review result. This note is the only deliverable.
