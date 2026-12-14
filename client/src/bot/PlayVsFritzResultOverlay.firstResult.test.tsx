// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayVsFritzResultOverlay } from './PlayVsFritzResultOverlay';
import type { PostGameReviewView } from './postGameReviewView';

afterEach(cleanup);

const review: PostGameReviewView = {
  status: 'ready', canOpen: true, statusText: 'Analysis complete', accuracyText: '80%', gradeText: 'B',
  progress: null, note: null, costliest: null, canRetry: false, retryLabel: 'Try again', retrying: false,
};

function overlay(extra: Record<string, unknown> = {}) {
  render(
    <PlayVsFritzResultOverlay
      won
      opponentLabel="Fritz"
      youScore={67}
      botScore={23}
      onRematch={vi.fn()}
      onChangeSetup={vi.fn()}
      onReviewGame={vi.fn()}
      review={review}
      {...extra}
    />,
  );
}

describe('PlayVsFritzResultOverlay firstResult', () => {
  it('default keeps Review primary and first', () => {
    overlay();
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names.indexOf('Review game')).toBeLessThan(names.indexOf('Rematch'));
    expect(screen.getByRole('button', { name: 'Review game' }).className).toContain('dfd__btn--primary');
    expect(screen.getByText('Play vs Fritz')).toBeTruthy();
  });

  it('first variant swaps the eyebrow and makes Rematch lead', () => {
    overlay({ firstResult: true });
    expect(screen.queryByText('Play vs Fritz')).toBeNull();
    expect(screen.getByText('Your first game vs Fritz')).toBeTruthy();
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names.indexOf('Rematch')).toBeLessThan(names.indexOf('Review game'));
  });

  it('keeps Review disabled when it cannot be opened', () => {
    overlay({ firstResult: true, review: { ...review, canOpen: false } });
    expect((screen.getByRole('button', { name: 'Review game' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('first variant without a review leaves Rematch the only primary', () => {
    overlay({ firstResult: true, review: null });
    expect(screen.getByRole('button', { name: 'Rematch' }).className).toContain('dfd__btn--primary');
  });

  it('is ignored when customActions are supplied', () => {
    overlay({ firstResult: true, customActions: [{ label: 'Go', onClick: vi.fn(), variant: 'primary' }] });
    expect(screen.getByText('Play vs Fritz')).toBeTruthy();
  });
});
