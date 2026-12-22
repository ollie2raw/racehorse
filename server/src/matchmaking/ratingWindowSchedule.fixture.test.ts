import { describe, expect, it } from 'vitest';
import { ratingWindowMsAt } from './pairing';

// The client wait screen (client/src/matchmaking/ratingWindowSchedule.ts and its test) shows these windows. This pins the same table against the
// real server function, so a server schedule change fails here and reminds you to update the client copy.
const WINDOWS: ReadonlyArray<readonly [number, number]> = [
  [0, 150], [14_999, 150], [15_000, 300], [29_999, 300], [30_000, 500], [59_999, 500], [60_000, Infinity], [600_000, Infinity],
];

describe('ratingWindowMsAt matches the schedule the client shows while queued', () => {
  it.each(WINDOWS)('at %i ms the window is %s', (ms, expected) => {
    expect(ratingWindowMsAt(ms)).toBe(expected);
  });
});
