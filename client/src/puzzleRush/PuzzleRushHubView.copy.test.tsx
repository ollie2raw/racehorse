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

  it('keeps the existing copy when the official attempt is not invalidated', () => {
    render(<PuzzleRushHubView viewModel={viewModel()} actions={{ onBack: () => {}, onStart: () => {} }} />);
    expect(screen.getByText('Counts today')).toBeInTheDocument();
    expect(screen.getByText('Ready to start')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start Puzzle Rush/ })).toBeInTheDocument();
    expect(document.querySelector('[data-ui="rush-official-invalidated-notice"]')).toBeNull();
  });

  it('keeps the existing played-today copy', () => {
    render(<PuzzleRushHubView viewModel={viewModel({ playedToday: true })} actions={{ onBack: () => {}, onStart: () => {} }} />);
    expect(screen.getByText('Unlimited')).toBeInTheDocument();
    expect(screen.getByText('Played today')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Play Again/ })).toBeInTheDocument();
  });

  it('when the official attempt was invalidated: no Counts today / Unlimited claim, plain notice, practice CTA', () => {
    render(
      <PuzzleRushHubView viewModel={viewModel({ officialInvalidated: true })} actions={{ onBack: () => {}, onStart: () => {} }} />,
    );
    expect(screen.queryByText('Counts today')).toBeNull();
    expect(screen.queryByText('Unlimited')).toBeNull();
    expect(screen.queryByText('Ready to start')).toBeNull();
    const notice = screen.getByText(/Today.s official attempt didn.t count/);
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice.textContent).toContain("practice runs won't appear on Today's leaderboard");
    expect(notice.textContent).not.toMatch(/streak|best/i);
    expect(screen.getByRole('button', { name: /Play practice run/ })).toBeInTheDocument();
  });
});

describe('PuzzleRushHubView streak label', () => {
  it('labels the combined streak "Daily streak"', () => {
    render(<PuzzleRushHubView viewModel={viewModel()} actions={{ onBack: () => {}, onStart: () => {} }} />);
    expect(screen.getByText('Daily streak')).toBeInTheDocument();
    expect(screen.queryByText(/^Streak$/)).toBeNull();
  });
});
