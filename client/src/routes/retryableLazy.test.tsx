// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { captureException, addBreadcrumb } = vi.hoisted(() => ({
  captureException: vi.fn(),
  addBreadcrumb: vi.fn(),
}));
vi.mock('@sentry/react', () => ({ captureException, addBreadcrumb }));

const { ErrorBoundary } = await import('../components/ErrorBoundary');
const { retryableLazy } = await import('./retryableLazy');
const { lazyScreen } = await import('./lazyScreen');
const { MODULE_IMPORT_RECOVERY_KEY } = await import('../debug/moduleImportRecovery');

const CHUNK_ERROR = 'Failed to fetch dynamically imported module: https://x/assets/a.js';
const replace = vi.fn();

function Screen() {
  return <p>screen ready</p>;
}

function mount(Lazy: React.ComponentType) {
  return render(
    <ErrorBoundary context="test">
      <Suspense fallback={<p>loading</p>}>
        <Lazy />
      </Suspense>
    </ErrorBoundary>,
  );
}

beforeEach(() => {
  replace.mockReset();
  captureException.mockReset();
  window.sessionStorage.clear();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { pathname: '/solo', search: '', hash: '', replace },
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('retryableLazy + ErrorBoundary', () => {
  it('first failure reloads once; Retry re-invokes the import and succeeds', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error(CHUNK_ERROR))
      .mockResolvedValue({ default: Screen });
    mount(retryableLazy(load));

    // Guarded auto-reload fired, and the chunk error screen is up.
    await screen.findByText("This screen didn't load");
    expect(replace).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await screen.findByText('screen ready');
    expect(load).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('persistent failure: bounded reloads, no loop, error UI with Retry and Reload app', async () => {
    const load = vi.fn().mockRejectedValue(new Error(CHUNK_ERROR));
    mount(retryableLazy(load));
    await screen.findByText("This screen didn't load");

    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await screen.findByText("This screen didn't load");
    }

    expect(load).toHaveBeenCalledTimes(4);
    expect(replace).toHaveBeenCalledTimes(1); // only the first, guarded reload
    expect(screen.getByRole('button', { name: 'Reload app' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Reload app' }));
    expect(replace).toHaveBeenCalledTimes(2); // explicit user action
  });

  it('a stale stamp for an older deployment does not block recovery', async () => {
    window.sessionStorage.setItem(
      MODULE_IMPORT_RECOVERY_KEY,
      JSON.stringify({ t: Date.now(), v: 'some-older-version' }),
    );
    mount(retryableLazy(() => Promise.reject(new Error(CHUNK_ERROR))));
    await screen.findByText("This screen didn't load");
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('non-chunk errors surface as the generic error, with no reload', async () => {
    const load = vi.fn().mockRejectedValue(new Error('Cannot read properties of undefined'));
    mount(retryableLazy(load));

    await screen.findByText('Something went wrong');
    expect(screen.queryByRole('button', { name: 'Reload app' })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(captureException).toHaveBeenCalled();
  });

  it('a successful lazy is not re-imported by a later reset', async () => {
    const load = vi.fn().mockResolvedValue({ default: Screen });
    mount(retryableLazy(load));
    await screen.findByText('screen ready');
    const { resetFailedLazyImports } = await import('./retryableLazy');
    resetFailedLazyImports();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('lazyScreen recovers through the same Retry path', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error(CHUNK_ERROR))
      .mockResolvedValue({ default: Screen });
    const Lazy = lazyScreen(load);
    mount(Lazy);
    await screen.findByText("This screen didn't load");
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText('screen ready')).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(2);
  });
});
