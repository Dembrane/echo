import { useEffect, useRef } from "react";
import { API_BASE_URL } from "@/config";
import {
	getParticipantToken,
	participantTokenHeaders,
} from "@/lib/participantToken";

type Visit =
	| { type: "explore"; source: "host" | "ai"; text: string }
	| { type: "shown"; item_id: string; rev: number };
type Reaction = "good" | "bad";
type Action =
	| Visit
	| { type: "rating"; visit: string; rating: Reaction }
	| { type: "skipped"; item_id: string; rev: number };

const writes = new Map<string, Promise<void>>();

/** Use the token present at the tap, never a later conversation's. A visit must
 * arrive before its rating. These optional writes must not block recording. */
export function recordVisit(id: string | undefined, data: Action) {
	if (!id || !globalThis.crypto?.randomUUID) return null;
	const token = getParticipantToken(id);
	if (!token) return null;
	const event_id = crypto.randomUUID();
	const body = JSON.stringify({ at: new Date().toISOString(), data, event_id });
	const send = async () => {
		for (let n = 0; n < 3; n++) {
			try {
				const response = await fetch(
					`${API_BASE_URL}/verify/flow/${encodeURIComponent(id)}/events`,
					{
						body,
						headers: {
							"Content-Type": "application/json",
							...participantTokenHeaders(id, token),
						},
						keepalive: true,
						method: "POST",
						signal: AbortSignal.timeout(6000),
					},
				);
				// The last streamed token can arrive just before the server saves its reply.
				const saving =
					response.status === 400 &&
					data.type === "explore" &&
					data.source === "ai";
				if (response.ok || (!saving && response.status < 500)) return;
			} catch {
				/* Resend the same id so a lost acknowledgement never duplicates a card. */
			}
			if (n < 2)
				await new Promise((resolve) => setTimeout(resolve, 300 * (n + 1)));
		}
	};
	const task = (writes.get(id) ?? Promise.resolve()).then(send).finally(() => {
		if (writes.get(id) === task) writes.delete(id);
	});
	writes.set(id, task);
	return event_id;
}

/** Record a visit when a complete card is actually visible. Strict Mode,
 * re-renders and returning from a background tab all keep the same visit. */
export function useCardVisit(
	conversationId: string | undefined,
	key: string | null,
	card: Visit | null,
) {
	const last = useRef<{ id: string | null; key: string } | null>(null);
	useEffect(() => {
		if (!key || !card) {
			last.current = null;
			return;
		}
		const identity = `${conversationId}/${key}`;
		const show = () => {
			if (
				document.visibilityState === "hidden" ||
				last.current?.key === identity
			)
				return;
			last.current = { id: recordVisit(conversationId, card), key: identity };
		};
		show();
		document.addEventListener("visibilitychange", show);
		return () => document.removeEventListener("visibilitychange", show);
	}, [conversationId, key, card]);
	return (rating: Reaction) => {
		const visit = last.current?.id;
		if (visit) recordVisit(conversationId, { rating, type: "rating", visit });
	};
}
