import { describe, expect, it } from 'vitest';

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratioOnWhite = (hex: string) => 1.05 / (lum(hex) + 0.05);

// Vitest stubs CSS imports to '' and the app tsconfig has no node types: read through a non-literal dynamic import (see nativeHomeFit.test.ts).
const nodeFs = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync: (path: string, enc: 'utf8') => string };
const tokensCss = readFileSync('src/styles/tokens.css', 'utf8');
const buttonCss = readFileSync('src/components/primitives/Button.css', 'utf8');

describe('primary Button fill', () => {
  it('keeps white text at WCAG AA (4.5:1) on its fill, border included', () => {
    const tokens = tokensCss;
    const fill = tokens.match(/--button-primary-fill:\s*(#[0-9a-fA-F]{6})/)?.[1];
    expect(fill, 'a --button-primary-fill token exists').toBeTruthy();
    expect(ratioOnWhite(fill!)).toBeGreaterThanOrEqual(4.5);
    const css = buttonCss;
    const primary = css.match(/\.rh-btn--primary \{[^}]*\}/)![0];
    expect(primary).toContain('background: var(--button-primary-fill)');
    expect(primary).toContain('border-color: var(--button-primary-fill)');
  });
});
