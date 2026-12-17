/**
 * socket.io reconnection settings for the live-match socket, kept in one place so the recovery machine's cap and a test
 * that simulates a long server outage use the same numbers.
 *
 * Every failed reconnect attempt is reported as a `connect_error`, and the recovery machine counts each one, so the
 * machine's transport cap must be at least `reconnectionAttempts`. Nominal retry window for N attempts with the delays
 * below is about 7 s + 5 s x (N - 3): 17 s at 5 attempts, 192 s at 40 (socket.io jitters each delay by +/-50%).
 */
export const SOCKET_RECONNECT_OPTIONS = {
  reconnection: true,
  reconnectionAttempts: 40,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
} as const;
