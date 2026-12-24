/**
 * Contract: the spectator socket event names written in the server handlers and in the app's screens are exactly the
 * events declared in the shared map (`SpectatorClientToServerEvents` / `SpectatorServerToClientEvents` in
 * `@racehorse/game-core`). The type-level half (spectatorEventNames.ts, checked by the server build) fails to compile when an event is added to or removed from
 * the shared map without updating it; the source scan half fails when a handler or emitter uses a name the map lacks, or
 * the map declares an event nobody wires. Static text only; no runtime behaviour is exercised or changed.
 */
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { SPECTATOR_CLIENT_TO_SERVER_EVENTS as CLIENT_TO_SERVER, SPECTATOR_SERVER_TO_CLIENT_EVENTS as SERVER_TO_CLIENT } from './spectatorEventNames';

const repo = path.resolve(__dirname, '../../..');
const read = (rel: string) => readFileSync(path.join(repo, rel), 'utf8');
// Single, double or backtick quotes. A name built from a variable or template is not seen (the file list below is fixed too).
const EVENT_LITERAL = /['"`]((?:spectator|daily_fritz):[a-z_]+)['"`]/g;
function literals(source: string): Set<string> {
  return new Set([...source.matchAll(EVENT_LITERAL)].map((m) => m[1]));
}

describe('spectator socket events: shared map vs wired code', () => {
  const serverSource = read('server/src/spectator/spectatorRegistry.ts');
  const serverNames = literals(serverSource);
  const appNames = new Set([
    ...literals(read('client/src/live/LiveNowScreen.tsx')),
    ...literals(read('client/src/dailyFritz/DailyFritzBroadcastControl.tsx')),
  ]);
  const declared = new Set<string>([...CLIENT_TO_SERVER, ...SERVER_TO_CLIENT]);

  it('every event name used by the server handlers is declared in the shared map', () => {
    expect([...serverNames].filter((n) => !declared.has(n))).toEqual([]);
  });
  it('every event name used by the app is declared in the shared map', () => {
    expect([...appNames].filter((n) => !declared.has(n))).toEqual([]);
  });
  it('every declared client-to-server event has a server handler', () => {
    for (const name of CLIENT_TO_SERVER) expect(serverSource).toMatch(new RegExp(`socket\\.on\\(\\s*['"\`]${name}['"\`]`));
  });
  it('every declared server-to-client event is emitted by the server', () => {
    for (const name of SERVER_TO_CLIENT) expect(serverSource).toMatch(new RegExp(`emit\\(\\s*['"\`]${name}['"\`]`));
  });
});
