// @vitest-environment jsdom
/**
 * Quick Match "Play Fritz instead (unrated)": REAL MatchmakingScreen + REAL useMatchmaking; only the socket is faked.
 * docs/quick-match-fritz-backfill-design.md: 8 s when nobody else is searching, else 20 s; all four tiers, default Standard; the practice game starts
 * only after the server CONFIRMED the leave; an offer that exists (or arrives meanwhile) wins.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { matchmakingSocketScopeRef } from './matchmakingSocketScope';
import type { MatchFoundPayload } from './types';

vi.mock('../components', () => ({ GlobalNav: () => <nav data-testid="nav" /> }));
vi.mock('../ui/useSyncNow', () => ({ useSyncNow: () => Date.now() }));
vi.mock('../utils/sound', () => ({ playMatchFoundSound: vi.fn() }));

const { default: MatchmakingScreen } = await import('./MatchmakingScreen');

type LeaveReply = 'ok' | 'noTicket' | 'offered' | 'silent' | 'rejected';
const offer: MatchFoundPayload = { roomCode: 'ROOM1', opponent: { userId: 'u2', username: 'opp', rating: 1000, isSim: false }, yourRating: 1000, countdownMs: 3000 };

function setup(opts: { queued?: number; leave?: LeaveReply[]; withHandler?: boolean } = {}) {
  const calls: string[] = [];
  const leaveReplies = [...(opts.leave ?? ['ok'])];
  const emit = vi.fn((event: string, payload: unknown, ack?: (r: unknown) => void) => {
    calls.push(event);
    if (event === 'queue:join') ack?.({ ok: true, online: 5, queued: opts.queued ?? 1 });
    if (event === 'queue:leave') {
      const reply = leaveReplies.shift() ?? 'ok';
      if (reply === 'ok') ack?.({ ok: true });
      else if (reply === 'noTicket') ack?.({ ok: false });
      else if (reply === 'offered') ack?.({ ok: false, error: 'offered' });
      else if (reply === 'rejected') ack?.({ ok: false, error: 'internal' });
      // 'silent': never answers
    }
    void payload;
  });
  const socket = { connected: true, emit, on: vi.fn(), off: vi.fn() } as unknown as Socket;
  const onStartFritzPractice = vi.fn(() => { calls.push('practice-started'); });
  const utils = render(
    <MatchmakingScreen
      socket={socket}
      identity={{ userId: 'u1', username: 'me' }}
      isConnected
      onBackHome={vi.fn()}
      onOpenPrivateMatch={vi.fn()}
      onAutoJoinRoom={vi.fn()}
      onRetryConnect={vi.fn()}
      onStartFritzPractice={opts.withHandler === false ? undefined : onStartFritzPractice}
    />,
  );
  return { ...utils, calls, emit, onStartFritzPractice };
}

const offerButton = () => screen.queryByRole('button', { name: /Play Fritz instead \(unrated\)/ });
const search = () => fireEvent.click(screen.getByRole('button', { name: /Find Match/ }));
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe('Quick Match Fritz offer', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); matchmakingSocketScopeRef.current.matchmaking = null; matchmakingSocketScopeRef.current.declineLateOffers = false; });
  afterEach(() => vi.useRealTimers());

  it('alone in the queue it appears at 8 s (not before) with the unrated label', async () => {
    setup({ queued: 1 });
    search();
    await advance(7_900);
    expect(offerButton()).toBeNull();
    await advance(200);
    expect(offerButton()).toBeTruthy();
  });

  it('with other searchers it waits for 20 s', async () => {
    setup({ queued: 4 });
    search();
    await advance(8_100);
    expect(offerButton()).toBeNull();
    await advance(12_000);
    expect(offerButton()).toBeTruthy();
  });

  it('never appears without the handler (flag off) or when not searching', async () => {
    setup({ queued: 1, withHandler: false });
    search();
    await advance(30_000);
    expect(offerButton()).toBeNull();
  });

  it('the sheet offers all four tiers, Standard selected by default', async () => {
    setup();
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    const tiers = within(screen.getByRole('group', { name: 'Fritz tier' })).getAllByRole('button');
    expect(tiers.map((r) => r.textContent)).toEqual(['RookieLearning', 'StandardBalanced', 'EliteCompetitive', 'MasterExpert']);
    expect(tiers.map((r) => r.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'false']);
    expect(screen.getByText(/does not change your rating, streak or stats/)).toBeTruthy();
  });

  it('starts the practice game with the chosen tier only AFTER the leave was confirmed', async () => {
    const t = setup({ leave: ['ok'] });
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    fireEvent.click(screen.getByRole('button', { name: /EliteCompetitive/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    expect(t.onStartFritzPractice).toHaveBeenCalledWith('elite');
    expect(t.calls.indexOf('queue:leave')).toBeGreaterThan(-1);
    expect(t.calls.indexOf('queue:leave')).toBeLessThan(t.calls.indexOf('practice-started'));
    // From now on a stray offer for this account is refused rather than left to expire.
    expect(matchmakingSocketScopeRef.current.declineLateOffers).toBe(true);
  });

  it('defaults to Standard when the player just confirms', async () => {
    const t = setup();
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    expect(t.onStartFritzPractice).toHaveBeenCalledWith('standard');
  });

  it('"no ticket" (it had already ended) counts as left', async () => {
    const t = setup({ leave: ['noTicket'] });
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    expect(t.onStartFritzPractice).toHaveBeenCalledTimes(1);
  });

  it('an offer already exists (ack "offered"): the match wins, the practice game does NOT start', async () => {
    const t = setup({ leave: ['offered'] });
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    expect(t.onStartFritzPractice).not.toHaveBeenCalled();
    expect(matchmakingSocketScopeRef.current.declineLateOffers).toBe(false);
  });

  it('an offer arriving while the leave is being confirmed wins too', async () => {
    const t = setup({ leave: ['silent', 'silent'] });
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    act(() => { matchmakingSocketScopeRef.current.matchmaking!.onQueueMatched(offer); });
    await advance(3_100);
    expect(t.onStartFritzPractice).not.toHaveBeenCalled();
  });

  it('no answer to the leave: retried once, then it does NOT start and says so (a ticket may still be live)', async () => {
    const t = setup({ leave: ['silent', 'silent'] });
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    await advance(3_100);
    await advance(3_100);
    expect(t.calls.filter((c) => c === 'queue:leave')).toHaveLength(2);
    expect(t.onStartFritzPractice).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/Couldn.t leave the queue/);
    expect(screen.getByRole('button', { name: /Cancel Search/ })).toBeTruthy();
    expect(matchmakingSocketScopeRef.current.declineLateOffers).toBe(false);
  });

  it('a silent first answer then a good second one still starts (the retry works)', async () => {
    const t = setup({ leave: ['silent', 'ok'] });
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    await advance(3_100);
    expect(t.onStartFritzPractice).toHaveBeenCalledTimes(1);
  });

  it('an error answer is not "left": it does not start', async () => {
    const t = setup({ leave: ['rejected'] });
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    expect(t.onStartFritzPractice).not.toHaveBeenCalled();
  });

  it('if the player leaves the screen while the leave is being confirmed, the practice game does NOT launch over what they opened', async () => {
    let answer: ((r: unknown) => void) | undefined;
    const t = setup({ leave: ['silent'] });
    // replace the silent reply with one we can answer after the unmount
    t.emit.mockImplementation((event: string, _p: unknown, ack?: (r: unknown) => void) => {
      if (event === 'queue:join') ack?.({ ok: true, online: 5, queued: 1 });
      if (event === 'queue:leave') answer = ack;
    });
    search();
    await advance(8_100);
    fireEvent.click(offerButton()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start practice/ })); });
    t.unmount();
    await act(async () => { answer?.({ ok: true }); });
    expect(t.onStartFritzPractice).not.toHaveBeenCalled();
  });

  it('mounting a matchmaking screen again clears the late-offer decline', () => {
    matchmakingSocketScopeRef.current.declineLateOffers = true;
    setup();
    expect(matchmakingSocketScopeRef.current.declineLateOffers).toBe(false);
  });
});
