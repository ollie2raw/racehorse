// @vitest-environment jsdom
/**
 * Independent adversarial coverage for the Rush /complete retry. Drives the real
 * api.ts -> postJson -> PuzzleRushRequestError chain by mocking only the shared
 * transport (apiPost), so HTTP statuses are exercised end to end through the hook
 * and the results view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useRushRun } from './useRushRun';
import { resetCompletionDurabilityForTests } from './completionDurability';
import { RushResultsView } from './RushResultsView';
import type { PuzzleRushStage, PuzzleRushStartResponse, RushPuzzleResult } from './types';

const transport = vi.hoisted(() => ({ apiPost: vi.fn(), apiGet: vi.fn() }));
vi.mock('../api/client', () => ({
  apiPost: (...args: unknown[]) => transport.apiPost(...args),
  apiGet: (...args: unknown[]) => transport.apiGet(...args),
}));
vi.mock('../lib/analytics', () => ({ track: vi.fn() }));

const STAGES: PuzzleRushStage[] = [
  { key: 'warm_up', label: 'Warm-Up', fromOrdinal: 1, toOrdinal: 3, maxPointsPerPuzzle: 100, puzzleCount: 3 },
];
const RUN = {
  id: 'run-1', userId: 'u', username: 'P', status: 'in_progress', startedAt: '2026-08-20T10:00:00.000Z',
  endedAt: null, totalScore: 0, puzzlesSolved: 0, clientReportedScore: 0, invalidatedReason: null, configVersion: 1,
};
const START = { ok: true, replayed: false, run: RUN, puzzles: [], stages: STAGES } as unknown as PuzzleRushStartResponse;

function res(ordinal: number, rawScore = 20): RushPuzzleResult {
  return { ordinal, puzzleId: `p${ordinal}`, stageKey: 'warm_up', rawScore, bonusSeconds: 0, solved: true, submittedLine: [] };
}
const ok = (run: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  data: { ok: true, replayed: false, run: { ...RUN, ...run }, ...extra }, error: null, status: 200,
});
const fail = (status: number, error: string) => ({ data: null, error, status });
const completeCalls = () => transport.apiPost.mock.calls.filter((c) => c[0] === '/api/puzzle-rush/complete');

/** Hook + results view wired the way PuzzleRushActiveRun wires them. */
function Harness({ onCtl }: { onCtl: (c: ReturnType<typeof useRushRun>) => void }) {
  const run = useRushRun({ start: START });
  onCtl(run);
  if (run.phase === 'playing') return <div data-testid="playing" />;
  if (run.phase === 'completing') return <div data-ui="rush-completing">Scoring your run…</div>;
  return (
    <RushResultsView
      completion={run.completion}
      completeError={run.completeError}
      retrying={run.retrying}
      completeDefinitive={run.completeDefinitive}
      retriesExhausted={run.retriesExhausted}
      onRetryComplete={() => void run.retryComplete()}
      clientTally={run.clientTally}
      results={run.results}
      stages={run.stages}
      reportFailures={run.reportFailures}
      onPlayAgain={() => {}}
      onBack={() => {}}
    />
  );
}

function mountHarness() {
  const ctl: { current: ReturnType<typeof useRushRun> | null } = { current: null };
  const view = render(<Harness onCtl={(c) => { ctl.current = c; }} />);
  return { ctl, view };
}
async function play(ctl: { current: ReturnType<typeof useRushRun> | null }, scores = [20, 20]) {
  await act(async () => {
    scores.forEach((s, i) => ctl.current!.reportResult(res(i + 1, s)));
  });
}
const retryButton = () => screen.queryByRole('button', { name: /try saving again|saving…/i }) as HTMLButtonElement | null;
const errorBox = () => document.querySelector('[data-ui="rush-complete-error"]');

