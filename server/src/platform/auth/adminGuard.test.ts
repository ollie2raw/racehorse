import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { infoMock, warnMock } = vi.hoisted(() => ({ infoMock: vi.fn(), warnMock: vi.fn() }));
vi.mock('../../logger', () => ({ childLogger: () => ({ info: infoMock, warn: warnMock, error: vi.fn(), debug: vi.fn() }) }));

import { authorizeAdmin, resetAdminGuardWarningsForTests, mintAdminConfirmToken, verifyAdminConfirmToken } from './adminGuard';
import { constantTimeEqualSecret } from './adminSecret';

const SECRET = 'correct-horse-battery-staple';
const STEPUP = 'step-up-secret-0123456789abcdef0123';
const NOW = Date.UTC(2031, 0, 1, 12, 0, 0);

type Headers = Record<string, string | undefined>;
function call(headers: Headers, spec: Parameters<typeof authorizeAdmin>[2]) {
  let status = 200;
  let payload: unknown;
  const finish: Array<() => void> = [];
  const res = {
    statusCode: 200,
    status(c: number) { status = c; res.statusCode = c; return res; },
    json(v: unknown) { payload = v; return res; },
    on(ev: string, fn: () => void) { if (ev === 'finish') finish.push(fn); return res; },
  };
  const req = { get: (n: string) => headers[n.toLowerCase()] };
  const ok = authorizeAdmin(req as never, res as never, spec, NOW / 1000);
  return { ok, status, payload, finish: () => finish.forEach((f) => f()) };
}
const lines = () => JSON.stringify([...infoMock.mock.calls, ...warnMock.mock.calls]);

