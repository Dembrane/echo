/**
 * Who goes first when Whisper's audio-seconds-per-minute limit is the bottleneck: a person
 * recording now (live), the pass over a finished conversation (final), a long upload (upload).
 * Live wins outright: it goes first, and background work only takes what live does not need.
 * Background always leaves at least one live piece free, so the first piece of a new session
 * goes at once even when background had the minute to itself; while more live audio was sent
 * in the last minute, background keeps that much free again for live's next minute.
 */
export type SpeechPriority = "live" | "final" | "upload";

const RANK: Record<SpeechPriority, number> = { live: 0, final: 1, upload: 2 };

export interface SpeechGateOptions {
  /** Audio seconds the provider takes per minute for this process; 0 sets no such limit, the rest still applies. */
  readonly secondsPerMinute: number;
  /** Requests in flight at once. */
  readonly concurrency?: number;
  /** Places in flight only live requests may take: with every other place busy a live request still starts at once. */
  readonly liveSlots?: number;
  /** Seconds of one live piece: background never takes the last this many of the minute. */
  readonly livePieceSeconds?: number;
  /** The window the limit is counted over; a minute, shorter only in tests. */
  readonly windowMs?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

interface Waiter {
  readonly seconds: number;
  readonly priority: SpeechPriority;
  readonly order: number;
  readonly go: () => void;
}

/**
 * Paces calls to a speech-to-text endpoint: a sliding window of the audio seconds sent in the
 * last minute, a cap on requests in flight, priorities, and a pause every caller honours when
 * the provider answers 429.
 */
export class SpeechGate {
  private readonly sent: { at: number; seconds: number; live: boolean }[] = [];
  private readonly waiting: Waiter[] = [];
  private inFlight = 0;
  private pausedUntil = 0;
  private order = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly limit: number;
  private readonly concurrency: number;
  private readonly liveSlots: number;
  private readonly window: number;
  private readonly now: () => number;
  /** Room background leaves for live even without live demand: the largest live piece seen. */
  private liveFloor: number;

  constructor(opts: SpeechGateOptions) {
    this.limit = opts.secondsPerMinute;
    this.concurrency = opts.concurrency ?? 8;
    // At least one place, a quarter of them when there are many.
    this.liveSlots = Math.min(
      this.concurrency - 1,
      opts.liveSlots ?? Math.max(1, Math.floor(this.concurrency / 4)),
    );
    this.window = opts.windowMs ?? 60_000;
    this.now = opts.now ?? Date.now;
    this.liveFloor = opts.livePieceSeconds ?? 30;
  }

  /** Runs `fn` once the budget, the concurrency and the priority order allow it. */
  async run<T>(seconds: number, priority: SpeechPriority, fn: () => Promise<T>): Promise<T> {
    await new Promise<void>((go) => {
      this.waiting.push({ seconds, priority, order: this.order++, go });
      this.pump();
    });
    try {
      return await fn();
    } finally {
      this.inFlight--;
      this.pump();
    }
  }

  /** The provider said slow down: nobody sends before this many milliseconds have passed. */
  pause(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + ms);
    this.pump();
  }

  /** What the last minute used, for tests and the one log line. */
  used(): number {
    this.expire();
    return this.sent.reduce((t, s) => t + s.seconds, 0);
  }

  private expire() {
    const cutoff = this.now() - this.window;
    while (this.sent.length && (this.sent[0] as { at: number }).at <= cutoff) this.sent.shift();
  }

  private pump() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    for (;;) {
      const t = this.now();
      if (t < this.pausedUntil) return this.wakeAt(this.pausedUntil);
      if (!this.waiting.length || this.inFlight >= this.concurrency) return;
      this.expire();
      // Best first: live, then final, then upload; each in arrival order.
      this.waiting.sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.order - b.order);
      const next = this.waiting[0] as Waiter;
      // The last places are for live: background work leaves them free.
      if (
        next.priority !== "live" &&
        this.inFlight >= this.concurrency - Math.max(0, this.liveSlots)
      )
        return;
      const used = this.sent.reduce((n, s) => n + s.seconds, 0);
      // Live sends again what it sent this window, and at least one piece: background leaves
      // that room free for it.
      const live = this.sent.reduce((n, s) => n + (s.live ? s.seconds : 0), 0);
      const needed = next.priority === "live" ? used : used + Math.max(live, this.liveFloor);
      // A request bigger than the whole budget still goes when the window is empty.
      if (this.limit > 0 && used > 0 && needed + next.seconds > this.limit)
        return this.wakeAt((this.sent[0]?.at ?? t) + this.window + 1);
      this.waiting.shift();
      if (next.priority === "live") this.liveFloor = Math.max(this.liveFloor, next.seconds);
      this.sent.push({ at: t, seconds: next.seconds, live: next.priority === "live" });
      this.inFlight++;
      next.go();
    }
  }

  private wakeAt(at: number) {
    this.timer = setTimeout(() => this.pump(), Math.max(1, at - this.now()));
  }
}

const gates = new Map<string, SpeechGate>();

/** One gate per endpoint and process, shared by every Models instance that talks to it. */
export function speechGateFor(key: string, opts: SpeechGateOptions): SpeechGate {
  let g = gates.get(key);
  if (!g) {
    g = new SpeechGate(opts);
    gates.set(key, g);
  }
  return g;
}

/** Seconds to wait from a Retry-After header: a number of seconds or an HTTP date. */
export function retryAfterMs(header: string | null | undefined, now = Date.now()): number | null {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}
