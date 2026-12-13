/**
 * Calls `tick` every `everyMs`, one pass at a time: while a pass runs, the next is skipped,
 * not queued behind it. A pass that throws (a provider down, the database closing as the
 * worker stops) goes to `onError` and the next one runs: nothing here can end the process.
 * `stop()` ends it; a pass in flight finishes or fails on its own.
 */
export function ticker(
  tick: () => Promise<unknown>,
  everyMs: number,
  onError: (err: unknown) => void,
): { stop(): void } {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } catch (err) {
      onError(err);
    } finally {
      running = false;
    }
  }, everyMs);
  return { stop: () => clearInterval(timer) };
}
