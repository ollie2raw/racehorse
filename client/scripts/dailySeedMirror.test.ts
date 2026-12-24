import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { archivePath, buildSnapshot, mirror } from './dailySeedMirror.mjs';

const NOW = new Date('2099-03-04T08:10:05Z');
const good = { ok: true, scheme: 'hmac-sha256-v1', first_date: '2099-03-01', commitments: [{ date: '2099-03-04', commitment: 'ab', seed: null }] };

function deps(over: Record<string, unknown> = {}) {
  const logs: string[] = [];
  const written: Record<string, string> = {};
  const puts: { repo: string; path: string; token: string; content: string }[] = [];
  return {
    logs, written, puts,
    d: {
      now: () => NOW,
      fetchJson: async () => ({ status: 200, body: good }),
      writeFile: (p: string, text: string) => { written[p] = text; },
      putArchive: async (args: { repo: string; path: string; token: string; content: string }) => { puts.push(args); },
      log: (m: string) => logs.push(m),
      env: { SEED_URL: 'https://example.invalid/api/daily-fritz/seed-commitments', OUT_FILE: 'out.json', ARCHIVE_REPO: 'owner/archive', GITHUB_REPOSITORY: 'owner/racehorse', MIRROR_TOKEN: 'SECRET-TOKEN-VALUE' },
      ...over,
    },
  };
}

describe('archivePath', () => {
  it('is one new file per run, named by the UTC timestamp, so a run can never overwrite an earlier one', () => {
    expect(archivePath(NOW)).toBe('snapshots/2099/2099-03-04T08-10-05Z.json');
  });
});

describe('buildSnapshot', () => {
  it('records when and from where the list was read, with the answer unchanged', () => {
    const snap = JSON.parse(buildSnapshot({ now: NOW, url: 'u', status: 200, body: good }));
    expect(snap).toEqual({ fetched_at: '2099-03-04T08:10:05.000Z', source: 'u', http_status: 200, response: good });
  });
});

describe('mirror', () => {
  it('archives a good answer to the archive repo and writes the local file', async () => {
    const { d, puts, written } = deps();
    expect(await mirror(d)).toBe(0);
    expect(Object.keys(written)).toEqual(['out.json']);
    expect(puts).toHaveLength(1);
    expect(puts[0].repo).toBe('owner/archive');
    expect(puts[0].path).toBe('snapshots/2099/2099-03-04T08-10-05Z.json');
  });
  it('does nothing and succeeds when the endpoint is not live yet (404 before cutover)', async () => {
    const { d, puts, written, logs } = deps({ fetchJson: async () => ({ status: 404, body: { error: 'Not available.' } }) });
    expect(await mirror(d)).toBe(0);
    expect(puts).toHaveLength(0);
    expect(Object.keys(written)).toHaveLength(0);
    expect(logs.join(' ')).toContain('not live');
  });
  it('does not archive a server error, a network failure or a body that is not the commitments list', async () => {
    for (const fetchJson of [async () => ({ status: 503, body: {} }), async () => { throw new Error('timeout'); }, async () => ({ status: 200, body: { ok: true } }), async () => ({ status: 200, body: '<html>' })]) {
      const { d, puts, written } = deps({ fetchJson });
      expect(await mirror(d)).toBe(0);
      expect(puts).toHaveLength(0);
      expect(Object.keys(written)).toHaveLength(0);
    }
  });
  it('without the token or the archive repo it still writes the local file (for the artifact) and pushes nothing', async () => {
    for (const env of [{ MIRROR_TOKEN: '' }, { ARCHIVE_REPO: '' }]) {
      const base = deps();
      const { d, puts, written } = deps({ env: { ...base.d.env, ...env } });
      expect(await mirror(d)).toBe(0);
      expect(puts).toHaveLength(0);
      expect(Object.keys(written)).toEqual(['out.json']);
    }
  });
  it('refuses to push to the repository the workflow runs in', async () => {
    const base = deps();
    const { d, puts, logs } = deps({ env: { ...base.d.env, ARCHIVE_REPO: 'owner/racehorse' } });
    expect(await mirror(d)).toBe(0);
    expect(puts).toHaveLength(0);
    expect(logs.join(' ')).toContain('refus');
  });
  it('fails soft when the archive push throws, and never prints the token', async () => {
    const { d, logs } = deps({ putArchive: async () => { throw new Error('boom SECRET-TOKEN-VALUE'); } });
    expect(await mirror(d)).toBe(0);
    expect(logs.join('\n')).not.toContain('SECRET-TOKEN-VALUE');
    expect(logs.join(' ')).toContain('archive push failed');
  });
});
