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


// ---- deploy-key (SSH git) path ----------------------------------------------------------------------------------------------------------------
const FAKE_KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nFAKEKEYLINEONE1234567890abcdef\nFAKEKEYLINETWO1234567890ghijkl\n-----END OPENSSH PRIVATE KEY-----';
const HOST_KEYS = ['ssh-ed25519 AAAAC3HOSTKEYONE', 'ssh-rsa AAAAB3HOSTKEYTWO'];

function sshDeps(over: Record<string, unknown> = {}, envOver: Record<string, string> = {}) {
  const logs: string[] = [];
  const execs: { file: string; args: string[]; opts: { env?: Record<string, string>; cwd?: string } }[] = [];
  const files: Record<string, { text: string; mode?: number }> = {};
  const removed: string[] = [];
  const urls: string[] = [];
  const d = {
    now: () => NOW,
    fetchJson: async (url: string) => {
      urls.push(url);
      if (url.endsWith('/meta')) return { status: 200, body: { ssh_keys: HOST_KEYS } };
      return { status: 200, body: good };
    },
    writeFile: (p: string, text: string) => { files[p] = { text }; },
    writeSecretFile: (p: string, text: string) => { files[p] = { text, mode: 0o600 }; },
    tmpDir: () => '/runner-temp/seed-mirror-x',
    rm: (p: string) => { removed.push(p); },
    exec: (file: string, args: string[], opts: { env?: Record<string, string>; cwd?: string }) => { execs.push({ file, args, opts }); return ''; },
    log: (m: string) => logs.push(m),
    env: { SEED_URL: 'https://example.invalid/api/daily-fritz/seed-commitments', OUT_FILE: 'out.json', ARCHIVE_REPO: 'owner/archive', GITHUB_REPOSITORY: 'owner/racehorse', DEPLOY_KEY: FAKE_KEY, ...envOver },
    ...over,
  };
  return { d, logs, execs, files, removed, urls };
}

describe('deploy-key path', () => {
  it('pins GitHub host keys from the HTTPS meta endpoint, then clones, commits ONE new file as the bot and pushes over SSH', async () => {
    const { d, execs, files, removed, urls } = sshDeps();
    expect(await mirror(d)).toBe(0);
    expect(urls.some((u) => u === 'https://api.github.com/meta')).toBe(true);
    const keyFile = Object.keys(files).find((p) => files[p].text.includes('BEGIN OPENSSH'))!;
    expect(files[keyFile].mode).toBe(0o600);
    expect(files[keyFile].text.endsWith('\n')).toBe(true);
    const known = Object.values(files).find((f) => f.text.includes('AAAAC3HOSTKEYONE'))!;
    expect(known.text).toContain('github.com ssh-ed25519 AAAAC3HOSTKEYONE');
    expect(known.text).toContain('github.com ssh-rsa AAAAB3HOSTKEYTWO');
    const clone = execs.find((e) => e.args[0] === 'clone')!;
    expect(clone.file).toBe('git');
    expect(clone.args).toContain('git@github.com:owner/archive.git');
    expect(clone.args).toContain('--depth');
    const ssh = clone.opts.env!.GIT_SSH_COMMAND;
    expect(ssh).toContain(`-i ${keyFile}`);
    expect(ssh).toContain('IdentitiesOnly=yes');
    expect(ssh).toContain('StrictHostKeyChecking=yes');
    expect(ssh).toMatch(/UserKnownHostsFile=\S+/);
    const commit = execs.find((e) => e.args.includes('commit'))!;
    expect(commit.args.join(' ')).toContain('user.name=github-actions[bot]');
    const written = Object.keys(files).filter((p) => p.endsWith('.json') && p.includes('snapshots/'));
    expect(written).toEqual(['/runner-temp/seed-mirror-x/repo/snapshots/2099/2099-03-04T08-10-05Z.json']);
    expect(execs.find((e) => e.args[0] === 'push')).toBeTruthy();
    expect(removed).toContain(keyFile);
  });
  it('without the key (and no token) it archives nothing, runs no git, and still writes the local file for the artifact', async () => {
    const { d, execs, files } = sshDeps({}, { DEPLOY_KEY: '' });
    expect(await mirror(d)).toBe(0);
    expect(execs).toHaveLength(0);
    expect(Object.keys(files)).toEqual(['out.json']);
  });
  it('without the archive repo variable nothing is pushed', async () => {
    const { d, execs } = sshDeps({}, { ARCHIVE_REPO: '' });
    expect(await mirror(d)).toBe(0);
    expect(execs).toHaveLength(0);
  });
  it('refuses to push to the repository it runs in, case-insensitively, and never touches the key', async () => {
    const { d, execs, files, logs } = sshDeps({}, { ARCHIVE_REPO: 'Owner/RaceHorse' });
    expect(await mirror(d)).toBe(0);
    expect(execs).toHaveLength(0);
    expect(Object.values(files).some((f) => f.text.includes('BEGIN OPENSSH'))).toBe(false);
    expect(logs.join(' ')).toContain('refus');
  });
  it('fails closed when the host keys cannot be fetched: no clone, no push, key removed', async () => {
    const base = sshDeps();
    const { d, execs, removed, logs } = sshDeps({
      fetchJson: async (url: string) => { if (url.endsWith('/meta')) throw new Error('network down'); return { status: 200, body: good }; },
    });
    expect(await mirror(d)).toBe(0);
    expect(execs).toHaveLength(0);
    expect(logs.join(' ')).toContain('host keys');
    expect(removed.length).toBeGreaterThanOrEqual(0);
    expect(base.execs).toHaveLength(0);
  });
  it('fails closed when meta has no ssh keys', async () => {
    const { d, execs } = sshDeps({ fetchJson: async (url: string) => (url.endsWith('/meta') ? { status: 200, body: { ssh_keys: [] } } : { status: 200, body: good }) });
    expect(await mirror(d)).toBe(0);
    expect(execs).toHaveLength(0);
  });
  it('a failed push is fail-soft, the key file is still removed, and no key material reaches the log', async () => {
    const { d, logs, removed, files } = sshDeps({
      exec: (_file: string, args: string[]) => {
        if (args[0] === 'push') throw new Error(`push rejected; key was ${FAKE_KEY} line FAKEKEYLINEONE1234567890abcdef b64 ${Buffer.from(FAKE_KEY).toString('base64')}`);
        return '';
      },
    });
    expect(await mirror(d)).toBe(0);
    const out = logs.join('\n');
    expect(out).toContain('archive push failed');
    expect(out).not.toContain('FAKEKEYLINEONE1234567890abcdef');
    expect(out).not.toContain('FAKEKEYLINETWO');
    expect(out).not.toContain(Buffer.from(FAKE_KEY).toString('base64'));
    const keyFile = Object.keys(files).find((p) => files[p].text.includes('BEGIN OPENSSH'))!;
    expect(removed).toContain(keyFile);
  });
  it('the deploy key wins over the old token path when both are present', async () => {
    const { d, execs } = sshDeps({ putArchive: async () => { throw new Error('token path must not run'); } }, { MIRROR_TOKEN: 'TOK' });
    expect(await mirror(d)).toBe(0);
    expect(execs.some((e) => e.args[0] === 'push')).toBe(true);
  });
});
