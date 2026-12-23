import type { Sql } from "../sql";
import { amsterdamDay } from "./days";
import type { AudioInactivityDeps } from "./types";

interface State {
  readonly since: string;
  readonly left_at: string | null;
}

const read = (sql: Sql, lock = false) => sql<State[]>`
  select since::text as since, left_at from audio_inactivity_state
  ${lock ? sql`for update` : sql``}`;

/** Whether the daily run accepted this start day and has not been switched off since. */
export async function running(sql: Sql, d: { since: string | null }): Promise<boolean> {
  const [state] = await read(sql);
  return !!state && !state.left_at && state.since === d.since;
}

/**
 * Notes that the deletion is switched to report or off. Writes nothing where it never ran.
 */
export async function leave(sql: Sql, now: Date): Promise<void> {
  await sql`update audio_inactivity_state set left_at = ${now.toISOString()}
    where left_at is null`;
}

/**
 * Takes up the configured start day. A new one, which is required after a time in report or
 * off, closes every open notice: each project is then noticed and emailed again. False when
 * the run may not act.
 */
export async function takeUp(sql: Sql, d: AudioInactivityDeps): Promise<boolean> {
  const since = d.since as string;
  const now = d.now().toISOString();
  return sql.begin(async (transaction) => {
    const tx = transaction as unknown as Sql;
    await tx`insert into audio_inactivity_state (id, since) values (true, ${since})
      on conflict (id) do nothing`;
    const [state] = await read(tx, true);
    if (!state) return false;
    if (state.left_at) {
      const left = amsterdamDay(new Date(state.left_at));
      if (state.since === since || since < left) {
        d.logger.warn(
          { signal: "audio.inactivity.new_start_day", since, left },
          "audio inactivity: switched on again, set a new start day",
        );
        return false;
      }
    } else if (state.since === since) return true;
    await tx`update audio_inactivity_notice
      set status = 'cancelled', cancel_reason = 'restarted', closed_at = ${now}
      where status in ('noticed', 'deleting')`;
    await tx`update audio_inactivity_state set since = ${since}, left_at = null`;
    return true;
  }) as Promise<boolean>;
}
