import { generateFullSet, shuffleTiles, type Tile } from '@racehorse/game-core';

/**
 * A random deal for e2e harnesses. game-core's startNewHand requires a deck (it no longer shuffles with Math.random on its own), and these
 * harnesses have always dealt a random one: their specs read the board they build and never depend on which tiles were dealt.
 */
export function randomDeck(maxPips = 6): Tile[] {
  return shuffleTiles(generateFullSet(maxPips), Math.random);
}
