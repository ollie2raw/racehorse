import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { archivePath, buildSnapshot, mirror, normaliseRepo } from './dailySeedMirror.mjs';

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
    expect(ssh).toContain(`-i '${keyFile}'`);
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
  it('fails closed when the host keys cannot be fetched: no clone, no push, and the key is never even written', async () => {
    const { d, execs, files, logs } = sshDeps({
      fetchJson: async (url: string) => { if (url.endsWith('/meta')) throw new Error('network down'); return { status: 200, body: good }; },
    });
    expect(await mirror(d)).toBe(0);
    expect(execs).toHaveLength(0);
    expect(Object.values(files).some((f) => f.text.includes('BEGIN OPENSSH'))).toBe(false);
    expect(logs.join(' ')).toContain('host keys');
  });
  it('fails closed when meta has no ssh keys', async () => {
    const { d, execs, files } = sshDeps({ fetchJson: async (url: string) => (url.endsWith('/meta') ? { status: 200, body: { ssh_keys: [] } } : { status: 200, body: good }) });
    expect(await mirror(d)).toBe(0);
    expect(execs).toHaveLength(0);
    expect(Object.values(files).some((f) => f.text.includes('BEGIN OPENSSH'))).toBe(false);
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


describe('normaliseRepo', () => {
  it('lowercases a plain owner/name', () => {
    expect(normaliseRepo('Owner/Race-Horse_1.x')).toBe('owner/race-horse_1.x');
  });
  it('rejects .git suffixes, URL forms, extra segments, traversal, whitespace and empty values', () => {
    for (const bad of ['Owner/Racehorse.git', 'owner/repo.GIT', 'https://github.com/x/y', 'git@github.com:x/y', 'x/y/z', '../x', 'x/..', 'x/./y', 'a..b/c', ' x/y', 'x/y ', 'x /y', 'x\ny/z', '', '/y', 'x/', 'x', undefined]) {
      expect(normaliseRepo(bad as string), String(bad)).toBeNull();
    }
  });
});

describe('ARCHIVE_REPO validation in mirror', () => {
  it('pushes nothing on either path for a malformed archive repo, and says why', async () => {
    for (const bad of ['Owner/Racehorse.git', 'https://github.com/x/y', 'x/y/z', '../x']) {
      const ssh = sshDeps({}, { ARCHIVE_REPO: bad });
      expect(await mirror(ssh.d)).toBe(0);
      expect(ssh.execs, bad).toHaveLength(0);
      expect(ssh.logs.join(' ')).toContain('invalid');
      const tokenRun = deps({ env: { SEED_URL: 'u', OUT_FILE: 'out.json', ARCHIVE_REPO: bad, GITHUB_REPOSITORY: 'owner/racehorse', MIRROR_TOKEN: 'TOK' } });
      expect(await mirror(tokenRun.d)).toBe(0);
      expect(tokenRun.puts, bad).toHaveLength(0);
    }
  });
  it('normalises before comparing, so a differently-cased own repo is still refused', async () => {
    const { d, execs } = sshDeps({}, { ARCHIVE_REPO: 'OWNER/Racehorse', GITHUB_REPOSITORY: 'owner/RACEHORSE' });
    expect(await mirror(d)).toBe(0);
    expect(execs).toHaveLength(0);
  });
  it('the token path receives the normalised repo', async () => {
    const { d, puts } = deps({ env: { SEED_URL: 'u', OUT_FILE: 'out.json', ARCHIVE_REPO: 'Owner/Archive', GITHUB_REPOSITORY: 'owner/racehorse', MIRROR_TOKEN: 'TOK' } });
    expect(await mirror(d)).toBe(0);
    expect(puts[0].repo).toBe('owner/archive');
  });
});

describe('git child process hygiene', () => {
  it('passes no key or token variables to git or ssh, and hardens the ssh command', async () => {
    const { d, execs } = sshDeps({}, { MIRROR_TOKEN: 'TOK', SOME_API_KEY: 'k', GH_TOKEN: 't', PATH: '/usr/bin', RUNNER_TEMP: '/runner-temp' });
    expect(await mirror(d)).toBe(0);
    expect(execs.length).toBeGreaterThan(0);
    for (const e of execs) {
      const names = Object.keys(e.opts.env!);
      expect(names.filter((n) => /KEY|TOKEN|SECRET/i.test(n) && n !== 'GIT_SSH_COMMAND')).toEqual([]);
      expect(names).toContain('PATH');
    }
    const ssh = execs[0].opts.env!.GIT_SSH_COMMAND;
    expect(ssh).toContain('-F /dev/null');
    expect(ssh).toContain('BatchMode=yes');
    expect(ssh).toContain("-i '/runner-temp/seed-mirror-x/deploy_key'");
    expect(ssh).toContain("UserKnownHostsFile='/runner-temp/seed-mirror-x/known_hosts'");
  });
  it('writes the key with LF line endings only', async () => {
    const { d, files } = sshDeps({}, { DEPLOY_KEY: FAKE_KEY.replace(/\n/g, '\r\n') });
    expect(await mirror(d)).toBe(0);
    const key = Object.values(files).find((f) => f.text.includes('BEGIN OPENSSH'))!;
    expect(key.text).not.toContain('\r');
    expect(key.text.endsWith('-----END OPENSSH PRIVATE KEY-----\n')).toBe(true);
  });
  it('surfaces a failed push as a scrubbed ::warning:: annotation while still succeeding', async () => {
    const { d, logs } = sshDeps({ exec: (_f: string, args: string[]) => { if (args[0] === 'push') throw new Error(`denied ${FAKE_KEY}`); return ''; } });
    expect(await mirror(d)).toBe(0);
    const warning = logs.find((l) => l.startsWith('::warning::'))!;
    expect(warning).toContain('archive push failed');
    expect(warning).not.toContain('FAKEKEYLINEONE');
  });
});
