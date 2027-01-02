// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

const api = vi.hoisted(() => ({
  saved: null as string | null,
  save: vi.fn(async (_userId: string, _avatarId: string | null) => ({ error: null as string | null })),
}));

vi.mock('../avatars/avatarStore', () => ({
  useAvatarChoice: () => ({ avatarId: api.saved, unavailable: false }),
}));
vi.mock('../avatars/saveAvatar', () => ({ saveAvatar: api.save }));
vi.mock('../avatars/avatarRegistry', () => ({
  AVATARS: [
    { id: 'circle', label: 'Circle', src: '/fixture/circle.webp' },
    { id: 'square', label: 'Square', src: '/fixture/square.webp' },
  ],
  avatarArtUrl: () => null,
}));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));

import { SettingsScreen } from './SettingsScreen';

const user = (extra: Partial<User> = {}) => ({ id: 'u-1', email: 'player@example.invalid', ...extra }) as User;
const profile = { id: 'u-1', username: 'ada_b' };

beforeEach(() => {
  vi.stubEnv('VITE_ENABLE_AVATARS', 'true');
  api.saved = null;
  api.save.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('Settings: character', () => {
  it('offers initials first as a radio group and saves the pick', async () => {
    render(<SettingsScreen authUser={user()} authProfile={profile} />);
    const group = await screen.findByRole('group', { name: 'Character' });
    const radios = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios.map((radio) => radio.closest('label')?.textContent)).toEqual(['ABInitials', 'Circle', 'Square']);
    expect(radios[0].checked).toBe(true);

    fireEvent.click(screen.getByRole('radio', { name: 'Square' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    await waitFor(() => expect(screen.getByText('Saved.')).toBeTruthy());
    expect(api.save).toHaveBeenCalledWith('u-1', 'square');
  });

  it('shows a failed save and keeps the pick', async () => {
    api.save.mockResolvedValueOnce({ error: "Couldn't save your character. Check your connection and try again." });
    render(<SettingsScreen authUser={user()} authProfile={profile} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Circle' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain("Couldn't save"));
    expect((screen.getByRole('radio', { name: 'Circle' }) as HTMLInputElement).checked).toBe(true);
  });

  it('gives a guest the account prompt and no choices', async () => {
    render(<SettingsScreen authUser={user({ is_anonymous: true })} authProfile={profile} />);
    expect(await screen.findByText('Create a free account to pick a character.')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('shows nothing when signed out or with the flag off', () => {
    const signedOut = render(<SettingsScreen authUser={null} />);
    expect(screen.queryByRole('heading', { name: 'Character' })).toBeNull();
    signedOut.unmount();
    vi.stubEnv('VITE_ENABLE_AVATARS', '');
    render(<SettingsScreen authUser={user()} authProfile={profile} />);
    expect(screen.queryByRole('heading', { name: 'Character' })).toBeNull();
  });
});
