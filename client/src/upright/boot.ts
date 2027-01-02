// The page's entry when VITE_WEB_UPRIGHT_ROTATE=true (vite.config.ts swaps it in for main.tsx). Nothing of the app is imported until
// this page is known to be the one that runs it, so analytics, error reporting and auth never start twice.
import { mountUprightFrame, shouldFrame } from './frame';

// A failed chunk fetch leaves the prerendered page; reloading is the player's retry.
const startApp = () => void import('../main.tsx').catch((error) => console.error('[Racehorse] app failed to load', error));

if (shouldFrame(window)) mountUprightFrame(window.location.href, startApp);
else startApp();
