import { generateFullSet, shuffleTiles } from '@racehorse/game-core';
import type { Tile } from '../game/types';
import { dealRandom } from './dealRandom';

/**
 * The server's one source of a random deal. game-core no longer shuffles on its own (startNewHand requires a deck, shuffleTiles requires
 * an rng), so real randomness is chosen here, explicitly, and everything else in a game is a pure function of the deck it is given.
 */
export function randomDeck(maxPips: number): Tile[] {
  return shuffleTiles(generateFullSet(maxPips), dealRandom);
}
