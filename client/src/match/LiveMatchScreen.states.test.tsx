// @vitest-environment jsdom
/**
 * LiveMatchScreen (the multiplayer match UI) in the states a player actually meets.
 *
 * The real screen is mounted with the same prop shape the e2e routing harness uses (e2e/harness/boardRoutingHarness.tsx), with a real dealt
 * hand. What is asserted is what the player sees and can press:
 *   - whose turn it is, and the pre-game draw "waiting for the opponent" prompt;
 *   - the opponent-disconnected banner (server wording, never a countdown: the server sends no deadline) and that it yields to the
 *     reconnecting bar while the connection itself is being recovered;
 *   - the connection recovery bar: reconnecting, syncing, failed with a working Retry;
 *   - the idle-forfeit warning countdown for the player's own seat (and not for the opponent's);
 *   - game over: result, Rematch (request, pending, opponent gone) and Home, the leave confirmation.
 * Smaller pieces (the banners, GameOverOverlay) have their own tests; this checks that the screen wires them to the right props.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialState, generateFullSet, shuffleTiles, startNewHand } from '@racehorse/game-core';
import { AuthProvider } from '../auth/useAuth';
import type { GameState } from '../types';
import { clearIdleWarning, recordIdleWarning } from './idleWarningStore';
import { LiveMatchScreen } from './LiveMatchScreen';
import type { LiveMatchScreenProps } from './liveMatchScreenTypes';

const ME = 'me-seat';
const OPP = 'opp-seat';

// jsdom has no ResizeObserver or canvas; the screen measures its board and draws confetti.
class StubResizeObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', StubResizeObserver);
const originalGetContext = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = (() => null) as never;
afterAll(() => { HTMLCanvasElement.prototype.getContext = originalGetContext; vi.unstubAllGlobals(); });

function seededRandom(seed: number) {
  let a = seed;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function dealt(overrides: Record<string, unknown> = {}): GameState {
  const deck = shuffleTiles(generateFullSet(6), seededRandom(7));
  const base = startNewHand(createInitialState([ME, OPP], { winningScore: 60 } as never), deck, ME);
  return { ...base, ...overrides } as unknown as GameState;
}

type Overrides = {
  state?: GameState;
  isMyTurn?: boolean;
  isHandActive?: boolean;
  connection?: Partial<LiveMatchScreenProps['connection']>;
  postGame?: Partial<LiveMatchScreenProps['postGame']>;
  leave?: Partial<LiveMatchScreenProps['leave']>;
  preGameDraw?: LiveMatchScreenProps['preGameDraw'];
  players?: LiveMatchScreenProps['identity']['players'];
};

function propsFor(o: Overrides = {}): LiveMatchScreenProps {
  const state = o.state ?? dealt();
  const noop = () => undefined;
  const isMyTurn = o.isMyTurn ?? false;
  return {
    shell: { visible: true, state, flyingTiles: [], scoreToast: null },
    identity: {
      you: ME,
      opponentId: OPP,
      opponentName: 'Opponent',
      myName: 'You',
      players: o.players ?? [{ id: ME, username: 'me', userId: 'u-me' }, { id: OPP, username: 'Opponent', userId: 'u-opp' }],
    },
    hud: {
      myScore: 15, opponentScore: 20, opponentTileCount: state.players[OPP]!.hand.length, isMyTurn, isHandActive: o.isHandActive ?? true,
      hudScorePulse: {}, hudRightLabel: 'You', hudRightScore: 15, hudRightScorePulse: false, boneyardCount: state.boneyard.length, openEndsSum: 0, winTarget: 60,
    },
    board: {
      opponentPillRef: createRef(), boneyardRef: createRef(), boardRef: createRef(), handAreaRef: createRef(), trayCenterRef: createRef(), confettiCanvasRef: createRef(),
      boardForDisplay: null, boardLegalMoves: [], boardSelectedTile: null, lastPlayedTile: null, boardShowOpenEndGlow: false, onPositionClick: noop, historyScrubberEnabled: false,
    },
    hand: { myHand: state.players[ME]!.hand, handSelectedTile: null, onHandTileSelect: noop, legalMoves: [], handTileSize: 56, handCompactStacked: false, drawPulseIndex: null },
    chrome: { scoreTrackOpen: false, onScoreTrackOpenChange: noop, roomReactions: [], onSendRoomEmote: noop, isMuted: true, onToggleMute: noop, isFullscreen: false, onToggleFullscreen: noop },
    connection: { opponentDisconnected: false, opponentDisconnectMessage: null, roomRecoveryState: 'idle', roomRecoveryMessage: '', onRetryRoomRecovery: noop, ...o.connection },
    tournament: {
      tournamentMatch: null, consumedTournamentGameOverMatchIds: new Set(), tournamentMyLabel: '', tournamentOpponentLabel: '',
      onTournamentViewBracket: noop, onTournamentViewFinalResult: noop, onTournamentReturnToHub: noop,
    } as unknown as LiveMatchScreenProps['tournament'],
    postGame: {
      canUseRematch: false, rematchRequested: false, rematchWaitingText: undefined, onRematch: noop, onPostGame: noop, multiplayerRatingSummary: null,
      onOpenMultiplayerAnalyzer: noop, handReveal: null, handRevealAutoProgress: 0, ...o.postGame,
    },
    leave: { showLeaveConfirm: false, onRequestLeaveConfirm: noop, onLeaveConfirmDismiss: noop, leaveModalIsTournament: false, onConfirmLeaveMatch: noop, ...o.leave },
    ...(o.preGameDraw ? { preGameDraw: o.preGameDraw } : {}),
  } as LiveMatchScreenProps;
}

function mount(o: Overrides = {}) {
  const props = propsFor(o);
  const view = render(<AuthProvider><div className="app"><LiveMatchScreen {...props} /></div></AuthProvider>);
  return { props, view };
}

beforeEach(() => { clearIdleWarning(); });
afterEach(() => { cleanup(); clearIdleWarning(); });

describe('whose turn it is', () => {
  it("says it is the opponent's turn while they think", () => {
    mount({ isMyTurn: false });
    expect(screen.getByText('Opponent thinking')).toBeTruthy();
    expect(screen.queryByText('Your move')).toBeNull();
  });

  it('says it is your move on your turn', () => {
    mount({ isMyTurn: true });
    expect(screen.getByText('Your move')).toBeTruthy();
    expect(screen.queryByText('Opponent thinking')).toBeNull();
  });

  it('shows no turn status at all between hands (nothing is in play)', () => {
    mount({ isHandActive: false });
    expect(screen.queryByText('Your move')).toBeNull();
    expect(screen.queryByText('Opponent thinking')).toBeNull();
  });
});

describe('the pre-game draw (who goes first)', () => {
  const draw = (phase: string, currentRound: { you: unknown; opponent?: unknown }, winner: string | null = null) =>
    ({ preGameDraw: { phase, winner, currentRound } as never } as LiveMatchScreenProps['preGameDraw']);
  const noHand = () => dealt({ handNumber: 0 });

  it('asks you to tap a tile to draw', () => {
    mount({ state: noHand(), preGameDraw: draw('picking', { you: null }) });
    expect(screen.getByText('Tap a tile to draw')).toBeTruthy();
  });

  it('says it is waiting for the opponent once you have drawn', () => {
    mount({ state: noHand(), preGameDraw: draw('picking', { you: { low: 1, high: 2 } }) });
    expect(screen.getByText('Waiting for Opponent…')).toBeTruthy();
    expect(screen.queryByText('Tap a tile to draw')).toBeNull();
  });

  it('announces the result: you go first, or the opponent does, or a tie is drawn again', () => {
    cleanup();
    mount({ state: noHand(), preGameDraw: draw('showing-result', { you: {} }, 'you') });
    expect(screen.getByText('You go first')).toBeTruthy();
    cleanup();
    mount({ state: noHand(), preGameDraw: draw('showing-result', { you: {} }, 'bot') });
    expect(screen.getByText('Opponent goes first')).toBeTruthy();
    cleanup();
    mount({ state: noHand(), preGameDraw: draw('showing-tie', { you: {} }) });
    expect(screen.getByText('Tie — tap again')).toBeTruthy();
  });
});

describe('the opponent drops out', () => {
  it('shows the opponent-disconnected banner with the server wording and NO countdown', () => {
    mount({ connection: { opponentDisconnected: true, opponentDisconnectMessage: 'Opponent disconnected. Waiting for them to reconnect.' } });
    const banner = document.querySelector('.rh-opp-disconnect') as HTMLElement;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toBe('Opponent disconnected. Waiting for them to reconnect.');
    expect(banner.textContent).not.toMatch(/\d+:\d{2}/);
  });

  it('shows nothing while the flag is set but the server sent no wording (never an empty banner)', () => {
    mount({ connection: { opponentDisconnected: true, opponentDisconnectMessage: null } });
    expect(document.querySelector('.rh-opp-disconnect')).toBeNull();
  });

  it('shows no banner when the opponent is connected', () => {
    mount({ connection: { opponentDisconnected: false, opponentDisconnectMessage: 'stale text' } });
    expect(screen.queryByText('stale text')).toBeNull();
  });
});

describe('our own connection drops and recovers', () => {
  it('says "Connection lost — reconnecting…" and hides the opponent banner meanwhile (our link is the story, not theirs)', () => {
    mount({ connection: { roomRecoveryState: 'reconnecting', opponentDisconnected: true, opponentDisconnectMessage: 'Opponent disconnected.' } });
    expect(screen.getByText('Connection lost — reconnecting…')).toBeTruthy();
    expect(screen.queryByText('Opponent disconnected.')).toBeNull();
  });

  it('says "Syncing room…" while the state is being reloaded, with the server note', () => {
    mount({ connection: { roomRecoveryState: 'resyncing', roomRecoveryMessage: 'Catching up…' } });
    expect(screen.getByText('Syncing room…')).toBeTruthy();
    expect(screen.getByText('Catching up…')).toBeTruthy();
  });

  it('when recovery fails, says so and offers a Retry that calls the recovery again', () => {
    const onRetry = vi.fn();
    mount({ connection: { roomRecoveryState: 'failed', onRetryRoomRecovery: onRetry } });
    expect(screen.getByText(/Connection lost\. Refresh the page/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows no recovery bar when the connection is fine', () => {
    mount({ connection: { roomRecoveryState: 'idle' } });
    expect(screen.queryByText(/Connection lost/)).toBeNull();
    expect(screen.queryByText('Syncing room…')).toBeNull();
  });
});

describe('the idle-forfeit warning', () => {
  it('counts down the minute left for OUR seat: "Make your move or you forfeit in 1:00"', () => {
    mount({ isMyTurn: true });
    expect(screen.queryByRole('timer')).toBeNull();
    act(() => recordIdleWarning(ME, 60_000));
    const timer = screen.getByRole('timer');
    expect(timer.textContent).toMatch(/^Make your move or you forfeit in (0:5\d|1:00)$/);
  });

  it("does not warn us about the opponent's idle time", () => {
    mount({ isMyTurn: false });
    act(() => recordIdleWarning(OPP, 60_000));
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('goes away when the warning is cleared (a move was played or the game state changed)', () => {
    mount({ isMyTurn: true });
    act(() => recordIdleWarning(ME, 60_000));
    expect(screen.getByRole('timer')).toBeTruthy();
    act(() => clearIdleWarning());
    expect(screen.queryByRole('timer')).toBeNull();
  });
});

describe('game over, rematch and leaving', () => {
  const over = () => dealt({ gameOver: true, winnerId: ME, players: { [ME]: { id: ME, hand: [], score: 60 }, [OPP]: { id: OPP, hand: [], score: 35 } } });

  it('shows the game-over overlay with Rematch and Home, wired to the screen\'s handlers', () => {
    const onRematch = vi.fn();
    const onPostGame = vi.fn();
    mount({ state: over(), postGame: { canUseRematch: true, onRematch, onPostGame } });
    fireEvent.click(screen.getByRole('button', { name: 'Rematch' }));
    expect(onRematch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    expect(onPostGame).toHaveBeenCalledTimes(1);
  });

  it('shows the pending rematch request with the waiting text', () => {
    mount({ state: over(), postGame: { canUseRematch: true, rematchRequested: true, rematchWaitingText: 'Waiting for opponent...' } });
    expect(screen.getByRole('button', { name: 'Rematch Requested' })).toBeTruthy();
    expect(screen.getByText('Waiting for opponent...')).toBeTruthy();
  });

  it('replaces Rematch with "Your opponent has left the room." when only we are left in the room', () => {
    const onPostGame = vi.fn();
    mount({ state: over(), players: [{ id: ME, username: 'me', userId: 'u-me' }], postGame: { canUseRematch: true, onPostGame } });
    expect(screen.getByText('Your opponent has left the room.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rematch' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New Game' }));
    expect(onPostGame).toHaveBeenCalledTimes(1);
  });

  it('does not show the game-over overlay while the game is still being played', () => {
    mount({ isMyTurn: true, postGame: { canUseRematch: true } });
    expect(screen.queryByRole('button', { name: 'Rematch' })).toBeNull();
    expect(document.querySelector('.rh-go-waiting')).toBeNull();
    expect(screen.queryByText(/opponent has left/i)).toBeNull();
  });
});

describe('the Leave confirmation names the real consequence', () => {
  it('a live match: forfeit counts as a loss, rating moves when both have accounts, opponent is told', () => {
    mount({ leave: { showLeaveConfirm: true } });
    const text = screen.getByRole('dialog', { name: 'Leave game confirmation' }).textContent ?? '';
    expect(text).toMatch(/forfeits this match and counts as a loss/i);
    expect(text).toMatch(/both players have accounts, your rating changes/i);
    expect(text).toMatch(/opponent will be told/i);
  });

  it('a tournament match: forfeit eliminates you from the bracket', () => {
    mount({ leave: { showLeaveConfirm: true, leaveModalIsTournament: true } });
    const text = screen.getByRole('dialog', { name: 'Leave game confirmation' }).textContent ?? '';
    expect(text).toMatch(/eliminated from the bracket/i);
  });
});

describe('the score toast', () => {
  it('renders on the shared score chip with no inline animation style, and is not a second live region', () => {
    const props = propsFor();
    props.shell = { ...props.shell, scoreToast: { message: 'You scored +2 · 17 pts', tone: 'you', visible: true } };
    const { container } = render(<AuthProvider><div className="app"><LiveMatchScreen {...props} /></div></AuthProvider>);
    const chip = container.querySelector('.rh-score-chip') as HTMLElement;
    expect(chip).toBeTruthy();
    expect(chip.className).toContain('rh-score-chip--you');
    expect(chip.className).toContain('is-visible');
    expect(chip.getAttribute('style') ?? '').not.toMatch(/transition|transform|cubic-bezier/);
    expect(chip.getAttribute('aria-hidden')).toBe('true');
    expect(chip.textContent).toBe('You scored +2 · 17 pts');
  });

  it('uses the opponent chip variant for the opponent', () => {
    const props = propsFor();
    props.shell = { ...props.shell, scoreToast: { message: 'Opponent scored +3 · 23 pts', tone: 'opp', visible: false } };
    const { container } = render(<AuthProvider><div className="app"><LiveMatchScreen {...props} /></div></AuthProvider>);
    const chip = container.querySelector('.rh-score-chip') as HTMLElement;
    expect(chip.className).toContain('rh-score-chip--bot');
    expect(chip.className).not.toContain('is-visible');
  });
});
