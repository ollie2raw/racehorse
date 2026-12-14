/** Server acks `auth_unavailable` when it could not verify a token right now: retry (max 3), never downgrade to guest. */
type St = { g: number; t?: ReturnType<typeof setTimeout> };
const states = new WeakMap<object, St>();

export function cancelPresenceIdentifyRetry(socket: object | null | undefined): void {
  const st = socket && states.get(socket);
  if (st) { st.g++; clearTimeout(st.t); }
}

/** Send presence:identify; on auth_unavailable retry with the CURRENT identity. A newer send/cancel/disconnect stops it. */
export function sendPresenceIdentify(
  socket: { connected: boolean },
  payload: unknown,
  emit: (s: never, e: string, p: unknown) => Promise<unknown>,
  getCurrent: () => { authToken: string | null } | null,
): void {
  cancelPresenceIdentifyRetry(socket);
  const st = states.get(socket) ?? { g: 0 };
  states.set(socket, st);
  const g = st.g;
  const go = (p: unknown, n: number): void => {
    emit(socket as never, 'presence:identify', p).then((r) => {
      const a = r as { error?: string; retryAfterMs?: number } | null;
      if (st.g !== g || a?.error !== 'auth_unavailable' || n > 2) return;
      st.t = setTimeout(() => {
        const c = getCurrent();
        if (st.g === g && socket.connected && c?.authToken) go(c, n + 1);
      }, Math.min(5000, Math.max(250, a.retryAfterMs ?? 250)) * (1 + Math.random() / 2));
    }, () => {});
  };
  go(payload, 0);
}
