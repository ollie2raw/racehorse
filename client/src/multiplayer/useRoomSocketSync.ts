import { prefersReducedMotion } from '../ui/motion';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { GameState, Tile } from '../types';
import { wrapSocketHandler } from './socketGuards';
import { describeJoinError } from './joinErrorCopy';
import {
  getSocketEpisodeProjectionGate,
  getSocketEpisodeSequence,
  registerNormalizedSocketRouter,
  registerRawSocketEventHandler,
  type EpisodeStampedPayload,
  type RawSocketHandler,
  type SocketEpisodeProjectionGate,
} from './socketEventBus';
import { logger } from '../utils/logger';
import { recordIngressStaleEpisodeDrop } from './mpTelemetry';
import { drawAudit } from './drawAudit';
import { isMpDebugEnabled } from './mpPerf';
import type { RoomEventMeta, StateUpdatePayload } from './protocol';
import {
  createMultiplayerRoomSyncScope,
  type MultiplayerRoomSyncScope,
  type MultiplayerRoomSyncScopeSource,
} from './multiplayerRoomSyncScope';
import {
  applyProjectionSessionRefs,
  applySpectateProjection,
  applyStateUpdateProjection,
  logSequenceRegressionDrop,
} from './projection/applyProjectionResult';
import {
  nextEpisodeSequenceCursor,
  shouldDropClosedEpisodeProjection,
  shouldDropStaleEpisodeStateUpdate,
  shouldDropStaleProjectionCommit,
  shouldDropTransportReplayProjection,
} from './projection/projectionGates';
import { projectStateSpectate } from './projection/projectStateSpectate';
import { projectStateUpdate } from './projection/projectStateUpdate';
import { SOCKET_EVENTS } from './socketEventRegistry';
import { recordTournamentClock, recordTournamentClockFromStateUpdate } from '../tournament/tournamentMatchClock';
import { clearIdleWarning, recordIdleWarning } from '../match/idleWarningStore';
import { opponentDisconnectCopy } from './opponentDisconnectCopy';
import { handleOpponentReconnected, handleOpponentReconnectTimeout } from './opponentDisconnectEvents';
import {
  dispatchSessionEvents,
  sessionEventsFromProjectionRefs,
} from './sessionProjectionBridge';
import { selectJoinedRoomCode, selectMatchStarted } from './session/sessionStateMachine';

export type { StateUpdatePayload } from './protocol';
export type { AbandonedMatchNotice } from './multiplayerRoomSyncScope';

export {
  nextEpisodeSequenceCursor,
  shouldDropClosedEpisodeProjection,
  shouldDropPreProjectionStateReplay,
  shouldDropStaleEpisodeStateUpdate,
  shouldDropStaleProjectionCommit,
  shouldDropTransportReplayProjection,
  STATE_REPLAY_SILENT_DROP_GAP,
} from './projection/projectionGates';

/** Draw-only presentation timings, reduced to 65% of their original duration. */
const FORCED_DRAW_STAGGER_MS = 325;
const FORCED_DRAW_FLY_MS = 1170;

export type UseRoomSocketSyncParams = MultiplayerRoomSyncScopeSource;

type HandTileTarget = HTMLDivElement | HTMLButtonElement | null;

