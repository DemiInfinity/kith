// One turn at a time per thread. A turn reads the thread's history, stores the child's message and
// then the reply; two at once in the same thread would interleave them (a reply answering the wrong
// message, or one turn's history missing the other's). Turns in different threads still run side by side.

const tails = new Map<number | string, Promise<void>>();

/** Runs `fn` after every earlier call with the same key has finished (whether it worked or threw). */
export function withThreadLock<T>(key: number | string, fn: () => Promise<T>): Promise<T> {
  const prev = tails.get(key) ?? Promise.resolve();
  const run = prev.then(fn);
  const tail = run.then(() => undefined, () => undefined);
  tails.set(key, tail);
  // Forget the key once nothing is waiting on it, so the map doesn't grow.
  void tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
  return run;
}

/** How many keys are held or queued (for tests). */
export function lockedThreads(): number {
  return tails.size;
}

/** Is any chat turn running or queued right now (in any thread)? */
export function anyTurnPending(): boolean {
  return tails.size > 0;
}
