import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('generate-og-images.mjs', () => {
  it('labels the puzzle card Puzzle Rush, never the retired Daily Puzzle', () => {
    const source = readFileSync(path.resolve(process.cwd(), 'scripts/generate-og-images.mjs'), 'utf8');
    expect(source).not.toContain('Daily Puzzle');
    expect(source).toContain("eyebrow: 'Puzzle Rush'");
  });
});
