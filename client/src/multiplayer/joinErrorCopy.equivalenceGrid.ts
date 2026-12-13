/** Input grid for joinErrorCopy.equivalence.test.ts (test-only; not imported by app code). */
export const EQUIV_RAW_INPUTS: unknown[] = [
  undefined, null, '', 'x', 'Room not found.', 'ROOM IS FULL (v1)', new Error('Connection timed out'),
  'a timeout b', 'tournament_x', 'room code is required', 'missing_code', 'rate_limited', 'auth_required',
  'not_authenticated', 'missing_identity', 'user_mismatch', 'not_spectatable', 'already_queued',
  'match_terminal', 'match_completed', 'match_abandoned', 'snapshot_terminal', 'snapshot_terminal_state',
  'not_match_participant', 'guest_reconnect_denied', 'connection failed', 'not connected to server',
  'room_persistence_unavailable', 'room_snapshot_uncommitted', 'room_shell_only', 'match_sync_failed',
  'queue_unavailable', 'spectate_failed', 'server_shutting_down', 'internal', 'room_not_found', 'not_found',
  'room_full', 'room not found..', 'stale_response', 'timed out', 'Room is full (v1 supports 2 players).',
  42, {}, 'room_not_found ', '  Internal.  ', 'Error: room_full', 'tournament_',
];
export const EQUIV_SOURCES = [undefined, 'code', 'link', 'invite', 'send', 'spectate', 'queue', 'create', 'match'] as const;
export const EQUIV_NAMES = [undefined, null, '', 'bob', '@@bob', '$&x'] as const;
