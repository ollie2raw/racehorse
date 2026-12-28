# Home: restore the Dec 15 look (owner ruling 2026-12-26)

How the old look was found: no screenshot of it is in the repo, so it was rebuilt from git. Commit 6003a5da (2026-12-15, the last
commit of that day) was checked out as a detached, throwaway worktree (node_modules symlinked, deleted afterwards) and rendered with the
same Playwright script as the current build. Files read from that commit: `client/src/screens/RacehorseHomeArt.css`,
`client/src/screens/HomeScreen.tsx`, `client/src/components/nav/AppBottomTabBar.*`, `client/src/styles/rh-glow-underline.css`.

What the old look was: the hero art box is the whole card (inset 0, `cover`) with a left-to-right fade mask and a dark scrim behind the text
column; the Home mode row has a centred 4px glowing accent underline per tab at rest. The art files themselves have not changed since
Dec 15 (only a tighter crop file was added later and is no longer referenced by the Home cards).

The look to match is the owner's screenshot of the old Home (not committed: it shows a signed-in account). `contact-sheet-old187-vs-after-1280x800.jpg` crops its cards, streak strip and bar next to this branch.
The Dec 15 scrim, text column (60% of the card) and art are restored as in that screenshot; only a narrow dark band behind the blurb and the Play button (78% obsidian) is added so their worst pixel stays at 4.5:1 or better over the bright helmet and dominoes. Differences from the screenshot: those two bands; the card is named Puzzle Rush, not Daily Puzzles; Tournament has no SOON pill; mode colours follow the owner ruling (Multiplayer `--tier-standard`, Learn `--tier-rookie`) where the screenshot shows the older `--accent-blue` and `--accent-teal`; the web page here is signed out (no streak strip, Sign In instead of the profile).

Images (all under 60 kB): `before-*` current main (77f0d9b2), `old-reference-dec15-*` commit 6003a5da, `after-*` this branch, at 1280x800,
390x844 and native 844x390 (`.rh-native` set after load). `after-phone-tabbar-390x844.jpg` is the phone tab bar (Learn active).
`contrast.md` is the worst-pixel table (text hidden, pixels behind each text's own rect sampled; large text 3:1, small 4.5:1).
Note on the old reference: Tournament shows "SOON" there; that pill is gone on main and stays gone.

The tinted desktop Play-button fill from the old screenshot is dropped on purpose: the button sits on the same 78% obsidian band as the blurb so its label stays legible over the helmet.

Re-running the numbers: `contrast-sampling.spec.ts.txt` (hero cards) and `bar-states-sampling.spec.ts.txt` (bar states) are the Playwright specs that produced `contrast.md`. Copy one to `client/e2e/` as a `.spec.ts`, run it with `EVID_OUT=<dir>` under the heavy lock, and delete the copy afterwards.
