/**
 * A new player report sends one rate-limited Sentry message so the owner learns of it without polling the table. The message
 * carries the report id and the category and nothing else about the people involved.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { supabaseFetchMock, requireAuthMock, captureMessage, clearScope } = vi.hoisted(() => ({
  supabaseFetchMock: vi.fn(),
  requireAuthMock: vi.fn(),
  captureMessage: vi.fn(),
  clearScope: vi.fn(),
}));

vi.mock('@sentry/node', () => ({
  captureMessage,
  withIsolationScope: (fn: (scope: { clear: () => void }) => unknown) => fn({ clear: clearScope }),
}));
vi.mock('../supabaseUtils', async () => {
  const actual = await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils');
  return { ...actual, supabaseFetch: supabaseFetchMock };
});
vi.mock('../social/socialAuth', async () => {
  const actual = await vi.importActual<typeof import('../social/socialAuth')>('../social/socialAuth');
  return { ...actual, requireAuth: requireAuthMock };
});

import type { Router } from 'express';
import { registerModerationRoutes } from './routes';
import { resetAlertThrottleForTests, ALERT_RESEND_INTERVAL_MS } from '../scheduledTournament/tournamentAlerts';

type Handler = (req: unknown, res: unknown) => unknown | Promise<unknown>;
const routes = new Map<string, Handler>();
registerModerationRoutes({
  get(path: string, h: Handler) { routes.set(`GET ${path}`, h); },
  post(path: string, h: Handler) { routes.set(`POST ${path}`, h); },
  delete(path: string, h: Handler) { routes.set(`DELETE ${path}`, h); },
} as unknown as Router);

async function report(category: string) {
  let status = 200;
  const res = { status(c: number) { status = c; return res; }, json() { return res; } };
  await routes.get('POST /reports')!({ headers: {}, params: {}, query: {}, body: { reportedUserId: THEM, category, source: 'profile' } }, res);
  return status;
}

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
let nextId = 1;

/** The report insert answers with the new row (representation) or with nothing when the duplicate was ignored. */
function stubDb(opts: { duplicate?: boolean } = {}) {
  supabaseFetchMock.mockImplementation(async (path: string, init?: { method?: string }) => {
    const method = init?.method ?? 'GET';
    if (path.startsWith('/rest/v1/profiles')) return [{ id: THEM }];
    if (path.startsWith('/rest/v1/user_reports') && method === 'GET') return [];
    if (path.startsWith('/rest/v1/user_reports') && method === 'POST') return opts.duplicate ? [] : [{ id: `report-${nextId++}` }];
    return undefined;
  });
}

beforeEach(() => {
  supabaseFetchMock.mockReset();
  requireAuthMock.mockReset();
  requireAuthMock.mockResolvedValue(ME);
  captureMessage.mockReset();
  clearScope.mockReset();
  resetAlertThrottleForTests();
  nextId = 1;
});

describe('new report alert', () => {
  it('sends one Sentry message for a new report: the report id and the category, nothing about the people', async () => {
    stubDb();
    expect(await report('harassment')).toBe(200);
    expect(captureMessage).toHaveBeenCalledTimes(1);
    const [message, options] = captureMessage.mock.calls[0]!;
    expect(message).toBe('[moderation] new player report');
    expect(options.level).toBe('warning');
    expect(options.tags).toEqual({ moderation_alert: 'new_report', category: 'harassment' });
    expect(options.extra).toEqual({ reportId: 'report-1' });
    expect(options.fingerprint).toEqual(['user-report', 'report-1']); // one Sentry issue per report, so an alert rule on new issues emails each one
    const everything = JSON.stringify([message, options]);
    expect(everything).not.toContain(ME);
    expect(everything).not.toContain(THEM);
    expect(everything).not.toMatch(/reporter|reported|username|email|source/i);
  });

  it('captures in a cleared scope, so no request data, address or user is attached', async () => {
    stubDb();
    await report('cheating');
    expect(clearScope).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the report was a duplicate that the database ignored', async () => {
    stubDb({ duplicate: true });
    expect(await report('harassment')).toBe(200);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('each report is its own Sentry issue (so a new-issue alert rule fires for every message that is sent)', async () => {
    stubDb();
    await report('harassment');
    await report('cheating');
    const prints = captureMessage.mock.calls.map(([, o]) => JSON.stringify(o.fingerprint));
    expect(new Set(prints).size).toBe(2);
  });

  it('is rate limited per category: a second report of the same category within the window is not sent, another category is', async () => {
    stubDb();
    await report('harassment');
    await report('harassment');
    await report('harassment');
    expect(captureMessage).toHaveBeenCalledTimes(1);
    await report('cheating');
    expect(captureMessage).toHaveBeenCalledTimes(2);
  });

  it('sends again once the window has passed', async () => {
    stubDb();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);
    await report('other');
    now.mockReturnValue(1_000_000 + ALERT_RESEND_INTERVAL_MS + 1);
    await report('other');
    now.mockRestore();
    expect(captureMessage).toHaveBeenCalledTimes(2);
  });

  it('never fails the report when the alert itself throws', async () => {
    stubDb();
    captureMessage.mockImplementation(() => { throw new Error('sentry down'); });
    expect(await report('harassment')).toBe(200);
  });
});