describe('admin guard', () => {
  beforeEach(() => {
    infoMock.mockReset(); warnMock.mockReset(); resetAdminGuardWarningsForTests();
    process.env.ADMIN_SECRET = SECRET;
    process.env.ADMIN_STEPUP_SECRET = STEPUP;
    delete process.env.ADMIN_STEPUP_MODE;
    delete process.env.ADMIN_AUDIT_ENABLED;
  });
  afterEach(() => { delete process.env.ADMIN_SECRET; delete process.env.ADMIN_STEPUP_SECRET; delete process.env.ADMIN_STEPUP_MODE; });

  it('accepts only the dedicated secret header: a user bearer token, a query key or a body field never open an admin route', () => {
    const r = call({ authorization: 'Bearer eyJhbGciOi.user.token', 'x-api-key': SECRET }, { action: 'ops.status' });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(401);
  });

  it('answers with the status the route already used when the secret is wrong or absent, and says nothing about why', () => {
    expect(call({}, { action: 'ops.status' }).status).toBe(401);
    const r = call({ 'x-admin-secret': 'nope' }, { action: 'daily.generate', deniedStatus: 403 });
    expect(r.status).toBe(403);
    expect(r.payload).toEqual({ error: 'Forbidden' });
  });

  it('denies everyone when no admin secret is configured', () => {
    delete process.env.ADMIN_SECRET;
    expect(call({ 'x-admin-secret': '' }, { action: 'ops.status' }).ok).toBe(false);
    expect(call({ 'x-admin-secret': 'anything' }, { action: 'ops.status' }).ok).toBe(false);
  });

  it('compares secrets of different lengths without an early length exit (digests are compared)', () => {
    expect(constantTimeEqualSecret('short', SECRET)).toBe(false);
    expect(constantTimeEqualSecret(`${SECRET}x`, SECRET)).toBe(false);
    expect(constantTimeEqualSecret(SECRET, SECRET)).toBe(true);
    expect(constantTimeEqualSecret(` ${SECRET} `, SECRET)).toBe(true);
    expect(constantTimeEqualSecret('', '')).toBe(false);
  });

  it('writes one audit line per attempt with who/what/target/outcome, never the secret, and hashes a sensitive target', () => {
    call({ 'x-admin-secret': 'wrong-guess-value' }, { action: 'ranking.process', target: 'user-uuid-123', sensitiveTarget: true });
    const ok = call({ 'x-admin-secret': SECRET }, { action: 'ranking.process', target: 'user-uuid-123', sensitiveTarget: true });
    ok.finish();
    const text = lines();
    expect(text).toContain('admin_action');
    expect(text).toContain('ranking.process');
    expect(text).toContain('denied_secret');
    expect(text).toContain('authorized');
    expect(text).toContain('completed');
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('wrong-guess-value');
    expect(text).not.toContain('user-uuid-123');
  });

  describe('step-up for destructive actions', () => {
    const spec = { action: 'cutover.quiesce', target: 'on', destructive: true } as const;

    it('verifies a token bound to action, target and expiry', () => {
      const token = mintAdminConfirmToken('cutover.quiesce', 'on', 300, STEPUP, NOW / 1000);
      expect(verifyAdminConfirmToken(token, 'cutover.quiesce', 'on', STEPUP, NOW / 1000)).toBe(true);
      expect(verifyAdminConfirmToken(token, 'cutover.quiesce', 'off', STEPUP, NOW / 1000)).toBe(false);
      expect(verifyAdminConfirmToken(token, 'ranking.process', 'on', STEPUP, NOW / 1000)).toBe(false);
      expect(verifyAdminConfirmToken(token, 'cutover.quiesce', 'on', `${STEPUP}x`, NOW / 1000)).toBe(false);
      expect(verifyAdminConfirmToken(token, 'cutover.quiesce', 'on', STEPUP, NOW / 1000 + 301)).toBe(false);
      expect(verifyAdminConfirmToken(undefined, 'cutover.quiesce', 'on', STEPUP, NOW / 1000)).toBe(false);
      expect(verifyAdminConfirmToken('garbage', 'cutover.quiesce', 'on', STEPUP, NOW / 1000)).toBe(false);
    });

    it('refuses a token that is valid for much longer than the maximum window', () => {
      const token = mintAdminConfirmToken('cutover.quiesce', 'on', 24 * 3600, STEPUP, NOW / 1000);
      expect(verifyAdminConfirmToken(token, 'cutover.quiesce', 'on', STEPUP, NOW / 1000)).toBe(false);
    });

    it('enforce: the secret alone is refused with 403, a good token is accepted', () => {
      process.env.ADMIN_STEPUP_MODE = 'enforce';
      const bare = call({ 'x-admin-secret': SECRET }, spec);
      expect(bare.ok).toBe(false);
      expect(bare.status).toBe(403);
      expect(bare.payload).toEqual({ error: 'confirmation_required' });
      const token = mintAdminConfirmToken('cutover.quiesce', 'on', 300, STEPUP, NOW / 1000);
      expect(call({ 'x-admin-secret': SECRET, 'x-admin-confirm': token }, spec).ok).toBe(true);
    });

    it('enforce without a step-up secret configured fails closed', () => {
      process.env.ADMIN_STEPUP_MODE = 'enforce';
      delete process.env.ADMIN_STEPUP_SECRET;
      expect(call({ 'x-admin-secret': SECRET }, spec).status).toBe(403);
    });

    it('treats a step-up secret shorter than 32 characters as not configured: enforce refuses even a token signed with it', () => {
      process.env.ADMIN_STEPUP_MODE = 'enforce';
      const short = 'too-short-secret';
      process.env.ADMIN_STEPUP_SECRET = short;
      const token = mintAdminConfirmToken('cutover.quiesce', 'on', 300, short, NOW / 1000);
      expect(call({ 'x-admin-secret': SECRET, 'x-admin-confirm': token }, spec).status).toBe(403);
    });

    it('treats a step-up secret equal to ADMIN_SECRET as not configured', () => {
      process.env.ADMIN_STEPUP_MODE = 'enforce';
      const same = 'a-long-enough-admin-secret-0123456789abcdef';
      process.env.ADMIN_SECRET = same;
      process.env.ADMIN_STEPUP_SECRET = same;
      const token = mintAdminConfirmToken('cutover.quiesce', 'on', 300, same, NOW / 1000);
      expect(call({ 'x-admin-secret': same, 'x-admin-confirm': token }, spec).status).toBe(403);
    });

    it('observe logs one warning for an unusable secret, not one per request', () => {
      process.env.ADMIN_STEPUP_SECRET = 'short';
      call({ 'x-admin-secret': SECRET }, spec);
      call({ 'x-admin-secret': SECRET }, spec);
      expect(warnMock.mock.calls.filter((c) => JSON.stringify(c).includes('admin_stepup_secret_unusable'))).toHaveLength(1);
    });

    it('does not ask for a token on a read-only action even in enforce', () => {
      process.env.ADMIN_STEPUP_MODE = 'enforce';
      expect(call({ 'x-admin-secret': SECRET }, { action: 'cutover.status' }).ok).toBe(true);
    });

    it('observe (default): proceeds without a token and logs that enforcement would have refused', () => {
      const r = call({ 'x-admin-secret': SECRET }, spec);
      expect(r.ok).toBe(true);
      expect(lines()).toContain('stepup_would_refuse');
    });

    it('off: no step-up lines at all', () => {
      process.env.ADMIN_STEPUP_MODE = 'off';
      expect(call({ 'x-admin-secret': SECRET }, spec).ok).toBe(true);
      expect(lines()).not.toContain('stepup');
    });
  });
});
