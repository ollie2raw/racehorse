// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.doUnmock('./DefaultErrorFallback');
  vi.restoreAllMocks();
});

const Bomb = () => {
  throw new Error('Test explosion');
};

describe('ErrorBoundary failure panel chunk', () => {
  it('loads the full panel lazily', async () => {
    const { ErrorBoundary } = await import('./ErrorBoundary');
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(await screen.findByText('Something went wrong')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  it('shows the minimal inline fallback when the panel chunk fails to load', async () => {
    vi.doMock('./DefaultErrorFallback', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const { ErrorBoundary } = await import('./ErrorBoundary');
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(await screen.findByText(/This screen didn.t load/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Reload' }).getAttribute('href')).toBe('/');
  });
});
