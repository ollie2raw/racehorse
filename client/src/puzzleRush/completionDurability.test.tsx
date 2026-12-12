// @vitest-environment jsdom
/**
 * Durability of a finished Puzzle Rush run: it is persisted before the first
 * /complete, survives unmount / remount / reload, is never double-submitted,
 * and is cleared only on a confirmed or terminal server answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen, fireEvent } from '@testing-library/react';
import type { PuzzleRushStartResponse, RushPuzzleResult } from './types';

// Each test re-imports modules after resetModules; allow for a loaded box.
vi.setConfig({ testTimeout: 30_000 });

const transport = vi.hoisted(() => ({ apiPost: vi.fn(), apiGet: vi.fn() }));
vi.mock('../api/client', () => ({
  apiPost: (...a: unknown[]) => transport.apiPost(...a),
  apiGet: (...a: unknown[]) => transport.apiGet(...a),
}));
vi.mock('../lib/analytics', () => ({ track: vi.fn() }));

const RUN = {
  id: 'run-9', userId: 'u1', username: 'P', status: 'in_progress', startedAt: '2026-08-20T10:00:00.000Z',
  endedAt: null, totalScore: 0, puzzlesSolved: 0, clientReportedScore: 0, invalidatedReason: null, configVersion: 1,
};
const START = { ok: true, replayed: false, run: RUN, puzzles: [], stages: [] } as unknown as PuzzleRushStartResponse;
const res = (ordinal: number): RushPuzzleResult => ({
  ordinal, puzzleId: `p${ordinal}`, stageKey: 'warm_up', rawScore: 20, bonusSeconds: 0, solved: true, submittedLine: [],
});
const okBody = (run: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  data: { ok: true, replayed: false, run: { ...RUN, status: 'completed', totalScore: 310, ...run }, ...extra }, error: null, status: 200,
});
const fail = (status: number | undefined, error: string) => ({ data: null, error, status });
const calls = () => transport.apiPost.mock.calls.filter((c) => c[0] === '/api/puzzle-rush/complete');
const KEY = 'rh.puzzleRush.pendingComplete.v1:u1:run-9';

async function load() {
  const durability = await import('./completionDurability');
  const { useRushRun } = await import('./useRushRun');
  const { usePendingRushCompletion } = await import('./usePendingRushCompletion');
  return { durability, useRushRun, usePendingRushCompletion };
}

async function finish(userId: string | null = 'u1') {
  const { useRushRun } = await load();
  const hook = renderHook(() => useRushRun({ start: START, userId }));
  await act(async () => {
    hook.result.current.reportResult(res(1));
    hook.result.current.reportResult(res(2));
  });
  await act(async () => { await hook.result.current.finishRun(); });
  return hook;
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  transport.apiPost.mockReset();
  transport.apiPost.mockImplementation(async (path: string) =>
    path === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(500, 'unset'),
  );
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('persistence', () => {
  it('persists the exact score before the request and keeps it after a failure', async () => {
    transport.apiPost.mockImplementation(async (path: string) => {
      if (path === '/api/puzzle-rush/complete') {
        expect(JSON.parse(localStorage.getItem(KEY)!).clientReportedScore).toBe(40);
      }
      return path === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(undefined, 'Network down');
    });
    await finish();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ runId: 'run-9', userId: 'u1', clientReportedScore: 40 });
  });

  it('clears storage on confirmed success', async () => {
    transport.apiPost.mockImplementation(async (p: string) =>
      p === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : okBody());
    await finish();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it.each([400, 404, 409])('clears storage on terminal %i', async (status) => {
    transport.apiPost.mockImplementation(async (p: string) =>
      p === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(status, 'nope'));
    const hook = await finish();
    expect(hook.result.current.completeDefinitive).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it.each([401, 429, 503, 500, undefined])('keeps storage on recoverable %s', async (status) => {
    transport.apiPost.mockImplementation(async (p: string) =>
      p === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(status, 'later'));
    const hook = await finish();
    expect(hook.result.current.completeDefinitive).toBe(false);
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it('a server-invalidated 200 (run_duration_exceeded) is a final answer and clears storage', async () => {
    transport.apiPost.mockImplementation(async (p: string) =>
      p === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 }
        : okBody({ status: 'invalidated', totalScore: 0, invalidatedReason: 'run_duration_exceeded' }, { invalidated: true }));
    await finish();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('falls back to memory when storage throws: still survives unmount/remount, no crash', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    transport.apiPost.mockImplementation(async (p: string) =>
      p === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(undefined, 'down'));
    const first = await finish();
    first.unmount();
    const { durability } = await load();
    expect(durability.loadPendingCompletions('u1')).toHaveLength(1);
  });
});

describe('hub recovery after unmount and reload', () => {
  it('a reload (fresh module state, same storage) auto-resubmits the stored score and clears it', async () => {
    transport.apiPost.mockImplementation(async (p: string) =>
      p === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(undefined, 'down'));
    const first = await finish();
    first.unmount();
    vi.resetModules(); // the page reloads: module state is gone, localStorage stays
    transport.apiPost.mockImplementation(async () => okBody({ totalScore: 310 }, { replayed: true }));
    const { usePendingRushCompletion } = await load();
    const settled = vi.fn();
    const hub = renderHook(() => usePendingRushCompletion({ userId: 'u1', enabled: true, onSettled: settled }));
    await act(async () => {});
    expect(calls().at(-1)![1]).toEqual({ runId: 'run-9', clientReportedScore: 40 });
    expect(hub.result.current.pendingSave).toMatchObject({ status: 'saved', savedScore: 310 });
    expect(settled).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('failure on the hub offers manual retry (unlimited) until eventual recovery', async () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, JSON.stringify({ userId: 'u1', runId: 'run-9', clientReportedScore: 40, savedAt: Date.now() }));
    transport.apiPost.mockImplementation(async () => fail(503, 'unavailable'));
    const { usePendingRushCompletion, durability } = await load();
    const hub = renderHook(() => usePendingRushCompletion({ userId: 'u1', enabled: true }));
    await act(async () => {});
    expect(hub.result.current.pendingSave?.status).toBe('failed');
    // bounded automatic backoff, then it stops on its own
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    const afterAuto = calls().length;
    expect(afterAuto).toBe(1 + durability.AUTO_COMPLETE_RETRY_DELAYS_MS.length);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(calls()).toHaveLength(afterAuto);
    // manual retry still works, repeatedly, then recovers
    for (let i = 0; i < 3; i += 1) await act(async () => { hub.result.current.retryPendingSave(); });
    expect(calls()).toHaveLength(afterAuto + 3);
    transport.apiPost.mockImplementation(async () => okBody());
    await act(async () => { hub.result.current.retryPendingSave(); });
    expect(hub.result.current.pendingSave?.status).toBe('saved');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('server already completed (ambiguous first request landed): re-POST reconciles as saved', async () => {
    localStorage.setItem(KEY, JSON.stringify({ userId: 'u1', runId: 'run-9', clientReportedScore: 40, savedAt: Date.now() }));
    transport.apiPost.mockImplementation(async () => ({
      data: { ok: true, replayed: true, run: { ...RUN, status: 'completed', totalScore: 280 } }, error: null, status: 200,
    }));
    const { usePendingRushCompletion } = await load();
    const hub = renderHook(() => usePendingRushCompletion({ userId: 'u1', enabled: true }));
    await act(async () => {});
    expect(hub.result.current.pendingSave).toMatchObject({ status: 'saved', savedScore: 280 });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('terminal rejection on the hub clears storage and reports rejected', async () => {
    localStorage.setItem(KEY, JSON.stringify({ userId: 'u1', runId: 'run-9', clientReportedScore: 40, savedAt: Date.now() }));
    transport.apiPost.mockImplementation(async () => fail(404, 'Puzzle Rush run not found.'));
    const { usePendingRushCompletion } = await load();
    const hub = renderHook(() => usePendingRushCompletion({ userId: 'u1', enabled: true }));
    await act(async () => {});
    expect(hub.result.current.pendingSave?.status).toBe('rejected');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("never touches another user's stored run", async () => {
    localStorage.setItem(KEY, JSON.stringify({ userId: 'u1', runId: 'run-9', clientReportedScore: 40, savedAt: Date.now() }));
    const { usePendingRushCompletion } = await load();
    const hub = renderHook(() => usePendingRushCompletion({ userId: 'u2', enabled: true }));
    await act(async () => {});
    expect(hub.result.current.pendingSave).toBeNull();
    expect(calls()).toHaveLength(0);
  });
});

describe('duplicate submissions', () => {
  it('an in-run unmount with a request in flight, then hub mount, shares ONE request', async () => {
    let release!: (v: unknown) => void;
    transport.apiPost.mockImplementation((p: string) =>
      p === '/api/puzzle-rush/report'
        ? Promise.resolve({ data: { ok: true }, error: null, status: 200 })
        : new Promise((r) => { release = r; }));
    const { useRushRun, usePendingRushCompletion } = await load();
    const run = renderHook(() => useRushRun({ start: START, userId: 'u1' }));
    await act(async () => { run.result.current.reportResult(res(1)); });
    let fin!: Promise<void>;
    await act(async () => { fin = run.result.current.finishRun(); });
    run.unmount();
    const hub = renderHook(() => usePendingRushCompletion({ userId: 'u1', enabled: true }));
    await act(async () => {});
    expect(calls()).toHaveLength(1);
    await act(async () => { release(okBody()); await fin; });
    expect(hub.result.current.pendingSave?.status).toBe('saved');
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(calls()).toHaveLength(1);
  });

  it('automatic backoff retries the run in place and recovers without user action', async () => {
    vi.useFakeTimers();
    let n = 0;
    transport.apiPost.mockImplementation(async (p: string) => {
      if (p === '/api/puzzle-rush/report') return { data: { ok: true }, error: null, status: 200 };
      n += 1;
      return n < 3 ? fail(undefined, 'down') : okBody();
    });
    const hook = await finish();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(hook.result.current.completion?.run.totalScore).toBe(310);
    expect(calls()).toHaveLength(3);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('hub banner while the hub is left mid-save', () => {
  it('leaving the hub (enabled false) while saving, then the request confirming, does not strand a "saving" banner', async () => {
    localStorage.setItem(KEY, JSON.stringify({ userId: 'u1', runId: 'run-9', clientReportedScore: 40, savedAt: Date.now() }));
    let release!: (v: unknown) => void;
    transport.apiPost.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const { usePendingRushCompletion } = await load();
    const hub = renderHook(({ enabled }) => usePendingRushCompletion({ userId: 'u1', enabled }), { initialProps: { enabled: true } });
    await act(async () => {});
    expect(hub.result.current.pendingSave?.status).toBe('saving');
    // the player taps Start: the hub is no longer shown, the screen (and this hook) stays mounted
    hub.rerender({ enabled: false });
    await act(async () => { release(okBody({ totalScore: 310 }, { replayed: true })); });
    expect(localStorage.getItem(KEY)).toBeNull();
    // back on the hub: the banner must reflect the outcome, never a stale "saving"
    hub.rerender({ enabled: true });
    await act(async () => {});
    expect(hub.result.current.pendingSave?.status).not.toBe('saving');
  });
});

describe('hub banner', () => {
  it('renders Try saving again for a failed pending save, with honest pending copy', async () => {
    const { PuzzleRushHubView } = await import('./PuzzleRushHubView');
    const onRetry = vi.fn();
    render(
      <PuzzleRushHubView
        viewModel={{
          runDate: '2026-08-20', personalBest: null, streakDays: 0, playedToday: false, stages: [], baseSeconds: 120,
          startPending: false, error: null, showNav: false,
          pendingSave: { runId: 'run-9', score: 40, status: 'failed', message: 'down', savedScore: null, invalidated: false },
        }}
        actions={{ onBack: () => {}, onStart: () => {}, onRetryPendingSave: onRetry }}
      />,
    );
    expect(screen.getByText(/only counts if it reaches the server soon enough/)).toBeTruthy();
    expect(screen.queryByText(/kept on this device/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try saving again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it.each([
    ['run_duration_exceeded', /took too long to reach the server/],
    ['client_score_mismatch', /couldn't be verified/],
    [null, /reached the server, but it did not count/],
  ])('invalidated banner states the reason (%s) and rejected is distinct', async (reason, expected) => {
    const { PuzzleRushHubView } = await import('./PuzzleRushHubView');
    const base = { runDate: '2026-08-20', personalBest: null, streakDays: 0, playedToday: false, stages: [], baseSeconds: 120, startPending: false, error: null, showNav: false };
    const { unmount } = render(
      <PuzzleRushHubView
        viewModel={{ ...base, pendingSave: { runId: 'r', score: 4, status: 'saved', message: null, savedScore: null, invalidated: true, invalidatedReason: reason } }}
        actions={{ onBack: () => {}, onStart: () => {} }}
      />,
    );
    const banner = document.querySelector('[data-ui="rush-pending-save"]');
    expect(banner?.textContent).toMatch(expected);
    expect(banner?.textContent).not.toMatch(/run_duration_exceeded|client_score_mismatch/);
    unmount();
    render(
      <PuzzleRushHubView
        viewModel={{ ...base, pendingSave: { runId: 'r', score: 4, status: 'rejected', message: 'nope', savedScore: null, invalidated: false } }}
        actions={{ onBack: () => {}, onStart: () => {} }}
      />,
    );
    expect(document.querySelector('[data-ui="rush-pending-save"]')?.textContent).toMatch(/server rejected your last run/);
  });
});
