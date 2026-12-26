import { describe, expect, it } from 'vitest';

/**
 * The In Progress ring on the home cards is handed `var(--token)` values. Appending a hex alpha to one
 * (`${color}a6`) yields `var(--token)a6`, which is invalid CSS, so the declaration is dropped and the ring
 * loses its intended translucency. Alpha on a var() colour must go through color-mix().
 */
describe('HomeScreen ring border colour', () => {
  const source = Object.values(
    import.meta.glob('./HomeScreen.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>,
  )[0] ?? '';

  it('reads the component source', () => {
    expect(source).toContain('StatusRow');
  });

  it('never appends a hex alpha to an interpolated colour', () => {
    expect(source).not.toMatch(/\$\{\s*\w*[cC]olor\s*\}[0-9a-fA-F]{2}\b/);
  });

  it('derives the ring border from the colour with color-mix', () => {
    expect(source).toMatch(/borderColor:\s*`color-mix\(in srgb, \$\{color\} 65%, transparent\)`/);
  });
});