export function useRoomSocketSync(inputParams: UseRoomSocketSyncParams) {
  const scopeRef = useRef<MultiplayerRoomSyncScope>(null!);
  useLayoutEffect(() => {
    scopeRef.current = createMultiplayerRoomSyncScope(inputParams);
  });

  const currentEpisodeSequenceRef = useRef(0);
  const currentEpisodeRef = useRef<SocketEpisodeProjectionGate>({ id: 0, isClosed: false });
  const currentCommitRef = useRef<symbol | null>(null);

  useEffect(() => {
    const scope = scopeRef.current;

    const recover = () => {
      void scope.recovery.fetchGameState('handler_error');
    };
    const drawAnimationStepTimers: Array<ReturnType<typeof setTimeout>> = [];

    const clearPendingDrawAnimationTimers = () => {
      while (drawAnimationStepTimers.length > 0) {
        const timer = drawAnimationStepTimers.pop();
        if (timer) clearTimeout(timer);
      }
    };

    const onFriendInviteError = wrapSocketHandler('friend:invite:error', () => {
      scope.ui.showToast(describeJoinError('room_not_found', { source: 'send' }), 4500);
    });

    const onRoomUpdate = wrapSocketHandler(
      'room:update',
      (payload: { players?: unknown }) => {
        const parsedPlayers = scope.ui.normalizeRoomPlayers(payload?.players);
        scope.room.roomPlayersRef.current = parsedPlayers;
        scope.ui.setPlayers(parsedPlayers);

        // If a matchmaking room was waiting for an opponent to join,
        // trigger the ready signal now that the roster has updated.
        if (parsedPlayers.length >= 2) {
          scope.session.trySchedulePlayerReadyRef.current();
        }
      },
    );

    const onRoomRequestReady = wrapSocketHandler(
      'room:request_ready',
      (payload: { roomCode?: string }) => {
        const activeRoom = selectJoinedRoomCode(scope.session.sessionRef.current);
        if (!activeRoom || selectMatchStarted(scope.session.sessionRef.current)) return;
        const requestedCode =
          typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
        if (requestedCode && requestedCode !== activeRoom.trim().toUpperCase()) return;
        scope.session.dispatchSession({ type: 'ROOM_REQUEST_READY' });
        void scope.session.schedulePlayerReadyRef.current();
      },
    );

    const applyAuthoritativeStateUpdate = (
      payload: StateUpdatePayload & { episodeSequence?: number; transportId?: string },
    ) => {
      const commitId = Symbol('projection-commit');
      currentCommitRef.current = commitId;

      currentEpisodeRef.current = getSocketEpisodeProjectionGate();
      if (
        shouldDropClosedEpisodeProjection(
          currentEpisodeRef.current,
          payload.episodeSequence,
        )
      ) {
        recordIngressStaleEpisodeDrop({ gate: 'closed_episode' });
        return;
      }

      if (
        shouldDropStaleEpisodeStateUpdate(
          currentEpisodeSequenceRef.current,
          payload.episodeSequence,
          getSocketEpisodeSequence(),
        )
      ) {
        recordIngressStaleEpisodeDrop({ gate: 'stale_episode' });
        return;
      }
      currentEpisodeSequenceRef.current = nextEpisodeSequenceCursor(
        currentEpisodeSequenceRef.current,
        payload.episodeSequence,
        getSocketEpisodeSequence(),
      );

      const transportId =
        typeof payload.transportId === 'string' && payload.transportId.trim()
          ? payload.transportId.trim()
          : undefined;
      if (shouldDropTransportReplayProjection(transportId)) {
        return;
      }

      if (scope.recovery.rematchAwaitingStateRef.current) {
        scope.recovery.resetClientGameSession();
        scope.recovery.rematchAwaitingStateRef.current = false;
      }

      const maxSeqWatermarkBeforeMeta = scope.room.maxSequenceRef.current;
      scope.ui.applyRoomEventMeta(payload?.eventMeta);

      const projectionStart =
        isMpDebugEnabled() && typeof performance !== 'undefined' ? performance.now() : null;
      const projection = projectStateUpdate({
        payload,
        maxSequenceWatermark: scope.room.maxSequenceRef.current,
        maxSequenceWatermarkBeforeMeta: maxSeqWatermarkBeforeMeta,
        youId: scope.dom.youRef.current,
        joinedRoom: selectJoinedRoomCode(scope.session.sessionRef.current),
      });
      const projectionMs =
        projectionStart != null && typeof performance !== 'undefined'
          ? performance.now() - projectionStart
          : undefined;

      if (projection.kind === 'drop') {
        if (projection.fetchReason) {
          if (projection.reason === 'sequence_regression') {
            logSequenceRegressionDrop(
              payload?.state?.sequence,
              scope.room.maxSequenceRef.current,
            );
          }
          void scope.recovery.fetchGameState(projection.fetchReason);
        }
        return;
      }

      // Scheduled-tournament rooms carry the server's turn clock on every state.
      recordTournamentClockFromStateUpdate(selectJoinedRoomCode(scope.session.sessionRef.current), payload);
      clearIdleWarning();

      dispatchSessionEvents(
        scope.session.dispatchSession,
        sessionEventsFromProjectionRefs(
          projection.result.sessionRefs,
          projection.result.nextState,
        ),
      );
      applyProjectionSessionRefs(scope, projection.result.sessionRefs);

      if (shouldDropStaleProjectionCommit(currentCommitRef.current, commitId)) {
        return;
      }

      applyStateUpdateProjection(scope, projection.result, {
        commitId,
        currentCommitRef,
        transportId,
        projectionMs,
      });
    };

    scope.recovery.resyncFlushRef.current = () => {
      const buffered = scope.recovery.resyncBufferedUpdateRef.current;
      if (!buffered) return;
      scope.recovery.resyncBufferedUpdateRef.current = null;
      applyAuthoritativeStateUpdate(buffered);
    };

    const handleStateUpdate = wrapSocketHandler(
      'state:update',
      (payload: EpisodeStampedPayload<StateUpdatePayload>) => {
        if (scope.recovery.resyncInFlightRef.current) {
          scope.recovery.resyncBufferedUpdateRef.current = payload;
          return;
        }
        applyAuthoritativeStateUpdate(payload);
      },
      { recoverOnError: recover },
    );

    const onStateSpectate = wrapSocketHandler(
      'state:spectate',
      (payload: { state?: GameState | null; eventMeta?: RoomEventMeta }) => {
        scope.session.dispatchSession({
          type: 'STATE_UPDATE_LIFECYCLE',
          seatedClear: true,
        });
        scope.ui.applyRoomEventMeta(payload?.eventMeta);

        const projection = projectStateSpectate({
          payload,
          maxSequenceWatermark: scope.room.maxSequenceRef.current,
          youId: scope.dom.youRef.current,
          joinedRoom: selectJoinedRoomCode(scope.session.sessionRef.current),
        });

        if (projection.kind === 'drop') {
          if (projection.fetchReason) {
            if (projection.reason === 'sequence_regression') {
              logSequenceRegressionDrop(
                payload?.state?.sequence,
                scope.room.maxSequenceRef.current,
              );
            }
            void scope.recovery.fetchGameState(projection.fetchReason);
          }
          return;
        }

        dispatchSessionEvents(
          scope.session.dispatchSession,
          sessionEventsFromProjectionRefs(projection.result.sessionRefs, projection.result.nextState),
        );
        applyProjectionSessionRefs(scope, projection.result.sessionRefs);
        applySpectateProjection(scope, projection.result);
      },
      { recoverOnError: recover },
    );

    let lastForcedDrawAnimationSequence = -1;

    const onDrawAnimation = wrapSocketHandler(
      'game:draw_animation',
      (payload: {
        playerId: string;
        sequence: number;
        mode: 'forced_draw';
        drawChainId?: number;
        steps: Array<{
          tile: Tile | null;
          boneyardCount: number;
          drawerHandCount: number;
        }>;
        final: {
          drewCount: number;
          stoppedReason: 'playable' | 'locked_pass' | 'locked_no_pass';
          canPlayNow: boolean;
          handOver: boolean;
          gameOver: boolean;
        };
      }) => {
        if (!payload || payload.mode !== 'forced_draw' || !Array.isArray(payload.steps) || payload.steps.length === 0) {
          return;
        }

        if (scope.dom.stateRef.current?.handOver || scope.dom.stateRef.current?.gameOver) {
          clearPendingDrawAnimationTimers();
          scope.ui.setFlyingTiles([]);
          return;
        }

        const chainId = payload.drawChainId ?? payload.sequence;
        if (chainId === lastForcedDrawAnimationSequence) {
          drawAudit('animation-start', {
            requestId: chainId,
            actor: payload.playerId,
            drawnCount: payload.steps.length,
            source: 'deduped',
          });
          return;
        }
        lastForcedDrawAnimationSequence = chainId;

        const animationStartedAt = Date.now();
        drawAudit('animation-start', {
          requestId: chainId,
          actor: payload.playerId,
          drawnCount: payload.steps.length,
          source: 'game:draw_animation',
        });

        try {
          clearPendingDrawAnimationTimers();
          if (scope.dom.drawSequenceTimeoutRef.current) {
            clearTimeout(scope.dom.drawSequenceTimeoutRef.current);
            scope.dom.drawSequenceTimeoutRef.current = null;
          }

          const ownForcedDraw = payload.playerId === scope.dom.youRef.current;
          scope.ui.setDrawSequenceActiveBoth(true);
          scope.ui.setDrawStepActorId(payload.playerId);

          if (ownForcedDraw) {
            if (!scope.dom.pendingForcedHandRevealRef.current) {
              const youId = scope.dom.youRef.current;
              const fullHand = scope.dom.stateRef.current?.players[youId]?.hand ?? [];
              const stagedHand = fullHand.slice(
                0,
                Math.max(0, fullHand.length - payload.steps.length),
              );
              scope.dom.pendingForcedHandRevealRef.current = {
                sequence: payload.sequence,
                fullHand: fullHand.map((tile) => ({ low: tile.low, high: tile.high })),
              };
              scope.ui.setDrawStepMyHand(stagedHand);
              if (payload.steps[0]) {
                scope.ui.setBoneyardDisplayCount(
                  payload.steps[0].boneyardCount + payload.steps.length,
                );
              }
            }
          } else {
            scope.ui.setDrawStepMyHand(null);
            scope.dom.pendingForcedHandRevealRef.current = null;
            const opponentId = payload.playerId;
            const finalCount =
              scope.dom.stateRef.current?.handCounts?.[opponentId] ??
              scope.dom.stateRef.current?.players[opponentId]?.hand?.length ??
              0;
            scope.ui.setDrawStepOpponentHandCount(Math.max(0, finalCount - payload.steps.length));
            if (payload.steps[0]) {
              scope.ui.setBoneyardDisplayCount(
                payload.steps[0].boneyardCount + payload.steps.length,
              );
            }
          }

          const chainDurationMs =
            payload.steps.length * FORCED_DRAW_STAGGER_MS + FORCED_DRAW_FLY_MS;

          payload.steps.forEach((step, index) => {
            const stepTimer = window.setTimeout(() => {
              try {
                if (scope.dom.stateRef.current?.handOver || scope.dom.stateRef.current?.gameOver) {
                  clearPendingDrawAnimationTimers();
                  scope.ui.setFlyingTiles([]);
                  scope.ui.setDrawSequenceActiveBoth(false);
                  return;
                }
                scope.ui.playDrawSound(scope.session.isMutedRef.current);
                scope.ui.setBoneyardDisplayCount(step.boneyardCount);

                if (!scope.dom.boneyardRef.current) return;

                const from = scope.dom.boneyardRef.current.getBoundingClientRect();
                const isMe = payload.playerId === scope.dom.youRef.current;
                const targetEl: HandTileTarget = isMe
                  ? scope.dom.handAreaRef.current
                  : scope.dom.opponentPillRef.current;
                if (targetEl && !prefersReducedMotion()) {
                  const to = targetEl.getBoundingClientRect();
                  const id = ++scope.dom.flyingTileIdRef.current;
                  scope.ui.setFlyingTiles((prev) => [
                    ...prev,
                    {
                      x: from.left + from.width / 2,
                      y: from.top + from.height / 2,
                      toX: to.left + to.width / 2,
                      toY: to.top + to.height / 2,
                      id,
                    },
                  ]);
                  const removalTimer = window.setTimeout(() => {
                    scope.ui.setFlyingTiles((prev) => prev.filter((tile) => tile.id !== id));
                  }, FORCED_DRAW_FLY_MS);
                  drawAnimationStepTimers.push(removalTimer);
                }

                if (!isMe) {
                  scope.ui.setDrawStepOpponentHandCount(step.drawerHandCount);
                } else if (step.tile) {
                  const drawnTile = { low: step.tile.low, high: step.tile.high };
                  scope.ui.setDrawStepMyHand((prev) => {
                    const base = prev ?? [];
                    if (base.some((tile) => scope.ui.tileEquals(tile, drawnTile))) {
                      return base;
                    }
                    const nextHand = [...base, drawnTile];
                    if (nextHand.length > 0) {
                      scope.ui.setDrawPulseIndex(nextHand.length - 1);
                      const pulseClear = window.setTimeout(
                        () => scope.ui.setDrawPulseIndex(null),
                        360,
                      );
                      drawAnimationStepTimers.push(pulseClear);
                    }
                    return nextHand;
                  });
                }
              } catch (error) {
                logger.error('useRoomSocketSync.ts', error, { message: '[socket:game:draw_animation] step error' });
                clearPendingDrawAnimationTimers();
                scope.ui.setDrawSequenceActiveBoth(false);
                scope.ui.setDrawStepMyHand(null);
                scope.ui.setDrawStepActorId(null);
                scope.ui.setDrawStepOpponentHandCount(null);
                scope.ui.setBoneyardDisplayCount(null);
                scope.ui.setFlyingTiles([]);
              }
            }, index * FORCED_DRAW_STAGGER_MS);
            drawAnimationStepTimers.push(stepTimer);
          });

          scope.dom.drawSequenceTimeoutRef.current = setTimeout(() => {
            drawAudit('animation-end', {
              requestId: chainId,
              ms: Date.now() - animationStartedAt,
            });
            clearPendingDrawAnimationTimers();
            scope.ui.setDrawStepMyHand(null);
            scope.dom.pendingForcedHandRevealRef.current = null;
            scope.ui.setDrawStepActorId(null);
            scope.ui.setDrawStepOpponentHandCount(null);
            scope.ui.setBoneyardDisplayCount(null);
            scope.ui.setFlyingTiles([]);
            scope.ui.setDrawSequenceActiveBoth(false);
          }, chainDurationMs);
        } catch (error) {
          logger.error('useRoomSocketSync.ts', error, { message: '[socket:game:draw_animation] setup error' });
          clearPendingDrawAnimationTimers();
          if (scope.dom.drawSequenceTimeoutRef.current) {
            clearTimeout(scope.dom.drawSequenceTimeoutRef.current);
            scope.dom.drawSequenceTimeoutRef.current = null;
          }
          scope.ui.setDrawSequenceActiveBoth(false);
          scope.ui.setDrawStepMyHand(null);
          scope.ui.setDrawStepActorId(null);
          scope.ui.setDrawStepOpponentHandCount(null);
          scope.ui.setBoneyardDisplayCount(null);
          scope.ui.setFlyingTiles([]);
        }
      },
    );

    const onPlayerDisconnected = wrapSocketHandler(
      'player:disconnected',
      (payload: { playerId?: string; graceMs?: number | null; policy?: string }) => {
        if (!payload?.playerId || payload.playerId === scope.dom.youRef.current) return;
        scope.ui.setOpponentDisconnected(true);
        scope.ui.setOpponentDisconnectMessage(opponentDisconnectCopy(payload));
        scope.ui.showToast('Opponent disconnected.', 2500);
      },
    );

    const onTournamentClock = wrapSocketHandler(
      'tournament:clock',
      (payload: { roomCode?: string; tournamentClock?: unknown; serverNow?: string }) => {
        const joined = selectJoinedRoomCode(scope.session.sessionRef.current);
        if (!payload?.roomCode || !joined || payload.roomCode.trim().toUpperCase() !== joined.trim().toUpperCase()) return;
        recordTournamentClock(joined, payload.tournamentClock ?? null, payload.serverNow);
      },
    );

    const onIdleWarning = wrapSocketHandler('idle:warning', (p: { playerId?: string; forfeitInMs?: number }) => {
      if (p?.playerId === scope.dom.youRef.current && typeof p?.forfeitInMs === 'number') recordIdleWarning(p.playerId, p.forfeitInMs);
    });

    const onPlayerReconnected = wrapSocketHandler('player:reconnected', (payload?: { playerId?: string }) => {
      handleOpponentReconnected(payload, scope.dom.youRef.current, scope.ui);
    });

    const onPlayerReconnectTimeout = wrapSocketHandler('player:reconnect_timeout', (payload?: { playerId?: string }) => {
      handleOpponentReconnectTimeout(payload, scope.dom.youRef.current, scope.ui);
    });

    const onPlayerDisconnectStall = wrapSocketHandler(
      'player:disconnect_stall',
      (payload: { playerId?: string; phase?: 'retry' | 'paused'; message?: string }) => {
        if (!payload?.playerId || payload.playerId === scope.dom.youRef.current) return;
        scope.ui.setOpponentDisconnected(true);
        const message =
          typeof payload.message === 'string' && payload.message.trim().length > 0
            ? payload.message
            : payload.phase === 'paused'
              ? "We're having technical issues saving this match. The game is paused — hang tight."
              : "Opponent still disconnected. Auto-move couldn't be saved — waiting for server recovery…";
        scope.ui.setOpponentDisconnectMessage(message);
        if (payload.phase === 'paused') {
          scope.ui.showToast(message, 4500);
        }
      },
    );

    const onMatchResultPersistFailed = wrapSocketHandler(
      'match:result_persist_failed',
      (payload: { message?: string }) => {
        const message =
          typeof payload?.message === 'string' && payload.message.trim().length > 0
            ? payload.message
            : "Match finished, but the result couldn't be saved. Ratings may not update.";
        scope.ui.showToast(message, 5000);
      },
    );

    const unregisterNormalized = registerNormalizedSocketRouter({
      stateUpdate: handleStateUpdate,
    });

    const asRawHandler = (handler: (...args: never[]) => void): RawSocketHandler =>
      handler as RawSocketHandler;

    const unregisterRaw = [
      registerRawSocketEventHandler(SOCKET_EVENTS.FRIEND_INVITE_ERROR, asRawHandler(onFriendInviteError)),
      registerRawSocketEventHandler(SOCKET_EVENTS.ROOM_UPDATE, asRawHandler(onRoomUpdate)),
      registerRawSocketEventHandler(SOCKET_EVENTS.ROOM_REQUEST_READY, asRawHandler(onRoomRequestReady)),
      registerRawSocketEventHandler(SOCKET_EVENTS.STATE_SPECTATE, asRawHandler(onStateSpectate)),
      registerRawSocketEventHandler(SOCKET_EVENTS.GAME_DRAW_ANIMATION, asRawHandler(onDrawAnimation)),
      registerRawSocketEventHandler(SOCKET_EVENTS.PLAYER_DISCONNECTED, asRawHandler(onPlayerDisconnected)),
      registerRawSocketEventHandler(SOCKET_EVENTS.PLAYER_RECONNECTED, asRawHandler(onPlayerReconnected)),
      registerRawSocketEventHandler(SOCKET_EVENTS.TOURNAMENT_CLOCK, asRawHandler(onTournamentClock)),
      registerRawSocketEventHandler(SOCKET_EVENTS.IDLE_WARNING, asRawHandler(onIdleWarning)),
      registerRawSocketEventHandler(SOCKET_EVENTS.PLAYER_RECONNECT_TIMEOUT, asRawHandler(onPlayerReconnectTimeout)),
      registerRawSocketEventHandler(SOCKET_EVENTS.PLAYER_DISCONNECT_STALL, asRawHandler(onPlayerDisconnectStall)),
      registerRawSocketEventHandler(
        SOCKET_EVENTS.MATCH_RESULT_PERSIST_FAILED,
        asRawHandler(onMatchResultPersistFailed),
      ),
    ];

    return () => {
      scope.recovery.resyncFlushRef.current = null;
      unregisterNormalized();
      for (const unregister of unregisterRaw) {
        unregister();
      }
      clearPendingDrawAnimationTimers();
      if (scope.dom.drawSequenceTimeoutRef.current) {
        clearTimeout(scope.dom.drawSequenceTimeoutRef.current);
        scope.dom.drawSequenceTimeoutRef.current = null;
      }
    };
  }, [inputParams]);
}
