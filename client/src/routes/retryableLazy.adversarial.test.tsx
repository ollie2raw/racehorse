// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { Suspense, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { captureException, addBreadcrumb } = vi.hoisted(() => ({ captureException: vi.fn(), addBreadcrumb: vi.fn() }));
vi.mock('@sentry/react', () => ({ captureException, addBreadcrumb }));

const { ErrorBoundary } = await import('../components/ErrorBoundary');
const { retryableLazy } = await import('./retryableLazy');

const replace = vi.fn();
beforeEach(() => {
  replace.mockReset();
  captureException.mockReset();
  window.sessionStorage.clear();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { pathname: '/x', search: '?room=AB', hash: '', replace },
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('retryableLazy adversarial', () => {
  it('a runtime error from the module is a genuine error: no reload, Sentry reports it', async () => {
    const Lazy = retryableLazy(() => Promise.reject(new TypeError('x is not a function')));
    render(
      <ErrorBoundary context="t">
        <Suspense fallback={null}>
          <Lazy />
        </Suspense>
      </ErrorBoundary>,
    );
    await screen.findByText('Something went wrong');
    expect(replace).not.toHaveBeenCalled();
    expect(captureException).toHaveBeenCalled();
    expect(screen.queryByText('Reload app')).toBeNull();
  });

  it('two different failing chunks cause only one automatic reload', async () => {
    const err = () => Promise.reject(new Error('Failed to fetch dynamically imported module: u'));
    const A = retryableLazy(err);
    const B = retryableLazy(err);
    render(
      <>
        <ErrorBoundary context="a"><Suspense fallback={null}><A /></Suspense></ErrorBoundary>
        <ErrorBoundary context="b"><Suspense fallback={null}><B /></Suspense></ErrorBoundary>
      </>,
    );
    await screen.findAllByText("This screen didn't load");
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0][0]).toMatch(/^\/x\?room=AB&rh_reload=\d+$/);
  });

  it('Retry on a persistently failing chunk never reloads again within the window', async () => {
    const Lazy = retryableLazy(() => Promise.reject(new Error('Importing a module script failed.')));
    render(
      <ErrorBoundary context="t"><Suspense fallback={null}><Lazy /></Suspense></ErrorBoundary>,
    );
    for (let i = 0; i < 4; i++) {
      const btn = await screen.findByRole('button', { name: 'Retry' });
      fireEvent.click(btn);
    }
    await screen.findByRole('button', { name: 'Retry' });
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('resetting after an unrelated failure does not remount an already-loaded screen', async () => {
    let mounts = 0;
    function Ok() {
      useEffect(() => {
        mounts++;
      }, []);
      return <p>ok</p>;
    }
    const Good = retryableLazy(() => Promise.resolve({ default: Ok }));
    const Bad = retryableLazy(() => Promise.reject(new Error('Failed to fetch dynamically imported module: u')));
    render(
      <>
        <ErrorBoundary context="g"><Suspense fallback={null}><Good /></Suspense></ErrorBoundary>
        <ErrorBoundary context="b"><Suspense fallback={null}><Bad /></Suspense></ErrorBoundary>
      </>,
    );
    await screen.findByText('ok');
    await screen.findByRole('button', { name: 'Retry' });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: 'Retry' });
    expect(mounts).toBe(1);
  });

  it('with fallback={null} a chunk failure still renders a recovery UI (falsy fallback is ignored)', async () => {
    const Lazy = retryableLazy(() => Promise.reject(new Error('Failed to fetch dynamically imported module: u')));
    render(
      <ErrorBoundary context="t" fallback={null}><Suspense fallback={null}><Lazy /></Suspense></ErrorBoundary>,
    );
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});
