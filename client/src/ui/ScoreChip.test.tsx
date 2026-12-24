// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScoreChip, ScoreChipMessage } from './ScoreChip';

// The app tsconfig has no node types: load fs through a non-literal dynamic import (same idiom as journeyModuleBoundary.test.ts).
const nodeFsId = 'node:fs';
const fs = (await import(/* @vite-ignore */ nodeFsId)) as { readFileSync: (file: string, encoding: 'utf8') => string };
const scoreChipCss = fs.readFileSync('src/ui/scoreChip.css', 'utf8'); // vitest runs from client/

afterEach(cleanup);

describe('ScoreChip', () => {
  it('is styled by the shared class alone: no inline style, so nothing inline can bounce or ignore Reduce Motion', () => {
    const { container } = render(
      <ScoreChip tone="you" visible><ScoreChipMessage message="You scored +2 · 17 pts" /></ScoreChip>,
    );
    const chip = container.querySelector('.rh-score-chip')!;
    expect(chip.className).toContain('rh-score-chip--you');
    expect(chip.className).toContain('is-visible');
    expect(chip.getAttribute('style')).toBeNull();
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
    expect(chip.textContent).toBe('You scored +2 · 17 pts');
    expect(container.querySelector('.rh-score-chip__points')?.textContent).toBe('+2');
  });

  it('is hidden from assistive tech unless it owns the live region (another region already announces the score)', () => {
    const { container, rerender } = render(<ScoreChip tone="bot" visible={false}>x</ScoreChip>);
    expect(container.querySelector('.rh-score-chip')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[role="status"]')).toBeNull();
    rerender(<ScoreChip tone="bot" visible announce="Fritz scored +3">x</ScoreChip>);
    expect(container.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Fritz scored +3');
  });

  it('keeps a message with no points as plain text', () => {
    const { container } = render(<ScoreChip tone="bot" visible><ScoreChipMessage message="Opponent passed" /></ScoreChip>);
    expect(container.textContent).toBe('Opponent passed');
    expect(container.querySelector('.rh-score-chip__points')).toBeNull();
  });
});

describe('scoreChip.css', () => {
  const css = scoreChipCss.replace(/\/\*[\s\S]*?\*\//g, '');

  it('uses the 120 ms standard motion with no overshoot easing and no scale', () => {
    expect(css).not.toMatch(/cubic-bezier\(/);
    expect(css).not.toMatch(/scale\(/);
    expect(css).toContain('var(--duration-fast)');
    expect(css).toContain('var(--ease-premium)');
  });

  it('removes movement and transition under prefers-reduced-motion', () => {
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toMatch(/transition:\s*none/);
    expect(block).toMatch(/transform:\s*translate\(-50%, 0\)/);
  });
});
