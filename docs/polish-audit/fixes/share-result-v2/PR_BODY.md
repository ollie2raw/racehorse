# Share result v2: Daily Fritz preview before sharing (Tier B, client only)

**Tier B** (client UI and copy). Branch `feat/share-result-v2`. The Puzzle Rush half is NOT in this PR: it is parked on `feat/share-result-v2-rush` (no PR) so this one fits the bundle cap with no baseline exception.

## What a player sees
Before: Share Result on the Daily Fritz result card copied or shared at once, so the player never saw the words.
After (flag on): Share Result opens a small dialog "Share preview" with the exact text, then Share or Cancel. Cancel, Escape or tapping outside shares nothing. A native sheet cancel closes the preview with no copy and no toast. Web: Web Share, else copy with the existing "Copied" label; a failed copy shows "Couldn't copy". Focus starts on Share and returns to the Share Result button on close.

## Flag story (one flag)
The preview is on exactly when `VITE_DAILY_FRITZ_SHARE_CARD` is on. Flag off: no preview, identical behaviour, default build unchanged. No new flag, no new env var, no runbook change. Rollback = unset `VITE_DAILY_FRITZ_SHARE_CARD` and redeploy.

## Text
The preview shows the same string that is shared (`buildShareText(overlay)`: the spoiler-free card with the flag on). No tiles, per-game scores, username or streak (asserted in tests).

## What changed to fit the bundle
One small hook, `client/src/lib/useSharePreview.tsx`, built directly on the existing `Modal` and `Button` primitives (no separate modal component, no own focus-trap code, no config module). Two findings drove the size: a lazy chunk costs more than it saves here (its preload dependency list is about 0.8 kB), and the React Compiler memo boilerplate was larger than the logic, so the hook opts out with `'use no memo'`. Accepted behaviour change from the first version: Tab is not wrapped inside the dialog beyond what the `Modal` primitive does (`aria-modal` dialog, Escape and backdrop close).

## Evidence
Screenshots in this folder: `daily-fritz-share-preview-375x667.png`, `daily-fritz-share-preview-1280x800.png` (from the first version's markup; the dialog is the same primitive, spacing from the same CSS class names, retaken screenshots not done).
Tests: `client/src/components/SharePreviewModal.test.tsx`, `client/src/dailyFritz/DailyFritzFinalResultOverlay.sharePreview.test.tsx` (failed first in the earlier commit: the module did not exist; updated for the move, Tab-wrap test replaced by focus start/return). Local: vitest components, dailyFritz, puzzleRush, lib pass (887 tests); `tsc -b` clean.

## Bundle (CI-equivalent build command, local)
Main: 3500.1 kB total JS. This branch: 3500.9 kB, about +0.8 kB (the Daily Fritz overlay chunk, +798 B). Ratchet: OK locally (tolerance 1.0 kB). CI has measured 300 to 500 B above a local build, so it may land near or over the tolerance; no BASELINE commit is made. If CI fails the ratchet, one labelled `BASELINE:` commit of at most 1.5 kB follows.

## Self-review checklist
- [x] failing test first, no flaky test, no e2e spec added
- [x] flag off: default build unchanged; no new flag
- [x] matte surface, tokens, Button/Modal primitives, no `!important`, `rh-` prefix
- [x] bundle ratchet green locally (+0.8 kB)
- [ ] independent review (pending)
- [ ] CI Gate

## Not verified
CI bundle number; a real phone or the native sheet (only mocked); VoiceOver; the runtime Daily Fritz path (`useDailyFritzRuntime`, bot match) beyond the shared overlay unit test; screenshots were not retaken after the slimming.
