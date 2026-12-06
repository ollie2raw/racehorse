// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AppRoutesAuthProps,
  AppRoutesBotMatchProps,
  AppRoutesLearnProps,
  AppRoutesNavigationProps,
  AppRoutesShellProps,
  AppRoutesTournamentProps,
} from '../appRouteTypes';

// A plain closure rather than a vi.fn spy, so a throwing resolver is just a throwing function.
const lesson = vi.hoisted(() => ({ resolve: (): unknown => ({ route: null, error: null }) }));

vi.mock('../learn/lessonV2', () => ({ resolveGuidedMatchStart: () => lesson.resolve() }));
// Home itself is covered elsewhere; here it only has to hand back the route's guided-start handler.
vi.mock('../screens/HomeScreen', () => ({
  default: ({ onStartGuidedGame }: { onStartGuidedGame?: () => void }) => (
    <button type="button" onClick={onStartGuidedGame}>
      start guided
    </button>
  ),
}));

const { HomeRoute } = await import('./soloPlayRoutes');

function setup() {
  const calls = {
    setAppMode: vi.fn(),
    setIsGuidedMode: vi.fn(),
    setIsGuidedV2Mode: vi.fn(),
    setBotFritzTier: vi.fn(),
    setBotDealSize: vi.fn(),
  };
  render(
    <HomeRoute
      shell={{ withAuthModals: (node: React.ReactNode) => node } as unknown as AppRoutesShellProps}
      navigation={{ setAppMode: calls.setAppMode } as unknown as AppRoutesNavigationProps}
      auth={{} as AppRoutesAuthProps}
      tournament={{ tournament: {} } as unknown as AppRoutesTournamentProps}
      learn={{ setIsGuidedMode: calls.setIsGuidedMode, setIsGuidedV2Mode: calls.setIsGuidedV2Mode } as unknown as AppRoutesLearnProps}
      botMatch={{ setBotFritzTier: calls.setBotFritzTier, setBotDealSize: calls.setBotDealSize } as unknown as AppRoutesBotMatchProps}
    />,
  );
  return calls;
}

async function tapStart() {
  fireEvent.click(await screen.findByRole('button', { name: 'start guided' }));
}

beforeEach(() => {
  lesson.resolve = () => ({ route: null, error: null });
});
afterEach(cleanup);

describe('Home route: starting the guided game from the first-game card', () => {
  it('launches the bundled (v2) Guided Match with the same setup as the Learn card', async () => {
    lesson.resolve = () => ({ route: 'v2', error: null });
    const calls = setup();
    await tapStart();
    await vi.waitFor(() => expect(calls.setAppMode).toHaveBeenCalledWith('bot'));
    expect(calls.setIsGuidedMode).toHaveBeenCalledWith(false);
    expect(calls.setIsGuidedV2Mode).toHaveBeenCalledWith(true);
    expect(calls.setBotFritzTier).toHaveBeenCalledWith('standard');
    expect(calls.setBotDealSize).toHaveBeenCalledWith(7);
  });

  it('launches the v1 guided match when that is the resolved route', async () => {
    lesson.resolve = () => ({ route: 'v1', error: null });
    const calls = setup();
    await tapStart();
    await vi.waitFor(() => expect(calls.setAppMode).toHaveBeenCalledWith('bot'));
    expect(calls.setIsGuidedMode).toHaveBeenCalledWith(true);
    expect(calls.setIsGuidedV2Mode).toHaveBeenCalledWith(false);
  });

  it('falls back to the Learn hub, starting nothing, when the lesson cannot start', async () => {
    lesson.resolve = () => ({ route: null, error: 'Bundled Guided Match lesson is unavailable.' });
    const calls = setup();
    await tapStart();
    await vi.waitFor(() => expect(calls.setAppMode).toHaveBeenCalledWith('learn'));
    expect(calls.setAppMode).not.toHaveBeenCalledWith('bot');
    expect(calls.setIsGuidedMode).not.toHaveBeenCalled();
    expect(calls.setIsGuidedV2Mode).not.toHaveBeenCalled();
    expect(calls.setBotDealSize).not.toHaveBeenCalled();
  });

  it('falls back to the Learn hub too when resolving the lesson throws (e.g. a failed chunk load)', async () => {
    lesson.resolve = () => {
      throw new Error('Failed to fetch dynamically imported module');
    };
    const calls = setup();
    await tapStart();
    await vi.waitFor(() => expect(calls.setAppMode).toHaveBeenCalledWith('learn'));
    expect(calls.setAppMode).not.toHaveBeenCalledWith('bot');
  });
});
