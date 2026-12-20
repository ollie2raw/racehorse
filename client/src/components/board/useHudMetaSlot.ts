// client/src/components/board/useHudMetaSlot.ts
//
// On the installed phone app, or a phone's browser, in landscape the board is height-bound, and the OPEN pill sitting over the board's corner costs
// real tile size (measured in docs/board-camera-baseline.md). The HUD row above it has room, so there the pill is drawn into
// the HUD's meta slot (InGameBoardHud) instead. Everywhere else the slot stays empty and the pill sits on the board as before.
import { useSyncExternalStore } from 'react';
import { useShortBoardViewport } from './useShortBoardViewport';

export const HUD_META_SLOT_SELECTOR = '[data-ui="hud-meta-slot"]';

// The slot is a DOM element that another component renders, so it is read as an external value rather than copied into state.
// On the first render it is not in the document yet; React re-reads the snapshot right after the commit and, finding it changed,
// re-renders at once, so the pill is drawn into the slot before the browser paints. It is also re-read on every later render, so a
// HUD that remounts (a hand ends, the screen changes) is found again the next time the pill updates.
const subscribe = (): (() => void) => () => {};
const readSlot = (): HTMLElement | null =>
  typeof document === 'undefined' ? null : document.querySelector<HTMLElement>(HUD_META_SLOT_SELECTOR);
const readSlotOnServer = (): HTMLElement | null => null;

// The compact in-game layout is on for the installed Capacitor app (`<html class="rh-native">`, main.tsx) and for a phone's browser
// (`rh-web-phone`, utils/webPhoneClass.ts). This repeats the one-line native check in match/rackTileSizing (isNativeShell) rather than
// importing it: that module would come along into every chunk that contains the pill, the game reviewer's among them, and the
// bundle ratchet counts it.
const isCompactApp = (): boolean =>
  typeof document !== 'undefined' &&
  (document.documentElement.classList.contains('rh-native') || document.documentElement.classList.contains('rh-web-phone'));

// The rail also holds the opponent's score and rack, the turn pill, the history scrubber and my score. Below this width they do not all fit
// beside the OPEN pill (measured at 667pt: about 680pt of content in 635pt), so on an iPhone SE the pill stays on the board's corner.
const MIN_WIDTH_FOR_RAIL_PILL = 740;
const subscribeWidth = (onChange: () => void): (() => void) => {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
};
const readWide = (): boolean => window.innerWidth >= MIN_WIDTH_FOR_RAIL_PILL;

/** The HUD slot to draw into, or null when the pill belongs on the board (not the installed app, not short landscape, or too narrow). */
export function useHudMetaSlot(): HTMLElement | null {
  const shortLandscape = useShortBoardViewport();
  const compact = isCompactApp();
  const wide = useSyncExternalStore(subscribeWidth, readWide, () => false);
  const slot = useSyncExternalStore(subscribe, readSlot, readSlotOnServer);
  return shortLandscape && compact && wide ? slot : null;
}
