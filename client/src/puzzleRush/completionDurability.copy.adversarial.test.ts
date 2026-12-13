import { describe, expect, it } from 'vitest';
import { playerFacingMessage } from './completionDurability';

describe('playerFacingMessage', () => {
  it('never leaks routing/dev text or raw fetch errors', () => {
    expect(
      playerFacingMessage('Puzzle Rush backend returned HTML for /api/puzzle-rush/complete. Check production API routing / VITE_SERVER_URL.'),
    ).toBe('Could not reach the Puzzle Rush server.');
    expect(playerFacingMessage('Failed to fetch')).toBe('No connection.');
    expect(playerFacingMessage('Load failed')).toBe('No connection.');
  });
  it('keeps server and timeout messages', () => {
    expect(playerFacingMessage('Request timed out. Please try again.')).toBe('Request timed out. Please try again.');
    expect(playerFacingMessage('Puzzle Rush run not found.')).toBe('Puzzle Rush run not found.');
  });
});
