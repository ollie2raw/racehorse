// @vitest-environment jsdom
/**
 * Puzzle Rush completion-submit retry. The server's /complete is idempotent
 * (claim + stamped completion_claimed_at; a repeat returns the stored run), so
 * the client may safely resend the same request after any failure, including
 * an ambiguous one where the first request may have landed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { RushResultsView } from './RushResultsView';
import { useRushRun } from './useRushRun';
import { resetCompletionDurabilityForTests } from './completionDurability';
import type {
  PuzzleRushCompleteResponse,
  PuzzleRushStage,
  PuzzleRushStartResponse,
  RushPuzzleResult,
} from './types';

class MockRequestError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

const mocks = vi.hoisted(() => ({
  reportPuzzleRushPuzzle: vi.fn(),
  completePuzzleRush: vi.fn(),
}));

vi.mock('./api', () => ({
  isDefinitiveRushFailure: (error: unknown) =>
    [400, 404, 409].includes((error as { status?: number } | null)?.status ?? 0),
  reportPuzzleRushPuzzle: (...args: unknown[]) => mocks.reportPuzzleRushPuzzle(...args),
  completePuzzleRush: (...args: unknown[]) => mocks.completePuzzleRush(...args),
}));

const STAGES: PuzzleRushStage[] = [
  { key: 'warm_up', label: 'Warm-Up', fromOrdinal: 1, toOrdinal: 3, maxPointsPerPuzzle: 100, puzzleCount: 3 },
];

const RUN = {
  id: 'run-1',
  userId: 'user-1',
  username: 'Player',
  status: 'in_progress' as const,
  startedAt: '2026-08-20T10:00:00.000Z',
  endedAt: null,
  totalScore: 0,
  puzzlesSolved: 0,
  clientReportedScore: 0,
  invalidatedReason: null,
  configVersion: 1,
};

function makeStart(): PuzzleRushStartResponse {
  return { ok: true, replayed: false, run: RUN, puzzles: [], stages: STAGES } as unknown as PuzzleRushStartResponse;
}

function res(ordinal: number): RushPuzzleResult {
  return {
    ordinal,
    puzzleId: `pool-${ordinal}`,
    stageKey: 'warm_up',
    rawScore: 20,
    bonusSeconds: 0,
    solved: true,
    submittedLine: [],
  };
}

function completed(totalScore: number, replayed = false): PuzzleRushCompleteResponse {
  return {
    ok: true,
    replayed,
    run: { ...RUN, status: 'completed', totalScore, puzzlesSolved: 3 },
  } as PuzzleRushCompleteResponse;
}

async function playAndFinish() {
  const start = makeStart();
  const hook = renderHook(() => useRushRun({ start }));
  await act(async () => {
    hook.result.current.reportResult(res(1));
    hook.result.current.reportResult(res(2));
  });
  await act(async () => {
    await hook.result.current.finishRun();
  });
  return hook.result;
}

beforeEach(() => {
  resetCompletionDurabilityForTests();
  localStorage.clear();
  mocks.reportPuzzleRushPuzzle.mockReset().mockResolvedValue({ ok: true, recorded: {} });
  mocks.completePuzzleRush.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('completion retry (hook)', () => {
  it('keeps the finished run and shows an error after an initial failure', async () => {
    mocks.completePuzzleRush.mockRejectedValueOnce(new Error('Network down'));
    const hook = await playAndFinish();
    expect(hook.current.phase).toBe('complete');
    expect(hook.current.completeError).toBe('Network down');
    expect(hook.current.completion).toBeNull();
    expect(hook.current.results).toHaveLength(2);
    expect(hook.current.clientTally).toBe(40);
  });

  it('retry succeeds, clears the error and resends the same payload', async () => {
    mocks.completePuzzleRush
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce(completed(310));
    const hook = await playAndFinish();
    await act(async () => {
      await hook.current.retryComplete();
    });
    expect(hook.current.completion?.run.totalScore).toBe(310);
    expect(hook.current.completeError).toBeNull();
    expect(hook.current.retrying).toBe(false);
    expect(mocks.completePuzzleRush).toHaveBeenCalledTimes(2);
    expect(mocks.completePuzzleRush.mock.calls[1][0]).toEqual(mocks.completePuzzleRush.mock.calls[0][0]);
    expect(mocks.completePuzzleRush.mock.calls[1][0]).toEqual({ runId: 'run-1', clientReportedScore: 40 });
  });

  it('ignores a second retry while one is in flight', async () => {
    mocks.completePuzzleRush.mockRejectedValueOnce(new Error('Network down'));
    const hook = await playAndFinish();
    let release!: (value: PuzzleRushCompleteResponse) => void;
    mocks.completePuzzleRush.mockReturnValueOnce(
      new Promise<PuzzleRushCompleteResponse>((resolve) => {
        release = resolve;
      }),
    );
    let first!: Promise<void>;
    await act(async () => {
      first = hook.current.retryComplete();
      void hook.current.retryComplete();
      void hook.current.retryComplete();
    });
    expect(hook.current.retrying).toBe(true);
    expect(mocks.completePuzzleRush).toHaveBeenCalledTimes(2); // 1 initial + 1 retry
    await act(async () => {
      release(completed(310));
      await first;
    });
    expect(hook.current.retrying).toBe(false);
    expect(hook.current.completion?.run.totalScore).toBe(310);
  });

  it('treats an already-completed server response as success and shows the stored result', async () => {
    mocks.completePuzzleRush
      .mockRejectedValueOnce(new Error('Request timed out'))
      .mockResolvedValueOnce(completed(275, true));
    const hook = await playAndFinish();
    await act(async () => {
      await hook.current.retryComplete();
    });
    expect(hook.current.completeError).toBeNull();
    expect(hook.current.completion?.replayed).toBe(true);
    expect(hook.current.completion?.run.totalScore).toBe(275);
  });

  it('survives repeated ambiguous timeouts, then succeeds', async () => {
    mocks.completePuzzleRush
      .mockRejectedValueOnce(new Error('Request timed out'))
      .mockRejectedValueOnce(new Error('Request timed out'))
      .mockResolvedValueOnce(completed(275, true));
    const hook = await playAndFinish();
    await act(async () => {
      await hook.current.retryComplete();
    });
    expect(hook.current.completeError).toBe('Request timed out');
    expect(hook.current.completion).toBeNull();
    expect(hook.current.retrying).toBe(false);
    await act(async () => {
      await hook.current.retryComplete();
    });
    expect(hook.current.completeError).toBeNull();
    expect(hook.current.completion?.run.totalScore).toBe(275);
  });

  it('does not resubmit once confirmed', async () => {
    mocks.completePuzzleRush.mockResolvedValueOnce(completed(100));
    const hook = await playAndFinish();
    await act(async () => {
      await hook.current.retryComplete();
    });
    expect(mocks.completePuzzleRush).toHaveBeenCalledTimes(1);
  });
});

describe('completion retry (in flight, hook-driven)', () => {
  it('keeps the error block mounted and shows Saving while a retry is in flight', async () => {
    mocks.completePuzzleRush.mockRejectedValueOnce(new Error('Request timed out'));
    const hook = await playAndFinish();
    let release!: (value: PuzzleRushCompleteResponse) => void;
    mocks.completePuzzleRush.mockReturnValueOnce(
      new Promise<PuzzleRushCompleteResponse>((resolve) => {
        release = resolve;
      }),
    );
    let pending!: Promise<void>;
    await act(async () => {
      pending = hook.current.retryComplete();
    });
    expect(hook.current.retrying).toBe(true);
    expect(hook.current.completeError).toBe('Request timed out');
    expect(hook.current.completion).toBeNull();

    render(
      <RushResultsView
        completion={hook.current.completion}
        completeError={hook.current.completeError}
        retrying={hook.current.retrying}
        onRetryComplete={() => {}}
        clientTally={40}
        results={hook.current.results}
        stages={STAGES}
        reportFailures={0}
        onPlayAgain={() => {}}
        onBack={() => {}}
      />,
    );
    const button = screen.getByRole('button', { name: /saving/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('Saving your run…')).toBeTruthy();
    await act(async () => {
      release(completed(310));
      await pending;
    });
    expect(hook.current.completeError).toBeNull();
  });
});

describe('completion retry (definitive failures and cap)', () => {
  it('marks a 409 as definitive', async () => {
    mocks.completePuzzleRush.mockRejectedValueOnce(new MockRequestError('Run not valid', 409));
    const hook = await playAndFinish();
    expect(hook.current.completeDefinitive).toBe(true);
  });

  it('keeps 5xx and network failures retryable', async () => {
    mocks.completePuzzleRush.mockRejectedValueOnce(new MockRequestError('Server error', 503));
    const hook = await playAndFinish();
    expect(hook.current.completeDefinitive).toBe(false);
  });

  it('never caps manual retries: the run stays retryable after many failures', async () => {
    mocks.completePuzzleRush.mockRejectedValue(new Error('Network down'));
    const hook = await playAndFinish();
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await hook.current.retryComplete();
      });
    }
    expect(mocks.completePuzzleRush).toHaveBeenCalledTimes(7);
    expect(hook.current.completeDefinitive).toBe(false);
    mocks.completePuzzleRush.mockResolvedValueOnce(completed(300));
    await act(async () => {
      await hook.current.retryComplete();
    });
    expect(hook.current.completion?.run.totalScore).toBe(300);
  });
});

describe('completion retry (results view)', () => {
  function view(props: { retrying?: boolean; onRetryComplete?: () => void; completeDefinitive?: boolean }) {
    return render(
      <RushResultsView
        completion={null}
        completeError="Request timed out"
        clientTally={40}
        results={[res(1), res(2)]}
        stages={STAGES}
        reportFailures={0}
        onPlayAgain={() => {}}
        onBack={() => {}}
        {...props}
      />,
    );
  }

  it('shows a Retry action on failure and calls it', () => {
    const onRetryComplete = vi.fn();
    view({ onRetryComplete });
    fireEvent.click(screen.getByRole('button', { name: /try saving again/i }));
    expect(onRetryComplete).toHaveBeenCalledTimes(1);
  });

  it('claims no score client-side while unsaved', () => {
    view({ onRetryComplete: () => {} });
    expect(document.querySelector('.pr-results__score-value')?.textContent).toBe('—');
    expect(screen.getByText('Run finished, not saved')).toBeTruthy();
    expect(screen.getByText(/only counts if it reaches the server soon enough/)).toBeTruthy();
    expect(screen.getAllByText(/may not count/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/kept on this device/)).toBeNull();
  });

  it('offers no Retry for a definitive failure', () => {
    view({ onRetryComplete: () => {}, completeDefinitive: true });
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
    expect(screen.getByText(/server rejected this run/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /back to hub/i })).toBeTruthy();
  });

  it('shows friendly copy for run_duration_exceeded', () => {
    render(
      <RushResultsView
        completion={{ ...completed(0), invalidated: true, invalidatedReason: 'run_duration_exceeded',
          run: { ...RUN, status: 'invalidated', totalScore: 0, puzzlesSolved: 0, invalidatedReason: 'run_duration_exceeded' } } as PuzzleRushCompleteResponse}
        completeError={null}
        clientTally={40}
        results={[res(1)]}
        stages={STAGES}
        reportFailures={0}
        onPlayAgain={() => {}}
        onBack={() => {}}
      />,
    );
    expect(screen.getByText(/took too long to reach the server/i)).toBeTruthy();
    expect(screen.queryByText(/run_duration_exceeded/)).toBeNull();
  });
});
