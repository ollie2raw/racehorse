// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DailyFritzTodayResponse } from './api';
import { DailyFritzHubView, type DailyFritzHubViewProps } from './DailyFritzHubView';
import { buildDailyFritzHubViewModel } from './dailyFritzHubViewModel';

vi.mock('../components', () => ({
  GlobalNav: () => null,
  BoneyardStackIcon: () => null,
}));

const TODAY: DailyFritzTodayResponse = {
  ok: true,
  run_date: '2026-07-05',
  fritz_tier: 'elite',
  deal_size: 7,
  winning_score: 60,
  attempt_status: 'none',
  next_action: 'play_hand',
  current_game_number: null,
  streak: 2,
  result: null,
  set_result: null,
  rank: null,
  leaderboard_preview: [],
};

function renderHub(signedIn: boolean, overrides: Partial<DailyFritzHubViewProps> = {}) {
  const props: DailyFritzHubViewProps = {
    hub: buildDailyFritzHubViewModel(signedIn ? TODAY : null, null, 0, false, signedIn),
    heroSrc: null,
    hubError: null,
    startActionPending: false,
    onBack: vi.fn(),
    onOpenAuth: vi.fn(),
    onSetAction: vi.fn(),
    onOpenLeaderboard: vi.fn(),
    ...overrides,
  };
  render(<DailyFritzHubView {...props} />);
  return props;
}

afterEach(cleanup);

describe('Daily Fritz hub for a signed-out visitor', () => {
  it('has one main landmark', () => {
    renderHub(false);
    expect(screen.getAllByRole('main')).toHaveLength(1);
  });

  it('the main button signs them in instead of starting a set', () => {
    const props = renderHub(false);
    const button = screen.getByRole('button', { name: /Sign in to play/ });
    fireEvent.click(button);
    expect(props.onOpenAuth).toHaveBeenCalledTimes(1);
    expect(props.onSetAction).not.toHaveBeenCalled();
  });

  it('does not repeat the same message as an alert above the button', () => {
    renderHub(false, { hubError: 'Sign in to play Daily Fritz.' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows real values in the set tiles, not placeholder dashes', () => {
    renderHub(false);
    const tiles = within(screen.getByRole('list', { name: 'Set details' }));
    expect(tiles.getByText('Best of 3')).toBeTruthy();
    expect(screen.queryAllByText('—')).toHaveLength(0);
  });
});

describe('Daily Fritz hub for a signed-in player', () => {
  it('the main button starts the set and does not open sign-in', () => {
    const props = renderHub(true);
    fireEvent.click(screen.getByRole('button', { name: /Play Today's Set/ }));
    expect(props.onSetAction).toHaveBeenCalledTimes(1);
    expect(props.onOpenAuth).not.toHaveBeenCalled();
  });

  it('still shows a hub error', () => {
    renderHub(true, { hubError: 'Could not start the set.' });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not start the set.');
  });
});

describe('Daily Fritz hub when guest play is available', () => {
  function renderGuestHub(overrides: Partial<DailyFritzHubViewProps> = {}) {
    return renderHub(false, {
      hub: buildDailyFritzHubViewModel(null, null, 0, false, false, true),
      onStartGuest: vi.fn(),
      ...overrides,
    });
  }

  it('the main button starts a guest session instead of opening sign-in', () => {
    const props = renderGuestHub();
    fireEvent.click(screen.getByRole('button', { name: /Play as guest/ }));
    expect(props.onStartGuest).toHaveBeenCalledTimes(1);
    expect(props.onOpenAuth).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Sign in to play/ })).toBeNull();
  });

  it('adds no second sign-in control to the hub (the nav already has one, and the viewport-locked hub has no room for a 44px row)', () => {
    renderGuestHub();
    expect(screen.queryByRole('button', { name: /Sign in/ })).toBeNull();
  });

  it('says why a guest session could not be started', () => {
    renderGuestHub({ guestError: 'Unable to start a guest session.' });
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to start a guest session.');
  });

  it('falls back to sign-in when the build has guest play off', () => {
    const props = renderHub(false, { onStartGuest: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: /Sign in to play/ }));
    expect(props.onOpenAuth).toHaveBeenCalledTimes(1);
    expect(props.onStartGuest).not.toHaveBeenCalled();
  });

  it('a signed-in player never sees the guest button, whatever the flag says', () => {
    renderHub(true, { hub: buildDailyFritzHubViewModel(TODAY, null, 0, false, true, true) });
    expect(screen.queryByRole('button', { name: /Play as guest/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Play Today's Set/ })).toBeTruthy();
  });
});

describe('Daily Fritz hub Fritz streak badge vs streak credit', () => {
  const finished = (verification_status: DailyFritzTodayResponse['verification_status']): DailyFritzTodayResponse => ({
    ...TODAY,
    attempt_status: 'completed',
    next_action: 'view_results',
    verification_status,
    streak: 6,
  });

  it.each([
    ['verified', true],
    ['pending_verification', true],
    ['legacy_unverified', true],
    [undefined, true],
    ['rejected', false],
  ] as const)('verification %s: badge shown = %s', (status, shown) => {
    renderHub(true, { hub: buildDailyFritzHubViewModel(finished(status), null, 0, false, true) });
    if (shown) {
      expect(screen.getByText('Fritz streak')).toBeTruthy();
      expect(screen.getByText('6 days')).toBeTruthy();
    } else {
      expect(screen.queryByText('Fritz streak')).toBeNull();
      expect(screen.queryByText('6 days')).toBeNull();
    }
  });

  it('before the set is finished the badge is shown', () => {
    renderHub(true);
    expect(screen.getByText('Fritz streak')).toBeTruthy();
  });
});

describe('Daily Fritz hub and the leaderboard', () => {
  it('a finished set has one button to it, which opens the same page as before', () => {
    const done = { ...TODAY, attempt_status: 'completed', next_action: 'view_results' } as DailyFritzTodayResponse;
    const props = renderHub(true, { hub: buildDailyFritzHubViewModel(done, null, 0, false, true) });
    expect(screen.queryByRole('button', { name: /View Leaderboard/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Today.s Leaderboard/ }));
    expect(props.onSetAction).toHaveBeenCalledTimes(1);
  });

  it('an unfinished set keeps the separate link', () => {
    renderHub(true);
    expect(screen.getByRole('button', { name: /View Leaderboard/ })).toBeTruthy();
  });
});
