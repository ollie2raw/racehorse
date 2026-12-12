import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PuzzleRushHubView, type PuzzleRushHubViewModel } from './PuzzleRushHubView';

vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));

const viewModel = (over: Partial<PuzzleRushHubViewModel> = {}): PuzzleRushHubViewModel => ({
  runDate: '2026-12-10',
  personalBest: 900,
  streakDays: 4,
  playedToday: false,
  stages: [],
  baseSeconds: 120,
  startPending: false,
  error: null,
  showNav: false,
  ...over,
});

describe('PuzzleRushHubView copy', () => {
  it('does not claim only the first run counts for the streak (any finished run does)', () => {
    render(<PuzzleRushHubView viewModel={viewModel()} actions={{ onBack: () => {}, onStart: () => {} }} />);
    expect(screen.queryByText(/only the first run counts for the streak/i)).toBeNull();
    // Wording as reviewed: invalidated runs do not count, and the first run holds the ranking slot.
    expect(
      screen.getByText(
        'Any completed run keeps your streak; only your first run of the day can rank on the daily board.',
      ),
    ).toBeInTheDocument();
  });

  it('shows a notice when a resumed run is too old to be scored', () => {
    render(
      <PuzzleRushHubView
        viewModel={viewModel({ staleRunNotice: true })}
        actions={{ onBack: () => {}, onStart: () => {} }}
      />,
    );
    expect(document.querySelector('[data-ui="rush-stale-run-notice"]')?.textContent).toMatch(
      /A run from earlier was never saved and is too old to be scored/,
    );
  });
});
