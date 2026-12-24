# In-game personality and tile pip audit, 2026-12-24

Tier A (docs and four small JPEG crops). Audit only: no client source, behaviour, test or baseline is changed. Written against `origin/main` at `88afe751`.

Scope per the owner request: (A) inventory of every personality and feedback element in code, (B) pip spacing on tiles with measured evidence, (C) gaps and a ranked list of the smallest upgrades. Product identity is `client/CLAUDE.md` and `AGENTS.md`: serious, restrained, 120 ms motion, two fonts, tokens, no arcade or toy feel.

What was run: a one-off Playwright script against a Vite dev server for this worktree on port 5412, using two throwaway harness pages (not committed) that render the real `DominoTile` and the real `LiveMatchScreen` with the production CSS stack. What was not run: any native build, any real device, any audio output, any multiplayer or bot match end to end. Everything marked "not verified" below is exactly that.

Summary:

1. The 6 face is the uneven one. Its pips sit on a 3 row by 2 column lattice whose column spacing is exactly twice its row spacing, so the vertical edge gap between pips is 0.43 of a pip diameter while the horizontal gap is 1.86. The 5 face, and every other face, is a regular lattice. This holds at every size from 24 to 84 and at every viewport tested (section B).
2. The audio, haptic and motion system is coherent on Play vs Fritz and Daily Fritz. The edges are rough: the multiplayer score toast uses an overshoot easing in inline styles with no reduced-motion path, win confetti ignores reduced motion, and Puzzle Rush and lessons are silent (section A).
3. During play there is almost no personality in words or characters. That fits the identity, so the upgrades in section C are small and deliberately quiet.

## A. Inventory: what exists today

Every row is read from code on `origin/main` at `88afe751`. Paths are under `client/src/` unless stated. "Not verified" marks anything inferred rather than read or run. Nothing in this section was run on a device; the haptics and audio rows describe code paths, not what a player hears or feels.

### A1. Sound (one engine, one shared tile sample, ten synthesised cues)

