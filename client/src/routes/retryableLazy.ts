import { createElement, lazy, type ComponentProps, type ComponentType } from 'react';

/**
 * React.lazy that can be retried. A React.lazy whose import() rejected stays
 * rejected for the life of the page, so an ErrorBoundary "Try again" re-threw
 * the same error. This swaps in a fresh React.lazy for a failed one, which
 * re-invokes the import factory. Only failed loads are reset.
 *
 * Caveat: some browsers (Chromium) cache the failed import() of a URL in their
 * module map, so a retry may send no new request and fail the same way. "Try
 * again" is best effort; the guaranteed recovery is a cache-busted reload
 * ("Reload app", moduleImportRecovery.reloadApp), which every retry surface
 * should also offer.
 */
const resetters = new Set<() => void>();

/** Re-arms every lazy component whose import failed. Called by "Try again". */
export function resetFailedLazyImports(): void {
  resetters.forEach((reset) => reset());
}

// `any` mirrors React.lazy's own signature so inference matches at every call site. The directive names no
// rule on purpose: the hooks-only lint config (.eslintrc.hooks.json) doesn't load the TypeScript plugin, and
// a directive naming an unknown rule is an error there.
// eslint-disable-next-line
export function retryableLazy<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
): ComponentType<ComponentProps<T>> {
  let failed = false;
  const make = () =>
    lazy(() =>
      load().catch((error: unknown) => {
        failed = true;
        throw error;
      }),
    );
  let Inner = make();
  resetters.add(() => {
    if (!failed) return;
    failed = false;
    Inner = make();
  });
  function RetryableLazy(props: ComponentProps<T>) {
    return createElement(Inner as ComponentType<ComponentProps<T>>, props);
  }
  return RetryableLazy;
}
