// @vitest-environment jsdom
/** The Daily Fritz screen's funnel wiring (the guestFunnel memo). The flag is a build-time constant, so each case stubs the env and re-imports. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DailyFritzScreenProps } from './dailyFritzScreenTypes';

const track = vi.hoisted(() => vi.fn());
const guestPlay = vi.hoisted(() => ({ on: false }));
vi.mock('../lib/analytics', () => ({ track }));
vi.mock('../config/guestPlayFeature', () => ({ isGuestPlayEnabled: () => guestPlay.on }));
vi.mock('../ui/useDeferredAsset', () => ({ useDeferredAsset: () => null }));
vi.mock('../screens/RacehorseHomeArt.css', () => ({}));
vi.mock('./dailyFritz.css', () => ({}));
vi.mock('../presentation/gameplayPresentation', () => ({ useGameplayPresentation: () => undefined }));
vi.mock('./DailyFritzLoadingScreen', () => ({ DailyFritzLoadingScreen: () => null }));
vi.mock('./DailyFritzEmbeddedMatchView', () => ({ DailyFritzEmbeddedMatchView: () => null }));
vi.mock('./buildDailyFritzSetOverlayViewModel', () => ({ buildDailyFritzSetOverlayViewModel: () => null }));
vi.mock('./useDailyFritzInit', () => ({
  useDailyFritzInit: () => ({ today: null, initPhase: 'ready', loadError: null, initRetryPending: false, hubError: null, setHubError: vi.fn(), refreshToday: vi.fn(), runInit: vi.fn(), showInitScreen: false }),
}));
vi.mock('./useDailyFritzRunController', () => ({
  useDailyFritzRunController: () => ({ activeRun: null, embeddedMatchKey: null, setOverlay: null, startActionPending: false, dailyFritzPackageForMatch: null, beginRun: vi.fn(), continueSet: vi.fn(), closeEmbeddedRun: vi.fn(), finishEmbeddedRun: vi.fn(), handleDailyFritzGameComplete: vi.fn(), clearSetOverlay: vi.fn(), retryFinalSubmission: vi.fn(), hasEmbeddedMatch: false }),
}));
vi.mock('./DailyFritzHubView', () => ({
  DailyFritzHubView: (props: { guestFunnel?: { onTryPractice: () => void; buttonLabel: string } | null }) => (
    <div>{props.guestFunnel ? <button type="button" onClick={props.guestFunnel.onTryPractice}>{props.guestFunnel.buttonLabel}</button> : <span>no-funnel</span>}</div>
  ),
}));

function props(over: Partial<DailyFritzScreenProps> = {}): DailyFritzScreenProps {
  return { user: null, profile: null, ghostProfile: null, onGhostProfileChange: vi.fn(), onOpenAuth: vi.fn(), onBack: vi.fn(), onNavigate: vi.fn(), socket: null, ...over };
}

async function load(flag: 'true' | 'false') {
  vi.stubEnv('VITE_GUEST_PLAY_FUNNEL', flag);
  vi.resetModules();
  return (await import('./DailyFritzScreen')).default;
}

beforeEach(() => { localStorage.clear(); track.mockReset(); guestPlay.on = false; });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('DailyFritzScreen guest funnel wiring', () => {
  it('flag on, signed out: trying practice tracks, remembers the trial and opens Play vs Fritz setup', async () => {
    const Screen = await load('true');
    const p = props();
    render(<Screen {...p} />);
    screen.getByRole('button', { name: 'Try a practice game first' }).click();
    expect(track).toHaveBeenCalledWith('guest_funnel_try_tapped', { surface: 'daily_fritz' });
    expect(p.onNavigate).toHaveBeenCalledWith('botSetup');
    expect(localStorage.getItem('rh.guestFunnel.trial.v1')).not.toBeNull();
  });

  it('flag off: no funnel, nothing tracked or stored', async () => {
    const Screen = await load('false');
    render(<Screen {...props()} />);
    expect(screen.getByText('no-funnel')).toBeTruthy();
    expect(localStorage.length).toBe(0);
  });

  it('flag on but signed in, or real guest play on, or no navigation: no funnel', async () => {
    const Screen = await load('true');
    const { rerender } = render(<Screen {...props({ user: { id: 'u' } as never })} />);
    expect(screen.getByText('no-funnel')).toBeTruthy();
    rerender(<Screen {...props({ onNavigate: undefined })} />);
    expect(screen.getByText('no-funnel')).toBeTruthy();
    guestPlay.on = true;
    rerender(<Screen {...props({ ensureGuestSession: vi.fn() })} />);
    expect(screen.getByText('no-funnel')).toBeTruthy();
  });
});
