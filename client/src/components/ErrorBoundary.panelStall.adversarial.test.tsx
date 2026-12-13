// @vitest-environment jsdom
// A panel chunk that never settles must not leave a blank screen forever.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.doUnmock('./DefaultErrorFallback');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const Bomb = () => {
  throw new Error('Test explosion');
};

describe('ErrorBoundary stalled panel chunk', () => {
  it('falls back to the inline panel after a bounded wait', async () => {
    vi.doMock('./DefaultErrorFallback', () => new Promise(() => {}));
    const { ErrorBoundary } = await import('./ErrorBoundary');
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.queryByText(/This screen didn.t load/)).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(4100);
    });
    expect(screen.getByText(/This screen didn.t load/)).toBeTruthy();
  });
});
