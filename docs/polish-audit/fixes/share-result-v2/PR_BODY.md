# Share result v2: preview before sharing (Tier B, client only)

**Tier B** (client UI and copy). Branch `feat/share-result-v2`.

## What a player sees
Before: Share on a Daily Fritz or Puzzle Rush result copied or shared at once, so the player never saw the words.
After (flag on): Share opens a small dialog "Share preview" with the exact text, then Share or Cancel. Cancel or Escape shares nothing. Native sheet cancel closes the preview with no copy and no toast. Web: Web Share, else copy with the existing "Copied" label; a failed copy shows "Couldn't copy".
Flags: Daily Fritz preview only when `VITE_DAILY_FRITZ_SHARE_CARD` is on (flag off: no preview, identical behaviour). Puzzle Rush: new build-time `VITE_SHARE_PREVIEW` (`true`/`1`, default off; the repo had no Puzzle Rush share flag). Runbook row added.

## Text
Single source: the preview shows the same string that is shared (Daily Fritz: `buildShareText(overlay)` = spoiler-free card with the flag on; Rush: `buildRushShareText`). The Rush text is unchanged: puzzle number (day), a fixed 15-cell solved/unsolved grid, "N solved", site. It has no username and no puzzle content, and the builder takes only solved count and date. It carries no points total: only the solved count is persisted for both surfaces.

## Evidence
Screenshots in this folder: `share-preview-375x667.png`, `share-preview-1280x800.png` (Rush text), `daily-fritz-share-preview-375x667.png`, `daily-fritz-share-preview-1280x800.png` (over the Daily Fritz result card; elementFromPoint confirmed the dialog is on top). Taken from a throwaway Vite harness, not committed.
Tests (failed first: the module did not exist): `client/src/components/SharePreviewModal.test.tsx`, `client/src/dailyFritz/DailyFritzFinalResultOverlay.sharePreview.test.tsx`. Cover: opens with exact text, Share calls the share path once with it, Cancel/Escape share nothing, native cancel closes with no copy or toast, copy toast, failed copy, flag off unchanged, preview string equals shared string with no tiles, per-game scores, username or streak, focus starts on Share, Tab wraps, focus returns on close.
Local: vitest dailyFritz, puzzleRush, lib, components suites pass; `tsc -b` clean; eslint clean on touched files; `check:architecture` certified locally (INV-06b skipped in worktree).

## Bundle (CI-equivalent build)
Main: 3499.3 kB total JS (baseline 3499.2). This branch: 3502.1 to 3502.3 kB, about +3.0 kB. That is over the 1.0 kB tolerance and over the 1.5 kB BASELINE cap, so **no BASELINE commit was made and the ratchet fails as it stands**. New `SharePreviewModal` chunk about 1.9 kB (plus the existing shareOrCopy it now shares), rest in the two Rush screens, the overlay and the hook. Needs a decision: trim further, or a justified larger baseline.

## Self-review checklist
- [x] failing test first, no flaky test, no e2e spec added
- [x] flags default off, default build unchanged
- [x] matte surface, tokens, Button/Modal primitives, no `!important`, `rh-` prefix
- [ ] bundle ratchet green (NOT: +3.0 kB)
- [ ] independent review (not done)
- [ ] CI Gate

## Not verified
CI; a real phone or the native sheet (only mocked); VoiceOver; the runtime Daily Fritz path (`useDailyFritzRuntime`, bot match) beyond the shared overlay unit test; Rush preview on the live screens (harness only).
