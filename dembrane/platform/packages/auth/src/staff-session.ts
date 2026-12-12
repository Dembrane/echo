/** Ordinary traffic updates lastSeenAt, never these clocks. */
export const STAFF_SESSION_MS = 24 * 3600_000;
export const STAFF_IDLE_MS = 10 * 60_000;
export const STAFF_CONFIRM_MS = 10 * 60_000;

export type StaffSessionTimes = {
  readonly createdAt: Date | string;
  readonly secondFactor?: boolean | null | undefined;
  readonly staffConfirmedAt?: Date | string | null | undefined;
  readonly staffActiveAt?: Date | string | null | undefined;
};

type Window =
  | { state: "expired" | "needs_factor" | "locked" }
  | { state: "active" | "confirmed"; until: number };

/** A sign-in or a fresh code opens both windows. An interaction can keep
 * reading open but can neither unlock a session nor authorise an export. */
export function staffWindow(session: StaffSessionTimes, clock: Date): Window {
  const start = new Date(session.createdAt).getTime();
  const now = clock.getTime();
  const end = start + STAFF_SESSION_MS;
  if (!Number.isFinite(start) || !Number.isFinite(now) || now < start || now >= end)
    return { state: "expired" };
  if (session.secondFactor !== true) return { state: "needs_factor" };
  const confirmation = new Date(session.staffConfirmedAt ?? start).getTime();
  const activity = new Date(session.staffActiveAt ?? start).getTime();
  const valid = (t: number) => t >= start && t <= now;
  const last = Math.max(
    start,
    valid(confirmation) ? confirmation : start,
    valid(activity) ? activity : start,
  );
  const until = Math.min(end, last + STAFF_IDLE_MS);
  if (now >= until) return { state: "locked" };
  const confirmed = valid(confirmation) && now - confirmation < STAFF_CONFIRM_MS;
  return { state: confirmed ? "confirmed" : "active", until };
}
