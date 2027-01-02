// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

const load = vi.hoisted(() => ({ tried: false }));
vi.mock('../avatars/CharacterSection', () => {
  load.tried = true;
  throw new Error('chunk did not load');
});
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));

import { SettingsScreen } from './SettingsScreen';

it('a picker that cannot load is left out and the rest of Settings stays', async () => {
  vi.stubEnv('VITE_ENABLE_AVATARS', 'true');
  render(<SettingsScreen authUser={{ id: 'u-1', email: 'player@example.invalid' } as User} authProfile={{ id: 'u-1', username: 'ada_b' }} />);
  await waitFor(() => expect(load.tried).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(screen.getByRole('heading', { name: 'Password' })).toBeTruthy();
  expect(screen.queryByText(/Something went wrong|didn.t load/)).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Character' })).toBeNull();
  vi.unstubAllEnvs();
});
