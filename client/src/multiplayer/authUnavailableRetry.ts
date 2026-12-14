/** Server acks `auth_unavailable` when it could not verify a token right now: retry (max 3), never downgrade to guest. */
let gen = 0;

/** One connection socket at a time: any newer send or cancel invalidates the pending retry (its timer then no-ops). */
export function cancelPresenceIdentifyRetry(): void {
  gen++;
}

/** Send presence:identify; on auth_unavailable retry with the CURRENT identity. */
export function sendPresenceIdentify(
  socket: { connected: boolean },
  payload: unknown,
  emit: (s: never, e: string, p: unknown) => Promise<unknown>,
  getCurrent: () => { authToken: string | null } | null,
): void {
  cancelPresenceIdentifyRetry();
  const g = gen;
  const go = (p: unknown, n: number): void => {
    emit(socket as never, 'presence:identify', p).then((r) => {
      const a = r as { error?: string; retryAfterMs?: number } | null;
      if (g !== gen || a?.error !== 'auth_unavailable' || n > 2) return;
      setTimeout(() => {
        const c = getCurrent();
        if (g === gen && socket.connected && c?.authToken) go(c, n + 1);
      }, Math.min(5000, Math.max(250, a.retryAfterMs || 0)) * (1 + Math.random() / 2));
    }, () => {});
  };
  go(payload, 0);
}
