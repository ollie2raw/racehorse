import { describe, expect, it } from 'vitest';
import leafSource from './serializeBoardState.ts?raw';
import ghostMatchHelpersSource from '../modules/ghost/ghostMatchHelpers.ts?raw';
import { serializeGhostBoardState as fromLogic } from './logic';
import { serializeGhostBoardState } from './serializeBoardState';

describe('serializeGhostBoardState', () => {
  it('is the same function whichever module it is imported from', () => {
    expect(fromLogic).toBe(serializeGhostBoardState);
    expect(serializeGhostBoardState(null)).toBe('board:empty');
  });

  // The game-record outbox is imported by App, so it is in the entry bundle. ghost/logic.ts imports the bot engine; reaching it from the
  // record path put the whole engine (about 75 kB gzip) in the initial load of every page.
  it('lives in a leaf module, and the always-loaded record path does not import the bot-engine-bearing logic.ts', () => {
    expect(leafSource).not.toMatch(/botEngine|botHeuristics|from '\.\/logic/);
    expect(ghostMatchHelpersSource).not.toMatch(/ghost\/logic/);
  });
});
