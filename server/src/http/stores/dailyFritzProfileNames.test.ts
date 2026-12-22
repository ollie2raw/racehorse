import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));

import { supabaseFetch } from '../../supabaseUtils';
import { fetchProfileNames } from './dailyFritzStore';

const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const mocked = vi.mocked(supabaseFetch);

describe('fetchProfileNames', () => {
  beforeEach(() => {
    mocked.mockReset();
    mocked.mockImplementation(async (path: string) => {
      const ids = decodeURIComponent(/in\.\((.*)\)/.exec(path)![1]!).split(',').map((s) => s.replace(/"/g, ''));
      return ids.map((id) => ({ id, username: `name_${id.slice(-4)}` })) as never;
    });
  });

  it('never puts a long id list in one request URL, and still returns every name', async () => {
    const ids = Array.from({ length: 1000 }, (_, i) => uuid(i + 1));
    const names = await fetchProfileNames(ids);
    expect(names.size).toBe(1000);
    for (const call of mocked.mock.calls) expect(String(call[0]).length).toBeLessThan(8_000);
    expect(mocked.mock.calls.length).toBeGreaterThan(1);
  });

  it('keeps one request for a small list and drops duplicates and empty ids', async () => {
    const names = await fetchProfileNames([uuid(1), uuid(1), '', uuid(2)]);
    expect(names.size).toBe(2);
    expect(mocked).toHaveBeenCalledTimes(1);
  });
});
