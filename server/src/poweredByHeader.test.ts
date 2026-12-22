import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('server banner', () => {
  it('turns off the x-powered-by header on the express app', () => {
    const source = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf8');
    expect(source).toMatch(/^app\.disable\('x-powered-by'\);$/m);
  });
});
