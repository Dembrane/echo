/**
 * Stopping the API inside the time the platform gives: what AI calls cost is saved first,
 * then the requests in flight and the audit log get what is left. No step can hold up the
 * ones after it.
 */

/** The platform ends the process this long after asking it to stop. */
export const PLATFORM_GRACE_MS = 10_000;

/** The most each step may take, together less than the grace. */
export const SHUTDOWN_MS = {
  usage: 1_500,
  drain: 3_000,
  audit: 3_000,
  /** The usage of the requests that finished while the others ran. */
  last: 500,
  close: 1_000,
} as const;

export interface ShutdownSteps {
  /** Stops taking requests at once; settles when those in flight are answered. */
  drain(): Promise<unknown>;
  /** Writes the AI usage records held in memory. */
  usage(): Promise<unknown>;
  /** Writes the audit entries still waiting, within `limitMs`, and logs the rest. */
  audit(limitMs: number): Promise<unknown>;
  close(): Promise<unknown>;
}

export async function shutDown(
  steps: ShutdownSteps,
  logger: { warn(fields: object, message: string): void },
  ms: Readonly<Record<keyof typeof SHUTDOWN_MS, number>> = SHUTDOWN_MS,
): Promise<void> {
  const within = async (step: keyof typeof SHUTDOWN_MS, run: () => Promise<unknown>) => {
    let timer: Timer | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("not finished in time")), ms[step]);
    });
    await Promise.race([run(), late])
      .catch((err) => logger.warn({ err, step }, "shutdown step left behind"))
      .finally(() => clearTimeout(timer));
  };
  const drained = steps.drain();
  drained.catch(() => {});
  await within("usage", () => steps.usage());
  await within("drain", () => drained);
  // A little inside the step's own limit, so the writer can still say what it left.
  await within("audit", () => steps.audit(ms.audit * 0.9));
  await within("last", () => steps.usage());
  await within("close", () => steps.close());
}
