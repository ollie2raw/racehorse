import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  writes: [] as { values: unknown; id: string }[],
  answer: null as null | (() => Promise<unknown>),
  signals: [] as AbortSignal[],
}));

vi.mock('./avatarRegistry', () => ({
  AVATARS: [{ id: 'circle', label: 'Circle', url: '/fixture/circle.webp' }],
  avatarArtUrl: (id: string | null | undefined) => (id === 'circle' ? '/fixture/circle.webp' : null),
}));

import { setAvatarViewer } from './avatarViewer';
import { saveAvatar } from './saveAvatar';

const database = {
  from: () => ({
    update: (values: unknown) => ({
      eq: (_column: string, id: string) => ({
        select: () => {
          const query = {
            abortSignal: (signal: AbortSignal) => {
              db.signals.push(signal);
              return query;
            },
            single: () => {
              db.writes.push({ values, id });
              return db.answer ? db.answer() : Promise.resolve({ data: values, error: null });
            },
          };
          return query;
        },
      }),
    }),
  }),
} as unknown as SupabaseClient;

const ME = '00000000-0000-4000-8000-000000000001';

beforeEach(() => {
  vi.stubEnv('VITE_ENABLE_AVATARS', 'true');
  db.writes = [];
  db.answer = null;
  db.signals = [];
  setAvatarViewer(ME, database);
});
afterEach(() => vi.unstubAllEnvs());

describe('saveAvatar', () => {
  it("writes only the avatar column of the player's own row, and null for initials", async () => {
    expect(await saveAvatar(ME, 'circle')).toEqual({ error: null });
    expect(await saveAvatar(ME, null)).toEqual({ error: null });
    expect(db.writes).toEqual([
      { values: { avatar_id: 'circle' }, id: ME },
      { values: { avatar_id: null }, id: ME },
    ]);
  });

  it('refuses an id that is not in the registry without writing', async () => {
    expect((await saveAvatar(ME, 'nope')).error).toBeTruthy();
    expect(db.writes).toEqual([]);
  });

  it('reports a plain failure when offline', async () => {
    db.answer = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await saveAvatar(ME, 'circle')).toEqual({
      error: "Couldn't save your character. Check your connection and try again.",
    });
  });

  it('cancels a save that times out, so it cannot land on top of a later pick', async () => {
    vi.useFakeTimers();
    try {
      db.answer = () => new Promise(() => {});
      const slow = saveAvatar(ME, 'circle');
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await slow).error).toBeTruthy();
      expect(db.signals[0]?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shares one write between two quick taps', async () => {
    const [first, second] = await Promise.all([saveAvatar(ME, 'circle'), saveAvatar(ME, 'circle')]);
    expect(first).toEqual({ error: null });
    expect(second).toEqual({ error: null });
    expect(db.writes).toHaveLength(1);
  });

  it('writes nothing with the flag off', async () => {
    vi.stubEnv('VITE_ENABLE_AVATARS', '');
    expect((await saveAvatar(ME, 'circle')).error).toBeTruthy();
    expect(db.writes).toEqual([]);
  });
});
