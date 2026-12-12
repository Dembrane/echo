import { connect } from "@dembrane/db";
import type postgres from "postgres";

/**
 * One run per scheduled job across all workers: an advisory lock held for the run on one
 * session this worker keeps. Postgres drops the lock when the session ends, so a dead
 * worker never holds a schedule back.
 */
export class ScheduleLocks {
  private readonly sql: postgres.Sql;
  /** Held here: the session would grant its own lock again. */
  private readonly held = new Set<string>();

  constructor(url: string) {
    this.sql = connect(url, {
      max: 1,
      // The locks live on the session, so the connection is never recycled.
      max_lifetime: null,
      onnotice: () => {},
      // A worker that vanishes without closing its socket is noticed within minutes.
      connection: {
        tcp_keepalives_idle: 60,
        tcp_keepalives_interval: 10,
        tcp_keepalives_count: 3,
      },
    });
  }

  /** Runs `fn` unless the job is already running somewhere; false when it did not run. */
  async only(job: string, fn: () => Promise<void>): Promise<boolean> {
    if (this.held.has(job)) return false;
    this.held.add(job);
    try {
      const key = `schedule:${job}`;
      const [lock] = await this.sql`select pg_try_advisory_lock(hashtextextended(${key}, 0)) as ok`;
      if (!lock?.ok) return false;
      try {
        await fn();
      } finally {
        // A session that broke has already lost the lock; the run's own result stands.
        await this.sql`select pg_advisory_unlock(hashtextextended(${key}, 0))`.catch(() => {});
      }
      return true;
    } finally {
      this.held.delete(job);
    }
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 1 });
  }
}