| Element | Files | Trigger | Notes |
|---|---|---|---|
| Audio engine and mix bus | `audio/audioEngine.ts:1-277` | Context created idle, resumed on first gesture (`installAudioUnlock`, :262) | Static soft limiter (`BUS`, :83); every sound passes through it. Per-sound trims in `utils/sound.ts:41-51`. |
| Tile clack, three voices | `utils/sound.ts:233-272` (`playTileSound`; one decoded sample, `assets/sounds/freesound_community-thwump-85836.mp3`) | Your tile: `modules/player-turn/usePlayerPlacementHandler.ts:229`, `match/session/actions/usePlayAction.ts:160`. Fritz tile (`deal` voice): `modules/bot-turn/botMoveResolution.ts:91`. MP opponent tile: `multiplayer/useMultiplayerPresentation.ts:121` | Panned by where the tile lands; ~1 dB and 4% pitch jitter per hit. |
| Score chime (1, 2 or 3 notes by points) | `utils/sound.ts:429-486` | `modules/match/hooks/useMatchPresentation.ts:231`, `modules/match/hand-lifecycle/handAudioEffects.ts:43`, `multiplayer/useMultiplayerPresentation.ts:148` | Ascending C-E-G sine notes; the source comment calls it an "arcade chime" (:443). |
| Draw sound | `utils/sound.ts:488` | `modules/bot-turn/drawSequence.ts:81`, `embeddedForcedDrawPresentation.ts:150`, `multiplayer/useMultiplayerPresentation.ts:207,235`, `multiplayer/useRoomSocketSync.ts:397` | |
| Blocked hand | `utils/sound.ts:579` | `handAudioEffects.ts:18`, `multiplayer/connectionGameplaySocketHandlers.ts:20` | |
| Hand win / hand lose | `utils/sound.ts:505,523` | `handAudioEffects.ts:25,30`, `connectionGameplaySocketHandlers.ts:35,38` | |
| Match win / match lose | `utils/sound.ts:541,560` | `useMatchPresentation.ts:334,339`, `multiplayer/MultiplayerGameShell.tsx:731,734` | |
| Your-turn chime (E4 then A4) | `utils/sound.ts:597` | `useMatchPresentation.ts:306` (after Fritz's move, 400 ms), `useMultiplayerPresentation.ts:93` | |
| Match-found arpeggio (C-E-G-C, "arcade chime notes" per :644) | `utils/sound.ts:636` | `matchmaking/MatchmakingScreen.tsx:228`; also reused for Puzzle Rush stage changes at `puzzleRush/RushStageTransition.tsx:37` | The one cue that plays outside a match. |
| Unused sound files | `assets/sounds/freesound_community-clack-85854.mp3`, `tile-tap.wav`, `342200__christopherderp__videogame-menu-button-click.wav` | No importer found in `src/` or `e2e/` (grep, not a bundle check) | Dead assets; not a behaviour issue. |
| Mute | `utils/mutePreference.ts` (key `racehorse_muted`), in-match button `match/LiveMatchScreen.tsx:856`, Settings `screens/SettingsScreen.tsx:318-340` | Every play function takes `isMuted` and returns first | Puzzle Rush reads the preference directly (`RushStageTransition.tsx:29`). Haptics are separate from mute. |

### A2. Haptics (native app only)

`utils/haptics.ts` defines nine cues (`tilePlaced`, `opponentTile`, `score`, `bigScore` at 10+, `blocked` double tap, `handWon/Lost`, `matchWon/Lost`). Web is a no-op by design (`hapticsSupported()` is `Capacitor.isNativePlatform()`, :32). Own switch in Settings, shown only in the app (`SettingsScreen.tsx:365`); stored by `utils/hapticsPreference.ts`.

Fire sites mirror the sounds: Play vs Fritz `usePlayerPlacementHandler.ts:230`, `botMoveResolution.ts:92`, `useMatchPresentation.ts:232,335,340`, `handAudioEffects.ts:19,26,31,45`; multiplayer `useMultiplayerPresentation.ts:122,149`, `MultiplayerGameShell.tsx:732,735`, `connectionGameplaySocketHandlers.ts:21,36,39`. No haptic for draw, your-turn, match-found or any emote.

### A3. Motion and visual feedback

| Element | Files | Trigger | Reduced motion |
|---|---|---|---|
| Tile flight (a copy flies hand/Fritz rack to board slot) | `components/board/tileFlight.ts`, `useTileFlight.ts` | Any placement where placement feedback is enabled | Yes: gated by `useMotionAllowed` (`useTileFlight.ts:5-7`, `Board.tsx:150`). |
| Contact ring (ivory ring, 280 ms, 1.3x, 0.5 opacity) | `components/board/contactRing.ts:25-27`, fired `useTileFlight.ts:176` | On landing | Inherits the flight gate. |
| Tile land (6 px settle) | `components/board/placementFeedback.css` (`rh-tile-land`) | Placement | Yes (`@media` in the same file). |
| Draw pulse (`new-draw`, 220 ms rise from 0.55 opacity) | `match/LiveMatchScreen.tsx:105`, CSS `match/match-live-theme.css:636-641,1103-1112` | A tile joins your hand | Yes (`match-live-theme.css:1108`). |
| Score chip `+N` (bot screen) | `bot/view/board/BotMatchScoreToastOverlay.tsx`, CSS `bot/botMatch.css:1147-1200` | Any score in Play vs Fritz, Daily Fritz, guided | Yes (`botMatch.css:1235`). Uses `!important` on background (:1159). |
| Score toast in multiplayer (`Name scored +N . X pts`) | `match/LiveMatchScreen.tsx:764-799` (inline styles), text built `multiplayer/MultiplayerGameShell.tsx:403` | Any score in MP | NO. Inline styles cannot be reached by a media query. Easing is `cubic-bezier(0.34, 1.56, 0.64, 1)` (an overshoot), 250 ms, hardcoded colours. Conflicts with the 120 ms / no-bounce rule. |
| Score count-up | `components/AnimatedScore.tsx`, `hooks/useAnimatedScore.ts:18-20` | HUD and result values | Yes (`useMotionAllowed`). |
| Score digit change | `components/FeedbackNumber.tsx`, `feedbackNumber.css:14` | Exact counters | Yes. |
| HUD score-hit pulse | `LiveMatchScreen.tsx:669,752`, `components/MatchScoreHeader.tsx:52`, CSS `match-live-theme.css:1120` | Score | Yes. |
| Win confetti | `modules/match/hooks/useMatchPresentation.ts:316` (150 particles, hardcoded hex); `multiplayer/MultiplayerGameShell.tsx:738-760` (two bursts, `useWorker`) | You win a match (bot and MP) | NO. Neither call passes `disableForReducedMotion` (library default is `false`, read in `canvas-confetti/src/confetti.js`). Fires even when muted (sound and confetti are independent). |
| Streak flames | `home/components/HomeStreakStrip.tsx` | Home hub only | Not in any match surface. |
| Skunk | `dailyFritz/skunk.ts:111-129` copy, badge in `dailyFritz/DailyFritzFinalResultOverlay.tsx:74` | Daily Fritz set result | Text only; no motion or sound of its own. |

### A4. Characters and words

| Element | Where it exists | Where it does not |
|---|---|---|
| Player avatar (initials on a hashed-hue disc, `components/hub/PlayerInitialsAvatar.tsx`; note it fills with `linear-gradient`, against the no-gradient rule) | Activity feed, leaderboards, profile, friends, lobby, `MatchFoundOverlay.tsx:178,247` | The match HUD: no avatar during play on any surface. |
| Fritz art | Hub and mode cards only (`screens/SinglePlayerHubScreen.tsx:152`, `bot/PlayVsFritz.tsx:178`, `assets/singlePlayerHub/*`) | In a match Fritz is a name and a score. No portrait, no tier look. |
| Fritz tiers (Rookie/Standard/Elite/Master) | Play style differs (`modules/fritz/tierPersonality.test.ts:1-9`) | The player cannot see the difference: no tier name, tone or line in match chrome (not verified beyond the HUD files read). |
| Emotes / quick reactions | Six emoji presets, multiplayer only: `multiplayer/roomReactionEmotes.ts:8`, `components/RoomReactions.tsx` mounted at `LiveMatchScreen.tsx:845` | Never in Play vs Fritz, Daily Fritz, Puzzle Rush, guided or learn. An incoming reaction lands in a popover feed; there is no on-board bubble and no unread cue on the pill (not verified at runtime). No free text, by App Review rule 1.2. |
| Fritz or coach lines in play | Turn label "Fritz is thinking..." (`bot/view/utils/botMatchHudLabels.ts:39`); first-game hints, 6 s, four lines (`bot/view/utils/firstGameHints.ts:75-91`, `bot/view/hud/BotMatchFirstGameHints.tsx`); coach messages (`learning/coachMessaging.ts:735`, `learning/CoachPanel.tsx`) | No reaction line when Fritz scores big, blocks you, draws a lot, or when you play a strong move. No banter by design in this file set. |
| Result-card lines | `bot/BotGameOverModal.tsx:144-156` ("Victory"/"Defeat" plus one factual sentence), `bot/PlayVsFritzResultOverlay.tsx:134`, `dailyFritz/buildFinalOverlayViewModel.ts:104-119` ("Set won", "Fritz takes it", skunk lines) | MP result card copy was not traced (not verified). |

### A5. Presence matrix (P present, Pa partial, M missing, n/a not meaningful)

Columns: PvF = Play vs Fritz (bot match). DF = Daily Fritz (embeds the same bot screen). PR = Puzzle Rush. MPr = multiplayer ranked. MPp = multiplayer private. G = guided match. L = Journey and Learn lessons. Tournament is OUT of v1 and shares the MP shell, so it is not a column.

| Element | PvF | DF | PR | MPr | MPp | G | L |
|---|---|---|---|---|---|---|---|
| Tile clack (own and opponent) | P | P | M | P | P | P | M |
| Score chime | P | P | M | P | P | P | M |
| Draw / blocked / hand and match end sounds | P | P | M | P | P | Pa (no match-end sound found) | M |
| Your-turn chime | P | P | M | P | P | M | M |
| Match-found / stage cue | n/a | n/a | P (stage change only) | P | M (not traced) | n/a | n/a |
| Haptics (app only) | P | P | M | P (no draw cue) | P | Pa | M |
| Tile flight and contact ring | P | P | not traced | P | P | P | not traced |
| Score `+N` chip | P | P | M | Pa (text toast, off-system motion) | Pa | P | M |
| Win confetti | P | P | M | P | P | M | M |
| Skunk callout | M | P | n/a | M | M | M | n/a |
| Emotes | M | M | M | P | P | M | M |
| Avatar in match | M | M | M | M | M | M | M |
| Fritz or opponent line in match | Pa (thinking, hints) | Pa | M | n/a | n/a | P (coach) | P (lesson text) |
| Honours mute | P | P | P (stage cue) | P | P | P | n/a |
| Honours reduced motion | P except confetti | P except confetti | not traced | Pa (toast, confetti) | Pa | P | not traced |

"Not traced" means no sound, flight or reduced-motion path was found in a bounded read; it is not a claim of absence. Journey and Learn lessons contain no `playTileSound`, `playHaptic` or mute reference (grep of `journey/` and `learn/`), so L is a firm M for sound and haptics.

### A6. What the inventory says

1. The sound and motion systems are consistent and well engineered on Play vs Fritz. The gaps are at the edges: multiplayer's toast, confetti, Puzzle Rush, lessons.
2. There is almost no "personality" in words or characters during play. Fritz is a label and a score once a match starts. That is consistent with the identity (serious, restrained) and is the reason upgrades below stay small.
3. Two cues are named arcade chimes in their own source comments (score, match-found). The owner rejected sound tuning, so this audit does not propose changing them.


---

## B. Pip spacing audit

### B1. How pips are drawn

One component draws every tile face in the product: `components/DominoTile.tsx`. It is HTML and CSS, not SVG: each half is a `div.pip-half` of `size x size` px, and each pip is an absolutely positioned round `div.pip` inside it.

- Layout table: `DominoTile.tsx:7-40` gives each face a list of `[row, col]` cells on a 3 by 3 grid. 5 is the four corners plus the centre (:25-31). 6 is rows 0,1,2 by columns 0 and 2 (:32-39). 4 is the four corners, 2 and 3 are the diagonal, 1 is the centre.
- Geometry: `cellSize = size / 3` (:61), `pipSize = Math.max(6, size / 4.2)` (:60), pip centre at `cell * (index + 0.5)` (:84-85). So every pip centre sits on 1/6, 1/2 or 5/6 of the half.
- Skin overrides that touch pips but not positions: `styles/match-gameplay.css:287-296` (`.pip-half` is a flex box with `padding: 3px`, `.pip` an inset shadow), `styles/responsive.css:243` (`padding: 2px !important` on small screens), and a per-skin `transform: scale(...)` on `.pip` in `match/match-live-theme.css:506-508` (0.98), `styles/board/skins/racehorse-matte.css:342-344` (0.96) and `components/handOver/handOverModal.css:293-295` (0.96). Pip colour is per value from `PIP_COLORS` (`DominoTile.tsx:42-49`).
- Padding does not move pips: the half is `border-box` (measured) and pips are positioned from its padding edge, so the measured offset of the pip cluster from the half's centre is at most 0.02 px on every face tested.

### B2. Sizes in use (the `size` prop is the half-width in CSS px)

| Surface | Size | Source |
|---|---|---|
| Hand | 24 minimum, 42 phone cap, 60-68 desktop cap | `match/rackTileSizing.ts:14-24` (cap 42 at 900 px wide and below, ramp to the desktop cap between 900 and 1000 px) |
| Board | Laid out at 84 (default prop 72) and then scaled by the board camera | `bot/view/board/BotMatchBoardStage.tsx:191`, `components/Board.tsx:98` |
| Boneyard | Face-down tiles: no pips | `DominoTile.tsx:160-186` |
| Draw and ghost overlay | 52 | `bot/view/board/BotMatchGhostBoardOverlays.tsx:25` |
| Pre-game draw (revealed) | 44 | `match/preGameDraw/PreGameTileDrawBoard.tsx:14` |
| Result card (hand over reveal) | 56, 48, 42 or 36 by tile count | `components/handOver/HandOverModal.tsx:44-49` |
| Puzzle Rush, Daily Puzzle | Responsive hand size | `puzzleRush/PuzzleRushPlayView.tsx:283`, `dailyPuzzle/useResponsiveHandTileSize.ts:22` |

The same component and the same layout table serve all of them, so one defect shows everywhere.

### B3. Measurements

Method: a throwaway page renders all 28 tiles at half-widths 24, 30, 36, 42, 44, 48, 52.37, 56, 60, 68 and 84, under both the Play vs Fritz skin classes (`walnut-live bot-match-screen racehorse-matte-skin rh-match-live`) and the multiplayer classes (`walnut-live rh-match-live`). For every pip, `getBoundingClientRect` gives the centre relative to its half. Viewports 1280x800, 390x844 (DPR 3) and 844x390 (DPR 3). The numbers are identical across the two skins and across the three viewports to within 0.1 px (differences are only the page zoom factor of the half, about 0.993 of the declared size).

Half-width 56 (a typical hand tile), desktop, pip diameter 12.97 px:

| Face | Row centre spacing | Column centre spacing | Nearest-neighbour edge gap | Gap / pip diameter |
|---|---|---|---|---|
| 2 | 37.09 (diagonal) | 37.09 | 39.48 | 3.04 |
| 3 | 18.54 | 18.54 | 13.25 | 1.02 |
| 4 | 37.09 | 37.09 | 24.12 | 1.86 |
| 5 | 18.54 | 18.54 | 13.25 | 1.02 |
| 6 | 18.54 | 37.09 | 5.57 | 0.43 |

For the 6 at other sizes, gap / pip diameter: 0.36 at half-width 24, 0.43 at 42, 52.37, 56 and 84 (identical in all three viewports). The ratio of column spacing to row spacing is 2.0 at every size.

Reading it:

- Uneven spacing is confirmed, on the 6 only. The 5 is a regular lattice (rows, columns and the centre pip are on the same 1/6, 1/2, 5/6 grid, with the centre equidistant from the four corners). The 6 is a 3 by 2 block stretched to the full width: vertical neighbours sit 5.6 px apart edge to edge, the two columns sit 24.1 px apart, a ratio of about 4.3 to 1. Next to a 5 on the same tile (5-6) the 6 looks cramped in its columns and detached between them. Real dominoes space the 6 on a near-square lattice.
- The cause is the layout table, not the size or CSS: `DominoTile.tsx:32-39` puts the 6's two columns on the outer grid columns 0 and 2 while its three rows use the full 0, 1, 2. The 4 and 5 use the same outer columns but have no neighbours stacked on one column, so only the 6 exposes the stretch. No CSS constant is involved: padding is neutral and the `scale(0.96/0.98)` is applied about the pip's own centre.
- A smaller, separate effect: `pipSize = Math.max(6, size / 4.2)` (:60). Under about half-width 25 the 6 px floor makes pips relatively larger, which is why the 6's gap ratio falls to 0.36 at 24. That is a narrow band (the smallest racks and 8 or more tile hands on a phone).
- Pip centres are fractional (for example 18.54 and 18.55 px, from `cellSize = size / 3` and a 0.993 zoom). Row-to-row variation in the measured geometry is 0.01 px, so there is no layout unevenness among rows; whether anti-aliasing makes some rows look different at DPR 1 was not measured (not verified).
- Phone portrait: the match screen at 390x844 shows "Rotate to Play" instead of tiles in this harness (see the 844x390 and gallery crops). Native landscape was approximated by an 844x390 web viewport. The native shell's own CSS (`.rh-native`, `styles/native-landscape.css`) was not applied: native landscape is not verified.

### B4. Evidence (JPEG crops, `docs/audits/in-game-personality-and-tiles-assets/`)

Rendered from the real component and production CSS; crops only, no baselines.

- `pips-all-faces-half-width-56.jpg`: all 28 tiles at half-width 56, desktop. The 6 in the last row shows the pairs of tight columns.
- `pips-desktop-1280x800-hand-and-board.jpg`: hand 6-6, 5-5, 5-6, 4-6 and board 3-5, 5-5, 5-6, 6-6, 4-6 at 1280x800.
- `pips-landscape-844x390-hand-and-board.jpg`: the same tiles at 844x390 (web viewport).
- `pips-phone-390x844-gallery-lower-rows.jpg`: the 6-x tiles at half-width 42 and 24 at a 390 px wide viewport.

### B5. A proposed fix (not applied)

Move the 6's two columns inward (for example to 0.30 and 0.70 of the half, so column spacing is about 1.2 times row spacing) instead of at the outer cells. This is a change to one table (`pipLayouts[6]`) plus a switch from integer cells to fractional coordinates for that face. It would move every 6 on every surface, so pixel baselines, e2e screenshots and any share image that shows a 6 would need regenerating and an eyeball review. Rules and game-core are untouched, so this is Tier B. Effort estimate is in section C; a before and after screenshot of 6-6 and 5-6 at sizes 24, 42, 56 and 84 should be the acceptance evidence. Not verified: how it reads on a real phone.

Side observation, not a recommendation: pip colours are a per-value rainbow of hardcoded hex (`DominoTile.tsx:42-49`: navy, deep green, sky blue, orange, green, red). The matte skin comment keeps them on purpose ("rainbow colors unchanged"). Whether that fits a serious competitive identity is a design decision and is not assessed here.

---

## C. Gap analysis and ranked smallest upgrades

Launch triage per `CLAUDE.md`: P0 blocks v1, P1 only if under a day and inside the IN scope, P2 is queued after launch and not started. The only item that might qualify above P2 is the pip finding, and it is a rendering defect rather than personality, so it is classed in section B. Everything else is P2. Nothing here is started.

Tier: client-only is Tier B (merge after independent review). Anything touching the server or the emote relay is Tier C.

| Rank | Upgrade | Impact on premium feel | Effort | Risk | Tier | Triage | Order |
|---|---|---|---|---|---|---|---|
| 1 | Even out the 6-pip layout and fix the sub-pixel pip grid (section B) | High: every tile, every screen, every game | 2-4 h plus golden screenshot review | Medium: touches the tile all surfaces share, so every pixel baseline moves | B | Raise to P1 only if the owner agrees it is a defect and the screenshot baselines can be regenerated inside a day; else P2 | First |
| 2 | Move the multiplayer score toast onto the same `rh-score-chip` as the bot screen (shared component, tokens, 120-220 ms ease, reduced-motion respected) | Medium: closes the one visible inconsistency between Play and ranked | 3-5 h | Low-medium: MP screen, no game logic; needs an e2e update | B | P2 (it is an identity and accessibility mismatch, not a crash) | Second |
| 3 | Reduced-motion for confetti (`disableForReducedMotion`) and a decision on whether the burst should survive at all in this identity | Medium for accessibility, low for feel | 1 h | Low | B | P2. Overlaps the existing reduced-motion lane; coordinate rather than duplicate | Third |
| 4 | Show the opponent's name and a quiet avatar chip in the match HUD, and tier name for Fritz | Medium: gives the opponent presence without a mascot | 4-6 h | Medium: HUD space on 390 px and landscape is tight | B | P2 | Fourth |
| 5 | An unread dot on the reactions pill plus a short, non-modal display of an incoming emoji near the opponent's name (multiplayer only) | Low-medium | 3-4 h | Low | B (client only; the server list is unchanged) | P2 | Fifth |
| 6 | A single sentence from Fritz or the coach at two or three high-signal moments (opponent skunk threat, a blocked hand you caused) as plain HUD text | Low-medium | 4-6 h plus copy review | Medium: copy must not claim strength or hidden information (see `fritzTrustCopy.ts`) | B | P2 | After 4 |
| 7 | Puzzle Rush: tile and score sounds and haptics, reusing the shared engine | Low-medium | 3-5 h | Low | B | P2 | After 6 |
| 8 | Delete the three unused sound files and the `PlayerInitialsAvatar` gradient | Low | 1 h | Very low | A or B | P2 | Anytime |

### What not to do

- No mascot, character animation, speech bubbles, or free-text chat. Free text is barred by App Review 1.2, and bubbles read as a game for children.
- No new celebration at hand or match end beyond what exists. Confetti is already the loudest thing in the product.
- No springy or overshooting easing, and nothing longer than the 120 ms / 180 ms / 220 ms tokens in `ui/motion.css`. The MP toast's overshoot is the example to remove, not copy.
- No streak flames, combo counters, XP bursts, coin or sparkle effects inside a match.
- No sound tuning and no opening-deal animation. Both were rejected by the owner; this document proposes neither.
- No new fonts, no hardcoded colours, no gradient fills.

### Owner decisions needed

1. Is uneven pip spacing on the 6 face a defect to fix before launch (P1), or accepted for v1 and queued (P2)? The numbers are in section B.
2. Should win confetti stay in this identity at all? If it stays, it must respect reduced motion; if not, deleting it is the smaller change.
3. Do you want opponent presence in the match HUD (rank 4) at all, given the premium, serious positioning and the limited phone space?
