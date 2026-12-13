// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TournamentReadyBanner from './TournamentReadyBanner';
import type { ReadyBannerMatch } from './readyBanner';

const match = { matchId: 'm1', round: 1 } as unknown as ReadyBannerMatch;

describe('TournamentReadyBanner join failure', () => {
  it('shows the plain failure line and a Retry that calls onJoin again', () => {
    const onJoin = vi.fn();
    render(
      <TournamentReadyBanner match={match} mode="join" joining={false} failedMessage="Couldn't join your match. Try again." onJoin={onJoin} onDismiss={vi.fn()} />,
    );
    expect(screen.getByRole('alert').textContent).toContain("Couldn't join your match");
    fireEvent.click(screen.getByRole('button', { name: /Retry joining your/ }));
    expect(onJoin).toHaveBeenCalledWith('m1');
    expect(screen.getByText('Retry')).toBeTruthy();
    // The accessible name must carry the visible label (Retry), not say Join.
    expect(screen.queryByRole('button', { name: 'Join your Quarterfinal' })).toBeNull();
  });
  it('shows no failure line while joining', () => {
    render(
      <TournamentReadyBanner match={match} mode="join" joining failedMessage="x" onJoin={vi.fn()} onDismiss={vi.fn()} />,
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
