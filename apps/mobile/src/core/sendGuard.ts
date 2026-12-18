/**
 * Synchronous single-flight lock for the Send button. React state (`saving`) only
 * takes effect after a re-render, so two taps in the same tick could both pass it.
 * The lock is taken before any await and released only when the run settles.
 */
export function createSendGuard() {
  let locked = false;
  return {
    get locked() {
      return locked;
    },
    /** Runs `fn` unless a run is in flight. Resolves to `ran: false` when it was skipped. */
    async run<T>(fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }> {
      if (locked) return { ran: false };
      locked = true;
      try {
        return { ran: true, value: await fn() };
      } finally {
        locked = false;
      }
    },
  };
}