beforeEach(() => {
  resetCompletionDurabilityForTests();
  localStorage.clear();
  transport.apiPost.mockReset();
  transport.apiPost.mockImplementation(async (path: string) =>
    path === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(500, 'unset'),
  );
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('unmount / remount', () => {
  it('unmount mid-completion: the late response does not throw or warn', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let release!: (v: unknown) => void;
    transport.apiPost.mockImplementation((path: string) =>
      path === '/api/puzzle-rush/report'
        ? Promise.resolve({ data: { ok: true }, error: null, status: 200 })
        : new Promise((r) => { release = r; }),
    );
    const { ctl, view } = mountHarness();
    await play(ctl);
    let fin!: Promise<void>;
    await act(async () => { fin = ctl.current!.finishRun(); });
    view.unmount();
    await act(async () => { release(ok({ status: 'completed', totalScore: 300 })); await fin; });
    expect(errSpy).not.toHaveBeenCalled();
    expect(completeCalls()).toHaveLength(1);
  });

  it('remount after an unmounted failed/in-flight completion starts from a clean slate and never auto-resubmits (documented: the run is lost client-side)', async () => {
    transport.apiPost.mockImplementation(async (path: string) =>
      path === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(500, 'Boom'),
    );
    const first = mountHarness();
    await play(first.ctl);
    await act(async () => { await first.ctl.current!.finishRun(); });
    expect(errorBox()).not.toBeNull();
    first.view.unmount();

    const second = mountHarness();
    expect(second.ctl.current!.phase).toBe('playing');
    expect(second.ctl.current!.results).toHaveLength(0);
    expect(second.ctl.current!.clientTally).toBe(0);
    // A retry on the fresh instance has nothing to resend.
    await act(async () => { await second.ctl.current!.retryComplete(); });
    expect(completeCalls()).toHaveLength(1);
  });
});

describe('late-landing first request / rapid retries', () => {
  it('retry while the first request is still pending is a no-op (no second /complete)', async () => {
    let release!: (v: unknown) => void;
    transport.apiPost.mockImplementation((path: string) =>
      path === '/api/puzzle-rush/report'
        ? Promise.resolve({ data: { ok: true }, error: null, status: 200 })
        : new Promise((r) => { release = r; }),
    );
    const { ctl } = mountHarness();
    await play(ctl);
    let fin!: Promise<void>;
    await act(async () => { fin = ctl.current!.finishRun(); });
    expect(ctl.current!.phase).toBe('completing');
    await act(async () => { await ctl.current!.retryComplete(); await ctl.current!.retryComplete(); });
    expect(completeCalls()).toHaveLength(1);
    expect(ctl.current!.retrying).toBe(false);
    await act(async () => { release(ok({ status: 'completed', totalScore: 300 })); await fin; });
    expect(ctl.current!.completion?.run.totalScore).toBe(300);
    expect(completeCalls()).toHaveLength(1);
  });

  it('first request times out client-side, retry in flight, then the retry lands: single success, state consistent', async () => {
    const releases: Array<(v: unknown) => void> = [];
    transport.apiPost.mockImplementation((path: string) =>
      path === '/api/puzzle-rush/report'
        ? Promise.resolve({ data: { ok: true }, error: null, status: 200 })
        : new Promise((r) => { releases.push(r); }),
    );
    const { ctl } = mountHarness();
    await play(ctl);
    let fin!: Promise<void>;
    await act(async () => { fin = ctl.current!.finishRun(); });
    await act(async () => { releases[0](fail(0, 'Request timed out')); await fin; });
    expect(errorBox()?.textContent).toContain('Request timed out');
    let r!: Promise<void>;
    await act(async () => { r = ctl.current!.retryComplete(); });
    expect(retryButton()?.disabled).toBe(true);
    await act(async () => { releases[1](ok({ status: 'completed', totalScore: 275 }, { replayed: true })); await r; });
    expect(errorBox()).toBeNull();
    expect(completeCalls()).toHaveLength(2);
  });

  it('two rapid clicks on Retry send exactly one extra request', async () => {
    let release!: (v: unknown) => void;
    let n = 0;
    transport.apiPost.mockImplementation((path: string) => {
      if (path === '/api/puzzle-rush/report') return Promise.resolve({ data: { ok: true }, error: null, status: 200 });
      n += 1;
      return n === 1 ? Promise.resolve(fail(0, 'Network down')) : new Promise((r) => { release = r; });
    });
    const { ctl } = mountHarness();
    await play(ctl);
    await act(async () => { await ctl.current!.finishRun(); });
    const btn = retryButton()!;
    await act(async () => { fireEvent.click(btn); fireEvent.click(btn); });
    expect(completeCalls()).toHaveLength(2);
    await act(async () => { release(ok({ status: 'completed', totalScore: 10 })); });
    expect(errorBox()).toBeNull();
    expect(completeCalls()).toHaveLength(2);
  });
});

describe('definitive and transient failures (UI text + whether Retry loops)', () => {
  async function finishWith(response: unknown) {
    transport.apiPost.mockImplementation(async (path: string) =>
      path === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : response,
    );
    const h = mountHarness();
    await play(h.ctl);
    await act(async () => { await h.ctl.current!.finishRun(); });
    return h;
  }

  it.each([
    [404, 'Puzzle Rush run not found.'],
    [409, 'This older run cannot be verified. Start a new run.'],
    [400, 'runId is required.'],
  ])('%i is definitive: no Retry button, no loop, message shown', async (status, msg) => {
    await finishWith(fail(status, msg));
    expect(retryButton()).toBeNull();
    expect(errorBox()?.textContent).toContain('The server rejected this run');
    expect(errorBox()?.textContent).toContain(msg);
    expect(completeCalls()).toHaveLength(1);
  });

  it('500 is transient: Retry stays offered with no cap', async () => {
    const { ctl } = await finishWith(fail(500, 'Failed to complete Puzzle Rush run.'));
    for (let i = 0; i < 5; i += 1) {
      expect(retryButton()).not.toBeNull();
      await act(async () => { fireEvent.click(retryButton()!); });
    }
    expect(completeCalls()).toHaveLength(6);
    expect(retryButton()).not.toBeNull();
    await act(async () => { await ctl.current!.retryComplete(); });
    expect(completeCalls()).toHaveLength(7);
  });

  it('a 500 followed by a 404 flips to the definitive message and stops offering Retry', async () => {
    await finishWith(fail(500, 'Failed to complete Puzzle Rush run.'));
    transport.apiPost.mockImplementation(async () => fail(404, 'Puzzle Rush run not found.'));
    await act(async () => { fireEvent.click(retryButton()!); });
    expect(retryButton()).toBeNull();
    expect(errorBox()?.textContent).toContain('The server rejected this run');
  });

  it('401 and 429 stay retryable', async () => {
    await finishWith(fail(401, 'Authentication required.'));
    expect(retryButton()).not.toBeNull();
    cleanup();
    await finishWith(fail(429, 'Too many requests'));
    expect(retryButton()).not.toBeNull();
  });

  it('server-invalidated (real shape): shown as flagged, no error box, no Retry', async () => {
    await finishWith(ok({ status: 'invalidated', totalScore: 0, invalidatedReason: 'score_mismatch' }, { invalidated: true, invalidatedReason: 'score_mismatch' }));
    expect(document.querySelector('[data-ui="rush-invalidated"]')?.textContent).toContain("doesn't count");
    expect(errorBox()).toBeNull();
    expect(retryButton()).toBeNull();
  });

  it('replayed already-invalidated run (run.status only) is also flagged', async () => {
    await finishWith({ data: { ok: true, replayed: true, run: { ...RUN, status: 'invalidated', totalScore: 0 } }, error: null, status: 200 });
    expect(document.querySelector('[data-ui="rush-invalidated"]')).not.toBeNull();
  });

  // KNOWN GAP (pre-existing, not introduced by the retry change; the real server always sends `run`):
  // RushResultsView dereferences completion.run.totalScore unguarded, so a 2xx body without `run` throws in render.
  it.fails('MALFORMED {ok:true,status:"invalidated"} with no run object does not crash the results view', async () => {
    await finishWith({ data: { ok: true, status: 'invalidated' }, error: null, status: 200 });
    expect(document.querySelector('[data-ui="rush-results"]')).not.toBeNull();
  });
});

describe('after success / score freezing', () => {
  it('retry after success is a no-op', async () => {
    transport.apiPost.mockImplementation(async (path: string) =>
      path === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : ok({ status: 'completed', totalScore: 40 }),
    );
    const { ctl } = mountHarness();
    await play(ctl);
    await act(async () => { await ctl.current!.finishRun(); });
    await act(async () => { await ctl.current!.retryComplete(); await ctl.current!.finishRun(); });
    expect(completeCalls()).toHaveLength(1);
    expect(retryButton()).toBeNull();
  });

  it('clientReportedScore is frozen at the first attempt even if tally changes later', async () => {
    let n = 0;
    transport.apiPost.mockImplementation(async (path: string) => {
      if (path === '/api/puzzle-rush/report') return { data: { ok: true }, error: null, status: 200 };
      n += 1;
      return n < 3 ? fail(500, 'x') : ok({ status: 'completed', totalScore: 1 });
    });
    const { ctl } = mountHarness();
    await play(ctl, [20, 20]);
    await act(async () => { await ctl.current!.finishRun(); });
    await act(async () => { ctl.current!.reportResult(res(3, 99)); });
    expect(ctl.current!.clientTally).toBe(139);
    await act(async () => { await ctl.current!.retryComplete(); });
    await act(async () => { await ctl.current!.retryComplete(); });
    const scores = completeCalls().map((c) => (c[1] as { clientReportedScore: number }).clientReportedScore);
    expect(scores).toEqual([40, 40, 40]);
  });

  it('renderHook: finishRun is idempotent and a second call does not resend', async () => {
    transport.apiPost.mockImplementation(async (path: string) =>
      path === '/api/puzzle-rush/report' ? { data: { ok: true }, error: null, status: 200 } : fail(500, 'x'),
    );
    const hook = renderHook(() => useRushRun({ start: START }));
    await act(async () => { await hook.result.current.finishRun(); });
    await act(async () => { await hook.result.current.finishRun(); });
    expect(completeCalls()).toHaveLength(1);
  });
});
