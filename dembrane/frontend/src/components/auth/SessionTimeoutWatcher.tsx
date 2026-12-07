import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTimeoutsCatalog } from "@/components/timeouts/i18n";
import {
	AbsoluteWarning,
	IdleWarning,
} from "@/components/timeouts/SessionTimeoutWarnings";
import { readApiError } from "@/lib/errors/read";
import {
	type ActivityTracker,
	type SentPing,
	startActivityTracker,
} from "@/lib/sessionActivity";
import {
	fetchSessionState,
	onTimedOut,
	pingActivity,
	rememberSessionState,
	reportTimedOut,
	type SessionState,
	sessionStateKey,
	type TimeoutReason,
	timedOutReason,
	timeLeft,
} from "@/lib/sessionTimeout";

export const IDLE_WARNING_MS = 2 * 60_000;
export const ABSOLUTE_WARNING_MS = 5 * 60_000;
const CHANNEL = "dembrane:session";
// How often the limits are read again: sooner while there are any.
const REFRESH_LIMITED_MS = 60_000;
const REFRESH_MS = 5 * 60_000;
// Once a limit has run out here, how often the server is asked whether it agrees.
const CONFIRM_EVERY_MS = 5_000;

// Outlives the watcher, which is mounted again on some page changes.
let pinged: SentPing = { at: 0, inputAt: 0 };

type Message =
	| ({ type: "ping" } & SentPing)
	| { type: "state"; state: SessionState }
	| { type: "ended"; reason: TimeoutReason };

/** The warning due now: the limit that ends the session first, once it is close. */
export function warningFor(state: SessionState, now = Date.now()) {
	const { idle, absolute } = timeLeft(state, now);
	const idleFirst = idle !== null && (absolute === null || idle < absolute);
	if (idleFirst && idle <= IDLE_WARNING_MS)
		return { kind: "idle" as const, left: Math.max(0, idle) };
	if (!idleFirst && absolute !== null && absolute <= ABSOLUTE_WARNING_MS)
		return { kind: "absolute" as const, left: Math.max(0, absolute) };
	return null;
}

export function countdown(ms: number): string {
	const seconds = Math.ceil(ms / 1000);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Mounted while there is a limit, so a warning has its words by the time it is due. */
const Worded = ({ children }: { children: ReactNode }) =>
	useTimeoutsCatalog() ? children : null;

/**
 * Mounted wherever someone is signed in: reports their activity, warns before a time-out
 * and, once the server has ended the session, sends them to the login page.
 */
export const SessionTimeoutWatcher = () => {
	const queryClient = useQueryClient();
	const tracker = useRef<ActivityTracker | null>(null);
	const [now, setNow] = useState(() => Date.now());
	// The sign-in whose end-of-session warning the person has closed.
	const [seen, setSeen] = useState<string | null>(null);

	const { data, error, refetch } = useQuery({
		meta: { errorToast: false },
		queryFn: fetchSessionState,
		queryKey: sessionStateKey,
		refetchInterval: (query) =>
			query.state.data?.idle_minutes || query.state.data?.absolute_minutes
				? REFRESH_LIMITED_MS
				: REFRESH_MS,
	});

	useEffect(() => {
		if (data) rememberSessionState(data);
	}, [data]);

	useEffect(() => {
		const channel =
			typeof BroadcastChannel === "undefined"
				? null
				: new BroadcastChannel(CHANNEL);
		const tell = (message: Message) => channel?.postMessage(message);
		const activity = startActivityTracker({
			onPing: (ping) => {
				pinged = ping;
				tell({ ...ping, type: "ping" });
			},
			ping: (inputAgeMs) => {
				pingActivity(inputAgeMs)
					.then((state) => {
						queryClient.setQueryData(sessionStateKey, state);
						tell({ state, type: "state" });
					})
					// A time-out is reported by the call; anything else is retried by the
					// next ping.
					.catch(() => {});
			},
			since: pinged,
		});
		tracker.current = activity;
		if (channel)
			channel.onmessage = ({ data: message }: MessageEvent<Message>) => {
				if (message.type === "ping") {
					pinged = {
						at: Math.max(pinged.at, message.at),
						inputAt: Math.max(pinged.inputAt, message.inputAt),
					};
					activity.heard(message);
				}
				if (message.type === "state")
					queryClient.setQueryData(sessionStateKey, message.state);
				if (message.type === "ended") reportTimedOut(message.reason, true);
			};
		const stopListening = onTimedOut((reason, fromAnotherTab) => {
			if (!fromAnotherTab) tell({ reason, type: "ended" });
			// The signed-in check fails now, and sends the person to the login page.
			void queryClient.invalidateQueries(
				{ queryKey: ["auth", "session"] },
				{ cancelRefetch: false },
			);
		});
		return () => {
			activity.stop();
			stopListening();
			channel?.close();
			tracker.current = null;
		};
	}, [queryClient]);

	// The session is gone without saying why, and a limit has run out: that was why.
	useEffect(() => {
		if (!error || readApiError(error).status !== 401) return;
		const reason = timedOutReason();
		if (reason) reportTimedOut(reason);
	}, [error]);

	const limited = Boolean(data?.idle_expires_at || data?.absolute_expires_at);
	useEffect(() => {
		if (!limited) return;
		setNow(Date.now());
		const tick = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(tick);
	}, [limited]);

	const confirmedAt = useRef(0);
	useEffect(() => {
		if (!data) return;
		const { idle, absolute } = timeLeft(data, now);
		const over =
			(idle !== null && idle <= 0) || (absolute !== null && absolute <= 0);
		if (!over || now - confirmedAt.current < CONFIRM_EVERY_MS) return;
		confirmedAt.current = now;
		// Another tab or an admin may have moved the limit: only the server ends it.
		void refetch();
	}, [data, now, refetch]);

	if (!data || !limited) return null;
	const warning = warningFor(data, now);
	const left = warning ? countdown(warning.left) : "";

	return (
		<Worded>
			{warning?.kind === "idle" && (
				<IdleWarning left={left} onStay={() => tracker.current?.pingNow()} />
			)}
			{warning?.kind === "absolute" && seen !== data.absolute_expires_at && (
				<AbsoluteWarning
					left={left}
					onClose={() => setSeen(data.absolute_expires_at)}
				/>
			)}
		</Worded>
	);
};
