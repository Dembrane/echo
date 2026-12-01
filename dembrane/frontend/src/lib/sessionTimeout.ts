import { API_BASE_URL } from "@/config";
import { ApiRequestError } from "@/lib/errors/read";
import { sessionEnd } from "@/lib/sessionEnd";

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
const unanswered = new Set<Promise<Response>>();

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

/**
 * Reads the reason off every refused fetch. The server says why only to the requests that
 * meet the session as it ends, often several at once as a page loads, and many callers
 * keep just the status. Returns what removes it again.
 */
export function watchFetchForTimeouts(): () => void {
	const inner = globalThis.fetch;
	const read = async (
		input: RequestInfo | URL,
		init?: RequestInit,
	): Promise<Response> => {
		const res = await inner.call(globalThis, input, init);
		if (res.status === 401) {
			// Before the caller sees the answer, so a redirect it causes has the reason.
			const body = await res
				.clone()
				.json()
				.catch(() => null);
			const reason = timeoutReasonOf(body);
			if (reason) reportTimedOut(reason);
		}
		return res;
	};
	const watched: typeof fetch = (input, init) => {
		const answer = read(input, init);
		unanswered.add(answer);
		const done = () => unanswered.delete(answer);
		answer.then(done, done);
		return answer;
	};
	globalThis.fetch = watched;
	return () => {
		if (globalThis.fetch === watched) globalThis.fetch = inner;
	};
}

/**
 * Waits for the requests still out, for at most `ms`. A page asks several things at once,
 * and the answer saying why the session ended can come after the one saying it is gone.
 */
export async function answersStillOut(ms = 2000): Promise<void> {
	if (reported || !unanswered.size) return;
	let timer: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([
		Promise.allSettled(unanswered),
		new Promise((resolve) => {
			timer = setTimeout(resolve, ms);
		}),
	]);
	clearTimeout(timer);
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
	if (!res.ok) throw new ApiRequestError(res.status, body);
	const state = body as Omit<SessionState, "clock_offset_ms">;
	return {
		...state,
		clock_offset_ms: Date.parse(state.server_time) - Date.now(),
	};
}

sessionEnd.refused = (body) => {
	const reason = timeoutReasonOf(body);
	if (reason) reportTimedOut(reason);
};
sessionEnd.timedOut = () => timedOutReason() !== null;

export const fetchSessionState = () => read("/v2/me/session");

export const pingActivity = (inputAgeMs: number) =>
	read("/v2/me/activity", {
		body: JSON.stringify({ input_age_ms: Math.round(inputAgeMs) }),
		headers: { "Content-Type": "application/json" },
		method: "POST",
	});
