// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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

// The hub chunks never arrive: the Suspense fallback is what the player sees.
vi.mock('../screens/HomeScreen', () => new Promise(() => {}));
vi.mock('../puzzleRush/PuzzleRushScreen', () => new Promise(() => {}));
vi.mock('../dailyFritz/DailyFritzScreen', () => new Promise(() => {}));

const { HomeRoute, PuzzleRushRoute } = await import('../routes/soloPlayRoutes');
const { DailyFritzRoute } = await import('../routes/dailyRoutes');

const shell = { withAuthModals: (n: React.ReactNode) => n, appRootClassName: 'app' } as unknown as AppRoutesShellProps;
const navigation = { setAppMode: vi.fn() } as unknown as AppRoutesNavigationProps;
const auth = {} as AppRoutesAuthProps;

afterEach(cleanup);

function expectSkeleton(container: HTMLElement) {
  const root = container.querySelector('.rh-hub-skeleton');
  expect(root).not.toBeNull();
  expect(root?.getAttribute('aria-busy')).toBe('true');
  expect(root?.querySelectorAll('.rh-skeleton').length).toBeGreaterThanOrEqual(4);
  // Screen readers get a status; sighted players get no interstitial text or full-screen loader.
  expect(screen.getByRole('status').textContent).toBe('Loading');
  expect(container.querySelector('.rh-screen-loader')).toBeNull();
  expect(screen.queryByText(/Loading .*…/)).toBeNull();
}

describe('hub Suspense fallbacks are layout-shaped skeletons, not interstitials', () => {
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
    expectSkeleton(container);
  });

  it('Puzzle Rush hub', () => {
    const { container } = render(<PuzzleRushRoute shell={shell} navigation={navigation} auth={auth} />);
    expectSkeleton(container);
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
    expectSkeleton(container);
  });
});
