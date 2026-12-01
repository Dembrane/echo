import { API_BASE_URL } from "@/config";
import { ApiRequestError } from "@/lib/errors/read";

// The time-outs an organisation sets on its members' sessions. The server decides when a
// session is over; the dashboard shows what is coming and says why it ended.

export type TimeoutReason = "idle" | "absolute";

/** The caller's session as GET /v2/me/session and the activity ping answer it. */
export interface SessionState {
	idle_minutes: number | null;
	absolute_minutes: number | null;
	idle_expires_at: string | null;
	absolute_expires_at: string | null;
	strictest_org_name: string | null;
	server_time: string;
	/** The server's clock minus this computer's, taken when the answer arrived. */
	clock_offset_ms: number;
}

export const sessionStateKey = ["v2", "me", "session"] as const;

/** The reason in a `session.timed_out` answer, or null for any other body. */
export function timeoutReasonOf(body: unknown): TimeoutReason | null {
	const data = body as {
		code?: unknown;
		params?: { reason?: unknown };
	} | null;
	if (data?.code !== "session.timed_out") return null;
	return data.params?.reason === "absolute" ? "absolute" : "idle";
}

/** Milliseconds left before each limit on the server's clock; null without that limit. */
export function timeLeft(state: SessionState, now = Date.now()) {
	const until = (at: string | null) =>
		at === null ? null : Date.parse(at) - (now + state.clock_offset_ms);
	return {
		absolute: until(state.absolute_expires_at),
		idle: until(state.idle_expires_at),
	};
}

let reported: TimeoutReason | null = null;
let latest: SessionState | null = null;
type Listener = (reason: TimeoutReason, fromAnotherTab: boolean) => void;
const listeners = new Set<Listener>();

export function onTimedOut(listener: Listener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function reportTimedOut(
	reason: TimeoutReason,
	fromAnotherTab = false,
): void {
	if (reported) return;
	reported = reason;
	for (const listener of listeners) listener(reason, fromAnotherTab);
}

export function rememberSessionState(state: SessionState): void {
	latest = state;
}

/**
 * Why the session ended, for the login page: what the server said, or the limit that has
 * run out by now when the request that heard the answer was not one we read.
 */
export function timedOutReason(): TimeoutReason | null {
	if (reported) return reported;
	if (!latest) return null;
	const left = timeLeft(latest);
	const idle = left.idle !== null && left.idle <= 0;
	const absolute = left.absolute !== null && left.absolute <= 0;
	if (idle && absolute)
		return (left.idle as number) < (left.absolute as number)
			? "idle"
			: "absolute";
	return idle ? "idle" : absolute ? "absolute" : null;
}

/** A new sign-in starts with nothing to explain. */
export function clearTimedOut(): void {
	reported = null;
	latest = null;
}

async function read(path: string, init?: RequestInit): Promise<SessionState> {
	const res = await fetch(`${API_BASE_URL}${path}`, {
		credentials: "include",
		...init,
	});
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		const reason = timeoutReasonOf(body);
		if (reason) reportTimedOut(reason);
		throw new ApiRequestError(res.status, body);
	}
	const state = body as Omit<SessionState, "clock_offset_ms">;
	return {
		...state,
		clock_offset_ms: Date.parse(state.server_time) - Date.now(),
	};
}

export const fetchSessionState = () => read("/v2/me/session");

export const pingActivity = () => read("/v2/me/activity", { method: "POST" });
