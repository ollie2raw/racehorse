// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AppRoutesAuthProps,
  AppRoutesBotMatchProps,
  AppRoutesGhostProps,
  AppRoutesLearnProps,
  AppRoutesNavigationProps,
  AppRoutesShellProps,
  AppRoutesSocialProps,
  AppRoutesTournamentProps,
} from '../appRouteTypes';

// The hub chunks never arrive: the Suspense fallback (under the shared app header) is what the player sees.
vi.mock('../screens/HomeScreen', () => new Promise(() => {}));
vi.mock('../puzzleRush/PuzzleRushScreen', () => new Promise(() => {}));
vi.mock('../dailyFritz/DailyFritzScreen', () => new Promise(() => {}));

const { HomeRoute, PuzzleRushRoute } = await import('./soloPlayRoutes');
const { DailyFritzRoute } = await import('./dailyRoutes');

const shell = { withAuthModals: (n: React.ReactNode) => n, appRootClassName: 'app' } as unknown as AppRoutesShellProps;
const setAppMode = vi.fn();
const navigation = { setAppMode } as unknown as AppRoutesNavigationProps;
const auth = {} as AppRoutesAuthProps;

afterEach(cleanup);

function expectLoader(container: HTMLElement, label: string) {
  const loader = container.querySelector('.rh-screen-loader');
  expect(loader).not.toBeNull();
  expect(loader?.getAttribute('aria-busy')).toBe('true');
  expect(screen.getByRole('status')).toBe(loader);
  expect(screen.getByText(label)).toBeTruthy();
  expect(container.querySelector('[class*="skeleton"]')).toBeNull();
}

function expectDailyLoader(container: HTMLElement, title: string) {
  expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
  expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  expect(container.querySelector('.rh-screen-loader, [class*="skeleton"]')).toBeNull();
  setAppMode.mockClear();
  fireEvent.click(screen.getByRole('button', { name: /Back to Home/ }));
  expect(setAppMode).toHaveBeenCalledWith('home');
}

describe('hub Suspense fallbacks are the designed loading screens, not a placeholder shell', () => {
  it('Home', () => {
    const { container } = render(
      <HomeRoute
        shell={shell}
        navigation={navigation}
        auth={auth}
        tournament={{ tournament: {} } as unknown as AppRoutesTournamentProps}
        learn={{} as AppRoutesLearnProps}
        botMatch={{} as AppRoutesBotMatchProps}
      />,
    );
    expectLoader(container, 'Loading Home…');
  });

  it('Puzzle Rush hub', () => {
    const { container } = render(<PuzzleRushRoute shell={shell} navigation={navigation} auth={auth} />);
    expectDailyLoader(container, 'Preparing today’s puzzles');
  });

  it('Daily Fritz hub', () => {
    const { container } = render(
      <DailyFritzRoute
        shell={shell}
        navigation={navigation}
        auth={auth}
        ghost={{} as AppRoutesGhostProps}
        social={{} as AppRoutesSocialProps}
      />,
    );
    expectDailyLoader(container, 'Preparing today’s set');
  });
});
