// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesAuthProps, AppRoutesBotMatchProps, AppRoutesLearnProps, AppRoutesNavigationProps, AppRoutesShellProps, AppRoutesTournamentProps } from '../appRouteTypes';
import { getFirstRegularGameState } from '../home/firstRegularGamePolicy';

const guest = vi.hoisted(() => ({ ensure: vi.fn(async () => {}) }));
const captured = vi.hoisted(() => ({ matchProps: [] as Array<{ onStartFirstRegularGame?: (() => void) | null }>, mounts: 0 }));
vi.mock('../auth/guestStart', () => ({ ensureGuestBeforePlay: (...a: unknown[]) => (guest.ensure as (...x: unknown[]) => Promise<void>)(...a) }));
vi.mock('../bot/BotMatchScreen', async () => {
  const React = await import('react');
  return {
    default: function MockBotMatch(props: { onStartFirstRegularGame?: (() => void) | null }) {
      captured.matchProps.push(props);
      React.useEffect(() => { captured.mounts += 1; }, []);
      return <button type="button" onClick={() => props.onStartFirstRegularGame?.()}>start regular</button>;
    },
  };
});
vi.mock('../screens/HomeScreen', () => ({
  default: ({ onStartRegularGame }: { onStartRegularGame?: () => void }) => (
    <button type="button" onClick={onStartRegularGame}>home regular</button>
  ),
}));

const { BotMatchRoute, HomeRoute } = await import('./soloPlayRoutes');

function calls() {
  return {
    setAppMode: vi.fn(), setIsGuidedMode: vi.fn(), setIsGuidedV2Mode: vi.fn(),
    setIsAuthoringMode: vi.fn(), setIsAuthoringV2Mode: vi.fn(), setBotFritzTier: vi.fn(), setBotDealSize: vi.fn(),
  };
}
function parts(c: ReturnType<typeof calls>, bot: Partial<AppRoutesBotMatchProps> = {}) {
  return {
    shell: { withAuthModals: (n: React.ReactNode) => n, appRootClassName: 'app' } as unknown as AppRoutesShellProps,
    navigation: { setAppMode: c.setAppMode } as unknown as AppRoutesNavigationProps,
    auth: { authUser: null, authLoading: false, ensureGuestSession: vi.fn(), isAdmin: false, setAuthModalOpen: vi.fn() } as unknown as AppRoutesAuthProps,
    learn: c as unknown as AppRoutesLearnProps,
    botMatch: { botDealSize: 7, botFritzTier: 'standard', ...c, ...bot } as unknown as AppRoutesBotMatchProps,
  };
}

beforeEach(() => { captured.matchProps = []; captured.mounts = 0; guest.ensure.mockClear(); });
afterEach(() => { cleanup(); window.localStorage.clear(); });

describe('first regular game start', () => {
  it('guided match: starts a fresh regular game (flags off, stored tier, deal 7, guest ensured, remounted)', async () => {
    window.localStorage.setItem('racehorse_bot_fritz_tier', 'elite');
    const c = calls();
    render(<BotMatchRoute {...parts(c, { isGuidedV2Mode: true } as never)} />);
    await screen.findByRole('button', { name: 'start regular' });
    expect(captured.mounts).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'start regular' }));
    await vi.waitFor(() => expect(c.setAppMode).toHaveBeenCalledWith('bot'));
    expect(guest.ensure).toHaveBeenCalled();
    expect(c.setIsGuidedMode).toHaveBeenCalledWith(false);
    expect(c.setIsGuidedV2Mode).toHaveBeenCalledWith(false);
    expect(c.setBotFritzTier).toHaveBeenCalledWith('elite');
    expect(c.setBotDealSize).toHaveBeenCalledWith(7);
    // Starting a real game arms nothing.
    expect(getFirstRegularGameState()).toBe('none');
    await vi.waitFor(() => expect(captured.mounts).toBe(2));
  });

  it('defaults to standard when no tier was ever chosen', async () => {
    const c = calls();
    render(<BotMatchRoute {...parts(c, { isGuidedMode: true } as never)} />);
    fireEvent.click(await screen.findByRole('button', { name: 'start regular' }));
    await vi.waitFor(() => expect(c.setBotFritzTier).toHaveBeenCalledWith('standard'));
  });

  it('is not offered to a non-guided match', async () => {
    render(<BotMatchRoute {...parts(calls())} />);
    await screen.findByRole('button', { name: 'start regular' });
    expect(captured.matchProps.at(-1)?.onStartFirstRegularGame).toBeNull();
  });

  it('Home hand-off starts the same regular game', async () => {
    const c = calls();
    const p = parts(c);
    render(<HomeRoute shell={p.shell} navigation={p.navigation} auth={p.auth} learn={p.learn} botMatch={p.botMatch} tournament={{ tournament: {} } as unknown as AppRoutesTournamentProps} />);
    fireEvent.click(await screen.findByRole('button', { name: 'home regular' }));
    await vi.waitFor(() => expect(c.setAppMode).toHaveBeenCalledWith('bot'));
    expect(c.setIsGuidedMode).toHaveBeenCalledWith(false);
    expect(c.setIsGuidedV2Mode).toHaveBeenCalledWith(false);
    expect(c.setBotDealSize).toHaveBeenCalledWith(7);
  });
});
