/**
 * Player-facing copy for room join / invite failures.
 *
 * The server answers join and invite failures with developer strings
 * (`Room not found.`, `Room is full (v1 supports 2 players).`) or snake_case
 * codes. Those must never reach a player. This module maps the known ones to a
 * sentence that says what happened and what to do next, and falls back to a
 * safe generic message for anything it does not recognise.
 *
 * Pure and dependency-free so it can be unit-tested directly.
 */

export type JoinErrorContext = {
  /**
   * Where the failure surfaced:
   * - `code`   a code typed by the player (default)
   * - `link`   an invite link opened by the player
   * - `invite` a friend challenge the player tried to accept
   * - `send`   the player's own invite could not be delivered
   * - `spectate` the player tried to watch a live game
   * - `queue`   the player tried to start a Quick Match search
   * - `create`  the player tried to create a private game
   * - `match`   the player was matched but joining the matched room failed
   */
  source?: 'code' | 'link' | 'invite' | 'send' | 'spectate' | 'queue' | 'create' | 'match';
  /** Name of the player who sent the invite (without a leading @). */
  inviterName?: string | null;
};

export type JoinErrorKind =
  | 'not_found'
  | 'full'
  | 'finished'
  | 'not_participant'
  | 'tournament'
  | 'code_required'
  | 'connection'
  | 'unavailable'
  | 'rate_limited'
  | 'auth_required'
  | 'not_spectatable'
  | 'already_queued'
  | 'unknown';

export type JoinErrorDescription = {
  kind: JoinErrorKind;
  message: string;
  /**
   * True when trying the same action again could plausibly succeed (a hiccup),
   * false when the game itself is gone or closed and the player needs a new
   * invite or a new game instead.
   */
  retryable: boolean;
};

function normalise(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : '';
  return text.trim().replace(/\.+$/, '').trim().toLowerCase();
}

/** Exact (normalised) server strings and codes per kind, `|`-separated. */
const CODES: Partial<Record<JoinErrorKind, string>> = {
  not_found: 'room not found|room_not_found|not_found',
  full: 'room_full',
  code_required: 'room code is required|missing_code',
  rate_limited: 'rate_limited',
  auth_required: 'auth_required|not_authenticated|missing_identity|user_mismatch',
  not_spectatable: 'not_spectatable',
  already_queued: 'already_queued',
  finished:
    'match_terminal|match_completed|match_abandoned|snapshot_terminal|snapshot_terminal_state',
  not_participant: 'not_match_participant|guest_reconnect_denied',
  connection: 'connection failed|not connected to server',
  unavailable:
    'room_persistence_unavailable|room_snapshot_uncommitted|room_shell_only|match_sync_failed|queue_unavailable|spectate_failed|server_shutting_down|internal',
};

function classify(key: string): JoinErrorKind {
  if (!key) return 'unknown';
  if (key.startsWith('room is full')) return 'full';
  if (key.startsWith('tournament_')) return 'tournament';
  if (key.includes('timed out') || key.includes('timeout')) return 'connection';
  for (const kind in CODES) {
    if (CODES[kind as JoinErrorKind]!.split('|').includes(key)) return kind as JoinErrorKind;
  }
  return 'unknown';
}

function inviterLabel(name: string | null | undefined): string {
  const trimmed = name?.trim().replace(/^@+/, '');
  return trimmed ? `@${trimmed}` : 'the host';
}

const RATE_LIMITED = 'You are doing that too quickly. Wait a few seconds, then try again.';
const AUTH = 'Your session could not be verified. Sign in again, then try again.';
const CONNECTION = 'Could not reach the game server. Check your connection and try again.';
const PICK = 'Pick another live game.';
const LATER = 'Try again in a moment.';
const NEW_INVITE = 'to send a new invite.';
const HOST_NEW_GAME = 'to start a new game';
const TWO_PLAYERS = 'That game already has two players. Ask';
const FINISHED = 'That match has already finished. Ask';
const WATCH = `That game can’t be watched right now. ${PICK}`;

/**
 * Copy per entry point as `[kinds (space-separated, `*` = anything else), message]`, first match
 * wins. A leading `!` marks a failure that cannot succeed by trying again; `{who}` is the inviter.
 * A source with no match falls through to {@link SHARED}.
 */
