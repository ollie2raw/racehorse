/** Fixed loopback ports for the multiplayer playtest suite (kept away from the normal e2e ports 3001/5173). */
export const GAME_PORT = 3391;
export const STUB_PORT = 3392;
export const SUPERVISOR_PORT = 3393;
export const CLIENT_PORT = 5391;
/** Read-only in-process server probe (serverProbe.mts), loopback only. */
export const PROBE_PORT = 3394;
export const GAME_URL = `http://127.0.0.1:${GAME_PORT}`;
export const STUB_URL = `http://127.0.0.1:${STUB_PORT}`;
export const SUPERVISOR_URL = `http://127.0.0.1:${SUPERVISOR_PORT}`;
export const CLIENT_URL = `http://localhost:${CLIENT_PORT}`;
