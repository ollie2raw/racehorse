/**
 * The spectator socket event names, listed once and checked by the compiler against the shared map in
 * `@racehorse/game-core` (`SpectatorClientToServerEvents` / `SpectatorServerToClientEvents`). This is a non-test file
 * on purpose: the server build excludes `*.test.ts`, so an assertion that lived only in a test would never be compiled.
 * The list must equal the map's keys exactly: adding or removing an event in the map without updating this file fails
 * `npm run build --prefix server`. Not imported by runtime code; `spectatorEventContract.test.ts` scans the handlers
 * and the app screens against it.
 */
import type { SpectatorClientToServerEvents, SpectatorServerToClientEvents } from '@racehorse/game-core';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertTrue = <T extends true>(): T | undefined => undefined;

export const SPECTATOR_CLIENT_TO_SERVER_EVENTS = [
  'spectator:list',
  'spectator:join',
  'spectator:leave',
  'daily_fritz:broadcast_start',
  'daily_fritz:broadcast_update',
  'daily_fritz:broadcast_stop',
] as const;
export const SPECTATOR_SERVER_TO_CLIENT_EVENTS = [
  'spectator:session_added',
  'spectator:session_updated',
  'spectator:session_removed',
  'spectator:update',
  'spectator:ended',
  'spectator:count',
] as const;

assertTrue<Equal<(typeof SPECTATOR_CLIENT_TO_SERVER_EVENTS)[number], keyof SpectatorClientToServerEvents>>();
assertTrue<Equal<(typeof SPECTATOR_SERVER_TO_CLIENT_EVENTS)[number], keyof SpectatorServerToClientEvents>>();
