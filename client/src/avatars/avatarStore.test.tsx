// @vitest-environment jsdom
import type { SupabaseClient } from '@supabase/supabase-js';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  queries: [] as string[][],
  rows: {} as Record<string, string | null>,
  error: null as null | { code?: string; message: string },
  hold: null as null | Promise<void>,
}));

const database = {
  from: () => ({
    select: () => ({
      in: async (_column: string, ids: string[]) => {
        db.queries.push(ids);
        if (db.hold) await db.hold;
        if (db.error) return { data: null, error: db.error };
        return { data: ids.filter((id) => id in db.rows).map((id) => ({ id, avatar_id: db.rows[id] })), error: null };
      },
    }),
  }),
} as unknown as SupabaseClient;

// Neutral test fixtures: no art ships from a test.
vi.mock('./avatarRegistry', () => ({
  AVATARS: [
    { id: 'circle', label: 'Circle', url: '/fixture/circle.webp' },
    { id: 'square', label: 'Square', url: '/fixture/square.webp' },
  ],
  avatarArtUrl: (id: string | null | undefined) =>
    id === 'circle' || id === 'square' ? `/fixture/${id}.webp` : null,
}));

import { AvatarArt } from './AvatarArt';
import { loadAvatarPicture } from './avatarPictureLoader';
import { resetAvatarStore } from './avatarStore';
import { setAvatarViewer } from './avatarViewer';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VIEWER = uuid(999);
const viewAs = (id: string | null) => setAvatarViewer(id, database);

const Row = ({ id }: { id: string | null }) => (
  <span data-testid={`row-${id}`}>
    <AvatarArt userId={id}>AB</AvatarArt>
  </span>
);
const art = (id: string) => screen.getByTestId(`row-${id}`).querySelector('img')?.getAttribute('src') ?? null;
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

beforeAll(async () => {
  await loadAvatarPicture();
});
beforeEach(() => {
  vi.stubEnv('VITE_ENABLE_AVATARS', 'true');
  db.queries = [];
  db.rows = {};
  db.error = null;
  db.hold = null;
  viewAs(null);
  resetAvatarStore();
  viewAs(VIEWER);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('avatar resolver', () => {
  it('asks once for a 100-row list, then draws each picked character', async () => {
    db.rows = { [uuid(1)]: 'circle', [uuid(2)]: null };
    render(<>{Array.from({ length: 100 }, (_, i) => <Row key={i} id={uuid(i + 1)} />)}</>);
    // Initials are on screen before any answer: the list never waits.
    expect(screen.getByTestId(`row-${uuid(1)}`).textContent).toBe('AB');
    await waitFor(() => expect(art(uuid(1))).toBe('/fixture/circle.webp'));
    expect(db.queries).toHaveLength(1);
    expect(db.queries[0]).toHaveLength(100);
    expect(art(uuid(2))).toBeNull();
    expect(art(uuid(3))).toBeNull();
  });

  it('asks once for one player shown twice, including while the first answer is pending', async () => {
    let release!: () => void;
    db.hold = new Promise<void>((resolve) => { release = resolve; });
    const view = render(<Row id={uuid(1)} />);
    await settle();
    view.rerender(<><Row id={uuid(1)} /><AvatarArt userId={uuid(1)}>AB</AvatarArt></>);
    await settle();
    release();
    await settle();
    expect(db.queries).toEqual([[uuid(1)]]);
  });

  it('draws initials for an id that is not in the registry', async () => {
    db.rows = { [uuid(1)]: '../../elsewhere', [uuid(2)]: 'retired-art' };
    render(<><Row id={uuid(1)} /><Row id={uuid(2)} /></>);
    await settle();
    expect(art(uuid(1))).toBeNull();
    expect(art(uuid(2))).toBeNull();
    expect(screen.getByTestId(`row-${uuid(2)}`).textContent).toBe('AB');
  });

  it('keeps initials and stops asking when the column does not exist yet', async () => {
    db.error = { code: '42703', message: 'column profiles.avatar_id does not exist' };
    const view = render(<Row id={uuid(1)} />);
    await settle();
    view.rerender(<><Row id={uuid(1)} /><Row id={uuid(2)} /></>);
    await settle();
    expect(db.queries).toHaveLength(1);
    expect(art(uuid(1))).toBeNull();
  });

  it('keeps initials after a network failure and asks again when the row is next shown', async () => {
    db.error = { message: 'TypeError: Failed to fetch' };
    db.rows = { [uuid(1)]: 'circle' };
    const first = render(<Row id={uuid(1)} />);
    await settle();
    expect(art(uuid(1))).toBeNull();
    first.unmount();
    db.error = null;
    render(<Row id={uuid(1)} />);
    await waitFor(() => expect(art(uuid(1))).toBe('/fixture/circle.webp'));
  });

  it('forgets everything on an account switch, including an answer still in flight', async () => {
    db.rows = { [uuid(1)]: 'circle' };
    render(<Row id={uuid(1)} />);
    await waitFor(() => expect(art(uuid(1))).toBe('/fixture/circle.webp'));

    let release!: () => void;
    db.hold = new Promise<void>((resolve) => { release = resolve; });
    act(() => viewAs(uuid(500)));
    expect(art(uuid(1))).toBeNull();
    await settle();
    act(() => viewAs(null));
    release();
    await settle();
    expect(art(uuid(1))).toBeNull();
  });

  it('makes no query when signed out, or for an id that is not a user id', async () => {
    viewAs(null);
    render(<Row id={uuid(1)} />);
    await settle();
    expect(db.queries).toEqual([]);
    cleanup();
    viewAs(VIEWER);
    render(<><Row id="sim-opponent" /><Row id={null} /></>);
    await settle();
    expect(db.queries).toEqual([]);
  });

  it('falls back to initials when the picture fails to load', async () => {
    db.rows = { [uuid(1)]: 'circle' };
    render(<Row id={uuid(1)} />);
    await waitFor(() => expect(art(uuid(1))).toBe('/fixture/circle.webp'));
    fireEvent.error(screen.getByTestId(`row-${uuid(1)}`).querySelector('img')!);
    expect(screen.getByTestId(`row-${uuid(1)}`).innerHTML).toBe('AB');
  });

  it('with the flag off makes no query and renders only the initials', async () => {
    vi.stubEnv('VITE_ENABLE_AVATARS', '');
    db.rows = { [uuid(1)]: 'circle' };
    render(<Row id={uuid(1)} />);
    await settle();
    expect(db.queries).toEqual([]);
    expect(screen.getByTestId(`row-${uuid(1)}`).innerHTML).toBe('AB');
  });
});
