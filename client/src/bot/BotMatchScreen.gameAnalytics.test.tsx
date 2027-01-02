// @vitest-environment jsdom
/** The real match screen counts its game. The counting rules themselves: modules/match/hooks/useGameAnalytics.test.tsx. */
import { act, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { __setAnalyticsTransport } from '../lib/analytics';

vi.mock('../auth/useAuth.ts', () => ({
  useAuth: () => ({ user: null, session: null, accessToken: null, loading: false }),
}));

import BotMatchScreen from './BotMatchScreen';

it('a real Play vs Fritz screen sends one game start', async () => {
  const capture = vi.fn();
  __setAnalyticsTransport({ capture, identify: vi.fn(), reset: vi.fn() });
  render(<BotMatchScreen onBack={() => {}} dealSize={7} mode="bot" />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(capture.mock.calls).toEqual([['game_opened', { mode: 'vs_fritz' }]]);
});
