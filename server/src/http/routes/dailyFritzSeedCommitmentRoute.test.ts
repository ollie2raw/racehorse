import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Application } from 'express';
import { registerDailyFritzSeedCommitmentRoute } from './dailyFritzSeedCommitmentRoute';

const KEYS = ['DAILY_FRITZ_HMAC_SEED_FROM', 'DAILY_FRITZ_SEED_SECRET', 'NODE_ENV'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; } });
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

function call(now: Date = new Date('2098-03-12T20:00:00Z')): { status: number; body: any } {
  let handler: (req: unknown, res: unknown) => void = () => undefined;
  registerDailyFritzSeedCommitmentRoute({ get: (_p: string, h: typeof handler) => { handler = h; } } as unknown as Application, () => now);
  const out = { status: 200, body: undefined as any };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: unknown) { out.body = body; return res; },
    set() { return res; },
  };
  handler({}, res);
  return out;
}

describe('GET /api/daily-fritz/seed-commitments', () => {
  it('is 404 while the switch is off', () => {
    expect(call().status).toBe(404);
  });

  it('is 503, not a legacy answer, when the switch is on and the secret is missing in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-03-10';
    expect(call().status).toBe(503);
  });

  it('serves commitments, with no seed for a day that has not ended', () => {
    process.env.NODE_ENV = 'test';
    process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-03-01';
    const { status, body } = call();
    expect(body.first_date).toBe('2098-03-01');
    expect(body.commitments.find((e: { date: string }) => e.date === '2098-03-12').seed).toBeNull();
    expect(body.commitments.find((e: { date: string }) => e.date === '2098-03-11').seed).toMatch(/^daily-fritz-v2-/);
    expect(status).toBe(200);
    expect(body.commitments.every((e: { commitment: string }) => /^[0-9a-f]{64}$/.test(e.commitment))).toBe(true);
    expect(body.commitments.some((e: { seed: string | null }) => e.seed === null)).toBe(true);
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});
