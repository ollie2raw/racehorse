// ─── Spectator wire DTOs (types only) ──────────────────────────
// Single source of truth for the spectator socket payload shapes. The app imports them through
// `@racehorse/match-protocol` (which re-exports these), the server imports them from here, so the two
// cannot declare divergent copies. This file has no runtime exports: nothing here changes behaviour.

export type SpectatorSessionKind = 'multiplayer_match' | 'daily_fritz';
export type SpectatorStatus = 'waiting' | 'active' | 'paused' | 'completed' | 'ended';
export type SpectatorParticipantSummary = {
  userId: string | null;
  displayName: string;
  avatarUrl: string | null;
  score: number;
  handCount: number;
  connectionStatus?: 'connected' | 'reconnecting' | 'disconnected';
};
export type SpectatorMoveFeedEntry = {
  id: string;
  sequence: number;
  timestamp: string;
  participantName: string | null;
  kind: 'played' | 'drew' | 'passed' | 'hand_ended' | 'score_awarded' | 'completed' | 'broadcast_started' | 'broadcast_ended';
  tile?: { low: number; high: number };
  position?: string;
  message: string;
};
export type SpectatorPublicResult = { winnerDisplayName: string | null; finalScores: number[]; reason: string };
export type SpectatorPublicSnapshot = {
  schemaVersion: 1;
  sessionId: string;
  kind: SpectatorSessionKind;
  sequence: number;
  status: SpectatorStatus;
  board: unknown;
  participants: SpectatorParticipantSummary[];
  activeParticipantIndex: number | null;
  consecutivePasses: number;
  boneyardCount: number;
  handNumber: number;
  publicMoveFeed: SpectatorMoveFeedEntry[];
  spectatorCount: number;
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
  result: SpectatorPublicResult | null;
};
export type SpectatorSessionSummary = Pick<
  SpectatorPublicSnapshot,
  'sessionId' | 'kind' | 'status' | 'sequence' | 'participants' | 'handNumber' | 'spectatorCount' | 'startedAt' | 'updatedAt' | 'completedAt'
>;
export type SpectatorListRequest = { kind?: SpectatorSessionKind | 'all'; limit?: number };
export type SpectatorJoinRequest = { sessionId: string };
/** Acknowledgement envelope the spectator handlers answer with. */
export type SpectatorListAck = { ok: boolean; sessions?: SpectatorSessionSummary[]; error?: string };
export type SpectatorJoinAck = { ok: boolean; snapshot?: SpectatorPublicSnapshot; error?: string };

/** Client to server spectator events: event name to its request payload. */
export interface SpectatorClientToServerEvents {
  'spectator:list': SpectatorListRequest;
  'spectator:join': SpectatorJoinRequest;
  'spectator:leave': SpectatorJoinRequest;
  'daily_fritz:broadcast_start': { runId: string; snapshot: SpectatorPublicSnapshot };
  'daily_fritz:broadcast_update': { sessionId: string; snapshot: SpectatorPublicSnapshot };
  'daily_fritz:broadcast_stop': { sessionId: string };
}
/** Server to client spectator events: event name to its payload. */
export interface SpectatorServerToClientEvents {
  'spectator:session_added': SpectatorSessionSummary;
  'spectator:session_updated': SpectatorSessionSummary;
  'spectator:session_removed': { sessionId: string };
  'spectator:update': SpectatorPublicSnapshot;
  'spectator:ended': SpectatorPublicSnapshot;
  'spectator:count': { sessionId: string; count: number };
}
