// @vitest-environment jsdom
/**
 * The unrated Fritz practice game from Quick Match, at the route: the bot screen is handed NO user and nothing user-derived (so it behaves exactly as for a
 * guest: no match registered with the server, no rating read or written), the label is shown, the guest "save this game" prompt is not, and leaving goes
 * back to Quick Match. A normal game is untouched.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesAuthProps, AppRoutesBotMatchProps, AppRoutesLearnProps, AppRoutesNavigationProps, AppRoutesShellProps } from '../appRouteTypes';

const journey = vi.hoisted(() => ({ challenge: null as unknown }));
type ScreenProps = Record<string, unknown> & { onBack: () => void; onSaveGuestGame?: unknown };
const captured = vi.hoisted(() => ({ props: null as unknown as ScreenProps }));
vi.mock('../journey/journeyRuntime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../journey/journeyRuntime')>()),
  getJourneyActiveChallenge: () => journey.challenge,
}));
vi.mock('../bot/BotMatchScreen', () => ({
  default: (props: ScreenProps) => { captured.props = props; return <div data-testid="bot-match" />; },
}));

const { BotMatchRoute } = await import('./soloPlayRoutes');

afterEach(cleanup);
beforeEach(() => { journey.challenge = null; captured.props = null as unknown as ScreenProps; });

const SIGNED_IN = { id: 'user-1', is_anonymous: false };
const PROFILE = { username: 'racer', glicko_rating: 1500, glicko_rd: 80, glicko_vol: 0.06, ranked_games_played: 42 };

async function mount(botMatch: Partial<AppRoutesBotMatchProps>) {
  const setAppMode = vi.fn();
  const shell = { withAuthModals: (node: React.ReactNode) => node, appRootClassName: 'app' } as unknown as AppRoutesShellProps;
  const navigation = { setAppMode } as unknown as AppRoutesNavigationProps;
  const auth = {
    authUser: SIGNED_IN, authProfile: PROFILE, authLoading: false, setAuthModalOpen: vi.fn(), isAdmin: false,
    refreshAuthProfile: vi.fn(), applyProfilePatch: vi.fn(),
  } as unknown as AppRoutesAuthProps;
  const learn = { setIsGuidedMode: vi.fn(), setIsAuthoringMode: vi.fn(), setIsAuthoringV2Mode: vi.fn(), setIsGuidedV2Mode: vi.fn() } as unknown as AppRoutesLearnProps;
  const bot = { botDealSize: 7, botFritzTier: 'standard', botUnratedPractice: false, ...botMatch } as unknown as AppRoutesBotMatchProps;
  render(<BotMatchRoute shell={shell} navigation={navigation} auth={auth} learn={learn} botMatch={bot} />);
  await screen.findByTestId('bot-match', undefined, { timeout: 4000 });
  return { setAppMode };
}

describe('Play vs Fritz route: unrated practice from Quick Match', () => {
  it('a normal game by a signed-in player is handed the user and the rating context (control)', async () => {
    await mount({});
    expect(captured.props.userId).toBe('user-1');
    expect(captured.props.currentGlickoRating).toBe(1500);
    expect(captured.props.onProfilePatch).toBeTypeOf('function');
    expect(screen.queryByTestId('bot-match')).toBeTruthy();
    expect(document.querySelector('[data-ui="unrated-practice-chip"]')).toBeNull();
  });

  it('the practice game is handed NO user and nothing user-derived, at the chosen tier and the 7-tile format', async () => {
    await mount({ botUnratedPractice: true, botFritzTier: 'master' });
    expect(captured.props.userId).toBeNull();
    expect(captured.props.username).toBeNull();
    expect(captured.props.currentGlickoRating).toBeNull();
    expect(captured.props.currentGlickoRd).toBeNull();
    expect(captured.props.currentGlickoVol).toBeNull();
    expect(captured.props.rankedGamesPlayed).toBeNull();
    expect(captured.props.onProfilePatch).toBeUndefined();
    expect(captured.props.onProfileRefresh).toBeUndefined();
    expect(captured.props.onSaveGuestGame).toBeNull();
    expect(captured.props.fritzTier).toBe('master');
    expect(captured.props.dealSize).toBe(7);
  });

  it('the practice game says so, in text, for its whole length', async () => {
    await mount({ botUnratedPractice: true });
    expect(document.querySelector('[data-ui="unrated-practice-chip"]')?.textContent).toMatch(/Unrated practice/);
  });

  it('leaving the practice game goes back to Quick Match, not Home', async () => {
    const { setAppMode } = await mount({ botUnratedPractice: true });
    captured.props.onBack();
    expect(setAppMode).toHaveBeenCalledWith('multiplayer');
  });

  it('a Journey trial, guided or authoring match is never treated as practice, even if the flag were stale', async () => {
    journey.challenge = { attemptId: 'a1', dealSize: 7, fritzTier: 'elite', winningScore: 60, nodeId: 'n', nodeTitle: 't' };
    await mount({ botUnratedPractice: true });
    expect(captured.props.userId).toBe('user-1');
    cleanup();
    journey.challenge = null;
    await mount({ botUnratedPractice: true, isGuidedMode: true });
    expect(captured.props.userId).toBe('user-1');
    expect(document.querySelector('[data-ui="unrated-practice-chip"]')).toBeNull();
  });
});
