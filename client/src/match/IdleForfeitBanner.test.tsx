// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdleForfeitBanner } from './IdleForfeitBanner';
import { clearIdleWarning, recordIdleWarning } from './idleWarningStore';

describe('IdleForfeitBanner', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { act(() => clearIdleWarning()); vi.useRealTimers(); });

  it('shows nothing until the server warns', () => {
    render(<IdleForfeitBanner you="me" />);
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('counts down the minute to the forfeit for the seat that was warned', () => {
    render(<IdleForfeitBanner you="me" />);
    act(() => recordIdleWarning('me', 60_000));
    expect(screen.getByRole('timer').textContent).toContain('forfeit in 1:00');
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(screen.getByRole('timer').textContent).toContain('forfeit in 0:45');
    act(() => { vi.advanceTimersByTime(44_000); });
    expect(screen.getByRole('timer').textContent).toContain('forfeit in 0:01');
  });

  it('is gone when a move (or the state after a reconnect) clears it', () => {
    render(<IdleForfeitBanner you="me" />);
    act(() => recordIdleWarning('me', 60_000));
    expect(screen.getByRole('timer')).toBeTruthy();
    act(() => clearIdleWarning());
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('is gone when its own countdown runs out', () => {
    render(<IdleForfeitBanner you="me" />);
    act(() => recordIdleWarning('me', 5_000));
    act(() => { vi.advanceTimersByTime(6_000); });
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('is never shown to the other player', () => {
    render(<IdleForfeitBanner you="them" />);
    act(() => recordIdleWarning('me', 60_000));
    expect(screen.queryByRole('timer')).toBeNull();
  });
});
