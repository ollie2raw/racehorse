import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.SUPABASE_URL ||= 'https://stub.supabase.co';
  process.env.SUPABASE_SERVICE_KEY ||= 'stub-service-key';
});

import { countVerifiedDailyFritzSetDaysForUser } from './dailyFritzStore';

type Row = { user_id: string; run_date: string; status: string; result: Record<string, unknown> | null };

/** A tiny PostgREST stand-in: applies the eq filters, order and limit of the request to a fixture table. */
function stubAttemptsTable(rows: Row[]) {
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => {
    const decoded = decodeURIComponent(String(url));
    requests.push(decoded);
    const q = new URL(decoded).searchParams;
    let out = rows.filter((r) => {
      if (q.get('user_id') && q.get('user_id') !== `eq.${r.user_id}`) return false;
      if (q.get('status') && q.get('status') !== `eq.${r.status}`) return false;
      const vs = q.get('result->>verification_status');
      if (vs && vs !== `eq.${String(r.result?.verification_status)}`) return false;
      return true;
    });
    if ((q.get('order') ?? '').startsWith('run_date.desc')) out = [...out].sort((a, b) => b.run_date.localeCompare(a.run_date));
    const limit = Number(q.get('limit') ?? out.length);
    const body = out.slice(0, limit).map((r) => ({ run_date: r.run_date, id: 'x' }));
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } as unknown as Response;
  }));
  return requests;
}

const ME = 'user-me';
const row = (run_date: string, status: string, verification_status: string | undefined, user_id = ME): Row => ({
  user_id, run_date, status, result: verification_status === undefined ? null : { verification_status },
});
const days = (n: number, status = 'completed', vs: string | undefined = 'verified') =>
  Array.from({ length: n }, (_, i) => row(`2026-12-${String(i + 1).padStart(2, '0')}`, status, vs));

describe('countVerifiedDailyFritzSetDaysForUser', () => {
  beforeEach(() => { delete process.env.DAILY_FRITZ_MEMORY_STORE; });
  afterEach(() => vi.unstubAllGlobals());

  it('counts five verified completed sets on five distinct dates', async () => {
    stubAttemptsTable(days(5));
    expect(await countVerifiedDailyFritzSetDaysForUser(ME, 5)).toBe(5);
  });

  it('does not count legacy_unverified, abandoned, in-progress or result-less attempts', async () => {
    stubAttemptsTable([
      ...days(1, 'completed', 'legacy_unverified'),
      ...days(1, 'abandoned', 'verified'),
      ...days(1, 'in_progress', 'in_progress'),
      row('2026-12-20', 'completed', undefined),
      row('2026-12-21', 'completed', 'rejected'),
    ]);
    expect(await countVerifiedDailyFritzSetDaysForUser(ME, 5)).toBe(0);
  });

  it('counts two attempts on one run_date once', async () => {
    stubAttemptsTable([row('2026-12-01', 'completed', 'verified'), row('2026-12-01', 'completed', 'verified'), row('2026-12-02', 'completed', 'verified')]);
    expect(await countVerifiedDailyFritzSetDaysForUser(ME, 5)).toBe(2);
  });

  it('caps at the limit and reads a bounded number of rows', async () => {
    const requests = stubAttemptsTable(days(9));
    expect(await countVerifiedDailyFritzSetDaysForUser(ME, 5)).toBe(5);
    expect(requests).toHaveLength(1);
    expect(Number(new URL(requests[0]).searchParams.get('limit'))).toBeLessThanOrEqual(30);
  });

  it('reads only the requested user', async () => {
    stubAttemptsTable([...days(3), row('2026-12-10', 'completed', 'verified', 'someone-else')]);
    expect(await countVerifiedDailyFritzSetDaysForUser(ME, 5)).toBe(3);
  });

  it('counts a verified newcomer warm-up set (verification_status verified, newcomer_ramp true)', async () => {
    stubAttemptsTable([{ user_id: ME, run_date: '2026-12-03', status: 'completed', result: { verification_status: 'verified', newcomer_ramp: true } }]);
    expect(await countVerifiedDailyFritzSetDaysForUser(ME, 5)).toBe(1);
  });
});