type CopyRow = [string, string];
const SOURCE_COPY: Record<string, CopyRow[]> = {
  spectate: [
    ['not_found', `!That game is no longer running, so it can’t be watched. ${PICK}`],
    ['finished', '!That match has already ended. Pick another live game to watch.'],
    ['not_spectatable', `!That game can’t be watched. ${PICK}`],
    ['auth_required', 'Sign in to watch live games, then try again.'],
    ['full not_participant tournament', `!${WATCH}`],
    ['code_required unknown', 'Couldn’t open that game to watch. Try again, or pick another live game.'],
  ],
  queue: [
    ['already_queued', 'You are already searching for a match. Cancel that search first, then search again.'],
    ['auth_required', 'We couldn’t confirm who you are. Sign in again, then search for a match.'],
    ['unavailable', `Quick Match is unavailable right now. ${LATER}`],
    ['connection', CONNECTION],
    ['*', `Could not start a Quick Match search. ${LATER}`],
  ],
  create: [
    [
      'connection',
      'Could not reach the game server, so your private game was not created. Check your connection and try again.',
    ],
    ['auth_required', AUTH],
    ['*', `Could not create a private game. ${LATER}`],
  ],
  match: [
    ['connection unavailable', 'Could not reach your matched game. Check your connection, then search again.'],
    ['*', '!Your matched game is no longer available. Search again to find a new opponent.'],
  ],
  invite: [
    ['not_found', `!That game is no longer open. Ask {who} ${NEW_INVITE}`],
    ['full', `!${TWO_PLAYERS} {who} ${HOST_NEW_GAME} and send a new invite.`],
    ['finished', `!${FINISHED} {who} ${NEW_INVITE}`],
  ],
  link: [
    [
      'not_found',
      '!That invite link is no longer valid because the game has closed. Ask the host for a new link.',
    ],
  ],
  send: [
    [
      'not_found',
      '!Your private game is no longer open, so the invite was not delivered. Create a new private game and invite them again.',
    ],
    ['unknown', 'The invite could not be sent. Try again, or share your invite link instead.'],
  ],
};

const SHARED: CopyRow[] = [
  ['auth_required', AUTH],
  ['not_spectatable already_queued', `!That game can’t be joined this way. Ask the host ${NEW_INVITE}`],
  ['not_found', '!No open game matches that code. Check the code and try again, or ask the host for a new one.'],
  ['full', `!${TWO_PLAYERS} the host ${HOST_NEW_GAME}, or create your own.`],
  ['finished', `!${FINISHED} the host ${HOST_NEW_GAME}.`],
  [
    'not_participant',
    '!This match is reserved for its assigned players. Ask the host for an invite, or start your own game.',
  ],
  [
    'tournament',
    '!This tournament match can no longer be joined from here. Check the tournament page for its status.',
  ],
  ['code_required', 'Enter a room code to join a game.'],
  ['connection', CONNECTION],
  ['unavailable', `The game could not be opened right now. ${LATER}`],
  ['*', 'Could not join that game. Try again, or ask the host to send a new invite.'],
];

function pick(rows: CopyRow[] | undefined, kind: JoinErrorKind): string | undefined {
  return rows?.find(([kinds]) => kinds === '*' || kinds.split(' ').includes(kind))?.[1];
}

export function describeJoinFailure(
  raw: unknown,
  context: JoinErrorContext = {},
): JoinErrorDescription {
  const kind = classify(normalise(raw));
  const source = context.source ?? 'code';
  const copy =
    kind === 'rate_limited'
      ? RATE_LIMITED
      : (pick(SOURCE_COPY[source], kind) ?? pick(SHARED, kind)!);
  const retryable = copy[0] !== '!';
  return {
    kind,
    retryable,
    message: (retryable ? copy : copy.slice(1)).replace('{who}', () => inviterLabel(context.inviterName)),
  };
}

/** String-only convenience over {@link describeJoinFailure}. */
export function describeJoinError(raw: unknown, context: JoinErrorContext = {}): string {
  return describeJoinFailure(raw, context).message;
}
