import { describe, expect, it } from 'vitest';
import { describeJoinError, describeJoinFailure } from './joinErrorCopy';

/** Every string the server (server/src/rooms.ts, roomSocketAttach.ts, friend invite handlers) can send. */
const KNOWN_SERVER_STRINGS = [
  'Room not found.',
  'Room is full (v1 supports 2 players).',
  'room_not_found',
  'room_full',
];

const SOURCES = ['code', 'link', 'invite', 'send'] as const;

function variants(raw: string): string[] {
  const noDot = raw.replace(/\.$/, '');
  return [
    raw,
    noDot,
    raw.toUpperCase(),
    raw.toLowerCase(),
    `  ${raw}  `,
    `Error: ${raw}`,
    `Join failed: ${noDot}.`,
  ];
}

function assertPlayerSafe(message: string) {
  expect(message.trim().length).toBeGreaterThan(10);
  expect(message).not.toMatch(/\bv1\b/i);
  expect(message).not.toMatch(/Room is full \(/i);
  expect(message).not.toMatch(/room not found/i);
  expect(message).not.toMatch(/\b[a-z]+_[a-z_]+\b/); // no snake_case codes
  expect(message).not.toMatch(/\bat \S+:\d+|stack|undefined|\[object|TypeError|Error:|ECONN|\{|\}/i);
  expect(message.length).toBeLessThan(240);
  // ends like a sentence a person would read
  expect(message).toMatch(/[.!?]$/);
}

/** A next action: tells the player something they can do. */
const NEXT_ACTION = /\b(try|ask|check|create|start|enter|share|send|invite|wait|retry|again)\b/i;

describe('describeJoinError: known server strings', () => {
  for (const raw of KNOWN_SERVER_STRINGS) {
    for (const source of SOURCES) {
      it(`${JSON.stringify(raw)} (${source}) maps to player-safe copy with a next action`, () => {
        for (const v of variants(raw)) {
          const msg = describeJoinError(v, { source, inviterName: 'alice' });
          assertPlayerSafe(msg);
          expect(msg).toMatch(NEXT_ACTION);
        }
      });
    }
  }

  it('room not found and room full are distinguishable from each other', () => {
    const a = describeJoinError('Room not found.', { source: 'code' });
    const b = describeJoinError('Room is full (v1 supports 2 players).', { source: 'code' });
    expect(a).not.toBe(b);
  });

  it('wrapped in surrounding text still maps (Error objects and prefixed strings)', () => {
    const wrapped = describeJoinError(new Error('Room is full (v1 supports 2 players).'));
    assertPlayerSafe(wrapped);
    const generic = describeJoinError('definitely-unknown');
    expect(wrapped).not.toBe(generic);
  });

  it('names the inviter for an invite the player tried to accept', () => {
    const msg = describeJoinError('Room not found.', { source: 'invite', inviterName: 'alice' });
    expect(msg).toContain('alice');
    expect(msg).not.toContain('@@');
  });

  it('does not render a broken name when the inviter is missing', () => {
    for (const inviterName of [undefined, null, '', '  ']) {
      const msg = describeJoinError('Room not found.', { source: 'invite', inviterName });
      assertPlayerSafe(msg);
      expect(msg).not.toMatch(/undefined|null|@\s|@$/);
    }
  });
});

describe('describeJoinError: unknown input falls back safely', () => {
  const junk: unknown[] = [
    undefined,
    null,
    '',
    '   ',
    0,
    42,
    {},
    [],
    { error: 'Room not found.' },
    'TypeError: Cannot read properties of undefined (reading \'x\')\n    at foo (bar.js:1:2)',
    'ERR_INTERNAL_THING',
    '<html>502 Bad Gateway</html>',
  ];
  it.each(junk.map((j) => [JSON.stringify(j) ?? String(j), j] as const))('%s', (_label, input) => {
    const msg = describeJoinError(input);
    assertPlayerSafe(msg);
    expect(msg).toMatch(NEXT_ACTION);
    expect(msg).not.toMatch(/Cannot read|bar\.js|502|ERR_INTERNAL|html/i);
  });

  it('never echoes unrecognised server text back to the player', () => {
    const msg = describeJoinError('Some brand new server explanation 12345.');
    expect(msg).not.toContain('brand new');
    expect(msg).not.toContain('12345');
  });
});

describe('describeJoinFailure: retryability drives the recovery action', () => {
  it('a missing or full room is not retryable (the card should close)', () => {
    for (const raw of ['Room not found.', 'Room is full (v1 supports 2 players).', 'room_not_found']) {
      expect(describeJoinFailure(raw, { source: 'invite' }).retryable).toBe(false);
    }
  });

  it('an unrecognised failure is retryable (the card must stay so the player can try again)', () => {
    expect(describeJoinFailure('Connection timed out', { source: 'invite' }).retryable).toBe(true);
    expect(describeJoinFailure(undefined, { source: 'invite' }).retryable).toBe(true);
  });
});

describe('describeJoinFailure: reserved, unavailable and tournament codes', () => {
  const RESERVED = 'This match is reserved for its assigned players. Ask the host for an invite, or start your own game.';

  it.each(['not_match_participant', 'guest_reconnect_denied', 'NOT_MATCH_PARTICIPANT', 'guest_reconnect_denied.'])(
    '%s is non-retryable and says the match is reserved',
    (raw) => {
      for (const source of SOURCES) {
        const d = describeJoinFailure(raw, { source, inviterName: 'alice' });
        expect(d.retryable).toBe(false);
        expect(d.message).toBe(RESERVED);
      }
    },
  );

  it('room_shell_only is retryable and uses the "could not be opened" copy, not the reserved copy', () => {
    const d = describeJoinFailure('room_shell_only', { source: 'invite' });
    expect(d.retryable).toBe(true);
    expect(d.message).not.toBe(RESERVED);
    expect(d.message).toMatch(/try again/i);
    assertPlayerSafe(d.message);
  });

  it.each(['tournament_forfeit_pending', 'tournament_match_closed', 'TOURNAMENT_X'])(
    '%s is a non-retryable tournament failure that points to the tournament page',
    (raw) => {
      const d = describeJoinFailure(raw, { source: 'invite' });
      expect(d.kind).toBe('tournament');
      expect(d.retryable).toBe(false);
      expect(d.message).toMatch(/tournament page/i);
      assertPlayerSafe(d.message);
      expect(d.message).not.toMatch(/forfeit|pending/i);
    },
  );
});

describe('describeJoinError: spectate, queue, create and matched-room sources', () => {
  /** Every code the server can put in these acks (registerRoomSpectateHandlers.ts, matchmaking/index.ts, index.ts rate limiter). */
  const SPECTATE_CODES = [
    'missing_code',
    'auth_required',
    'not_found',
    'match_abandoned',
    'not_spectatable',
    'spectate_failed',
    'rate_limited',
    'no_socket',
    'not_connected',
    'room:spectate timed out after 8000ms',
    'server_shutting_down',
  ];
  const QUEUE_CODES = [
    'missing_identity',
    'not_authenticated',
    'user_mismatch',
    'already_queued',
    'queue_unavailable',
    'synthetic_forbidden',
    'internal',
    'rate_limited',
    'server_shutting_down',
  ];

  it.each(SPECTATE_CODES)('spectate %s is player-safe and names a next action', (code) => {
    const msg = describeJoinError(code, { source: 'spectate' });
    assertPlayerSafe(msg);
    // Spectating has one extra valid next step: pick a different live game.
    expect(msg).toMatch(new RegExp(`${NEXT_ACTION.source}|\\bpick\\b`, 'i'));
    expect(msg).not.toContain('8000');
  });

  it.each(QUEUE_CODES)('queue %s is player-safe and names a next action', (code) => {
    const msg = describeJoinError(code, { source: 'queue' });
    assertPlayerSafe(msg);
    expect(msg).toMatch(NEXT_ACTION);
  });

  it('spectate distinguishes a game that ended from one that cannot be watched', () => {
    const gone = describeJoinError('not_found', { source: 'spectate' });
    const ended = describeJoinError('match_abandoned', { source: 'spectate' });
    const closed = describeJoinError('not_spectatable', { source: 'spectate' });
    expect(new Set([gone, ended, closed]).size).toBe(3);
    expect(describeJoinError('auth_required', { source: 'spectate' })).toMatch(/sign in/i);
    for (const m of [gone, ended, closed]) expect(m).toMatch(/another|pick/i);
  });

  it('already_queued tells the player to cancel the current search', () => {
    expect(describeJoinError('already_queued', { source: 'queue' })).toMatch(/cancel/i);
  });

  it('queue_unavailable keeps the generic, non-moderation copy', () => {
    const msg = describeJoinError('queue_unavailable', { source: 'queue' });
    expect(msg).toMatch(/try again/i);
    expect(msg).not.toMatch(/block/i);
  });

  it('rate_limited asks the player to wait, for every source', () => {
    for (const source of ['code', 'link', 'invite', 'send', 'spectate', 'queue', 'create', 'match'] as const) {
      const msg = describeJoinError('rate_limited', { source });
      assertPlayerSafe(msg);
      expect(msg).toMatch(/wait|moment|few seconds/i);
    }
  });

  it('create failures say the private game was not created and what to do', () => {
    for (const raw of ['Unable to create room.', 'room:create timed out after 8000ms', undefined, 'whatever_code']) {
      const msg = describeJoinError(raw, { source: 'create' });
      assertPlayerSafe(msg);
      expect(msg).toMatch(/private game|create/i);
      expect(msg).not.toMatch(/8000|whatever/);
    }
  });

  it('a matched-room join that fails tells the player to search again', () => {
    for (const raw of ['Room full', 'Room not found.', 'room_full', undefined, 'match_terminal']) {
      const msg = describeJoinError(raw, { source: 'match' });
      assertPlayerSafe(msg);
      expect(msg).toMatch(/search again|new opponent|find/i);
    }
  });

  it('every source, fed junk, stays player-safe', () => {
    for (const source of ['spectate', 'queue', 'create', 'match'] as const) {
      for (const junk of [undefined, null, '', {}, 'ERR_THING', 'Cannot read properties of undefined']) {
        assertPlayerSafe(describeJoinError(junk, { source }));
      }
    }
  });
});

describe('describeJoinFailure: spectate/queue-only codes seen from other sources', () => {
  it.each(['not_spectatable', 'already_queued'])('%s outside its own flow is non-retryable with a next step', (code) => {
    for (const source of ['code', 'link', 'invite'] as const) {
      const d = describeJoinFailure(code, { source, inviterName: 'alice' });
      expect(d.retryable).toBe(false);
      assertPlayerSafe(d.message);
      expect(d.message).toMatch(NEXT_ACTION);
    }
  });
});
