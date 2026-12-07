// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SeriesStrip } from './SeriesStrip';

afterEach(cleanup);

describe('SeriesStrip', () => {
  it('renders nothing before a game has been played', () => {
    const { container } = render(<SeriesStrip tally={{ wins: 0, losses: 0, games: 0 }} opponentLabel="Fritz" />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the record, both names and a hint that frames the rematch when the player leads', () => {
    render(<SeriesStrip tally={{ wins: 2, losses: 1, games: 3 }} opponentLabel="Fritz" />);
    const strip = screen.getByRole('status', { name: 'Series against Fritz: you 2, Fritz 1' });
    expect(strip.textContent).toContain('Series');
    expect(strip.textContent).toContain('You');
    expect(strip.textContent).toContain('Fritz');
    expect(screen.getByText('You lead 2–1. Rematch to extend it.')).toBeTruthy();
    expect(strip.className).toContain('rh-series--you');
  });

  it('frames a deficit around the opponent', () => {
    render(<SeriesStrip tally={{ wins: 0, losses: 1, games: 1 }} opponentLabel="@rival" />);
    expect(screen.getByText('@rival leads 1–0. Rematch to level it.')).toBeTruthy();
    expect(screen.getByRole('status').className).toContain('rh-series--opponent');
  });

  it('frames a tie as level', () => {
    render(<SeriesStrip tally={{ wins: 1, losses: 1, games: 2 }} opponentLabel="Fritz" />);
    expect(screen.getByText('All square at 1–1. The next game takes the lead.')).toBeTruthy();
    expect(screen.getByRole('status').className).toContain('rh-series--level');
  });
});
