// @vitest-environment jsdom
/**
 * One polite live region per match screen that speaks the FINAL score after a change.
 * It is driven by score values, never by the count-up ticks, and stays silent on mount.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AnimatedScore } from './AnimatedScore';
import { ScoreChangeAnnouncer } from './ScoreChangeAnnouncer';
import { buildScoreAnnouncement } from './scoreAnnouncementCopy';

function Harness({ you, opp, enabled = true }: { you: number; opp: number; enabled?: boolean }) {
  return (
    <>
      <ScoreChangeAnnouncer you={you} opponent={opp} opponentLabel="Fritz" enabled={enabled} />
      <AnimatedScore value={you} duration={600} />
    </>
  );
}

const region = () => screen.getByRole('status');

describe('ScoreChangeAnnouncer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is a polite, atomic status region and is empty on mount (no announcement on first render or rehydration)', () => {
    render(<Harness you={35} opp={20} />);
    expect(region().getAttribute('aria-live')).toBe('polite');
    expect(region().getAttribute('aria-atomic')).toBe('true');
    expect(region().textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(region().textContent).toBe('');
  });

  it('announces the final score once per change, however long the count-up runs', () => {
    const { rerender } = render(<Harness you={20} opp={20} />);
    rerender(<Harness you={35} opp={20} />);
    const observer = new MutationObserver(() => undefined);
    observer.observe(region(), { childList: true, characterData: true, subtree: true });
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    const writes = observer.takeRecords().length;
    observer.disconnect();
    expect(region().textContent).toBe('Score update: You 35, Fritz 20. You scored 15.');
    expect(writes).toBe(1);
  });

  it('coalesces two changes in quick succession into one message with the combined points', () => {
    const { rerender } = render(<Harness you={10} opp={0} />);
    rerender(<Harness you={15} opp={0} />);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender(<Harness you={25} opp={5} />);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(region().textContent).toBe('Score update: You 25, Fritz 5. You scored 15. Fritz scored 5.');
  });

  it('stays silent when nothing changed, when disabled, and when a score goes down (a new match)', () => {
    const { rerender } = render(<Harness you={30} opp={20} />);
    rerender(<Harness you={30} opp={20} />);
    rerender(<Harness you={0} opp={0} />);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(region().textContent).toBe('');
    rerender(<Harness you={0} opp={0} enabled={false} />);
    rerender(<Harness you={50} opp={40} enabled={false} />);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(region().textContent).toBe('');
    // Re-enabling takes the current score as the baseline instead of announcing it.
    rerender(<Harness you={50} opp={40} />);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(region().textContent).toBe('');
  });

  it('is silent on mount and speaks a change once under StrictMode double effects', () => {
    const { rerender } = render(<StrictMode><Harness you={35} opp={20} /></StrictMode>);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(region().textContent).toBe('');
    rerender(<StrictMode><Harness you={50} opp={20} /></StrictMode>);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(region().textContent).toBe('Score update: You 50, Fritz 20. You scored 15.');
  });

  it('leaves no timer running after unmount', () => {
    const { rerender, unmount } = render(<Harness you={1} opp={0} />);
    rerender(<Harness you={2} opp={0} />);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves the animated number with one accessible name, the final value, so it does not repeat the announcement', () => {
    const { rerender } = render(<Harness you={20} opp={20} />);
    rerender(<Harness you={35} opp={20} />);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('35');
    expect(screen.getByRole('img').textContent).not.toBe('');
  });
});

describe('buildScoreAnnouncement', () => {
  it('names who scored, using the opponent label', () => {
    expect(buildScoreAnnouncement({ you: 12, opponent: 8, youDelta: 0, opponentDelta: 8 }, 'Ghost Ada')).toBe(
      'Score update: You 12, Ghost Ada 8. Ghost Ada scored 8.',
    );
  });
});
