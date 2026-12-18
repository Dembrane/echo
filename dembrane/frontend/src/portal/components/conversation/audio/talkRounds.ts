import type { Message } from "@ai-sdk/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ExploreSlot, ExploreStep } from "@/lib/talkCards";

export type ExploreReply = Message & { slot?: ExploreSlot };

export function roundReplies(messages: ExploreReply[]) {
	const byCard = new Map<string, Map<number, ExploreReply>>();
	const legacy: ExploreReply[] = [];
	for (const reply of messages) {
		if (reply.role !== "assistant" || !reply.content.trim()) continue;
		if (!reply.slot) {
			legacy.push(reply);
			continue;
		}
		const { id, round } = reply.slot;
		const rounds = byCard.get(id) ?? new Map<number, ExploreReply>();
		rounds.set(round, reply);
		byCard.set(id, rounds);
	}
	return { byCard, legacy };
}

// Only timestamps are kept in this tab. The first saved reply recovers a
// previously opened Explore when the local clock is no longer available.
function storedStart(key: string | undefined) {
	if (!key) return;
	try {
		const at = Number(sessionStorage.getItem(key));
		if (at > 0 && Number.isFinite(at)) return at;
	} catch {
		/* Storage can be disabled. */
	}
}

export function useExploreTimers(
	cards: readonly ExploreStep[] | undefined,
	recording: boolean,
	conversationId?: string,
	recordingStartedAt?: string | null,
	replies?: {
		explore_card_id?: string | null;
		explore_round?: number | null;
		date_created?: string | null;
	}[],
) {
	const [starts, setStarts] = useState<Record<string, number>>({});
	const prefix = conversationId ? `explore-start/${conversationId}/` : "";
	const remember = useCallback(
		(key: string) => {
			const id = prefix + key;
			const at = storedStart(prefix ? id : undefined) ?? Date.now();
			if (prefix)
				try {
					sessionStorage.setItem(id, String(at));
				} catch {
					/* Keep the in-memory clock. */
				}
			setStarts((previous) =>
				previous[id] ? previous : { ...previous, [id]: at },
			);
		},
		[prefix],
	);
	const sinceRecording = cards?.some(
		(card) => card.duration?.from === "recording",
	);
	useEffect(() => {
		if (recording && sinceRecording && !recordingStartedAt)
			remember("recording");
	}, [recording, sinceRecording, recordingStartedAt, remember]);
	const resolved = cards?.map((card) => {
		if (!card.duration) return card;
		const fromRecording = card.duration.from === "recording";
		const key = prefix + (fromRecording ? "recording" : card.id);
		const saved = fromRecording
			? recordingStartedAt
			: replies?.find(
					(m) => m.explore_card_id === card.id && m.explore_round === 1,
				)?.date_created;
		const server = Date.parse(saved ?? "");
		const local = starts[key] ?? storedStart(prefix ? key : undefined);
		const start =
			fromRecording && Number.isFinite(server)
				? server
				: Math.min(
						local ?? Number.POSITIVE_INFINITY,
						Number.isFinite(server) ? server : Number.POSITIVE_INFINITY,
					);
		return Number.isFinite(start)
			? {
					...card,
					endsAt: new Date(
						start + card.duration.minutes * 60_000,
					).toISOString(),
				}
			: card;
	});
	return { cards: resolved, open: remember };
}

export const hasEnded = (card: ExploreStep | undefined, at: number) =>
	!!card?.endsAt && Date.parse(card.endsAt) <= at;

/** Wake at the next cutoff, including after a phone suspends the tab.
 * Passage of time can advance a card. It never requests another round. */
export function useRoundClock(
	cards: readonly ExploreStep[] | undefined,
	onDeadline: (now: number) => void,
) {
	const [now, setNow] = useState(Date.now);
	const callback = useRef(onDeadline);
	callback.current = onDeadline;
	const deadline = Math.min(
		...(cards ?? []).flatMap((card) => {
			if (!card.endsAt) return [];
			const time = Date.parse(card.endsAt);
			return time > now ? [time] : [];
		}),
	);
	useEffect(() => {
		if (!Number.isFinite(deadline)) return;
		let timer: ReturnType<typeof setTimeout>;
		let done = false;
		function sync() {
			if (done) return;
			clearTimeout(timer);
			const at = Date.now();
			if (at < deadline) {
				timer = setTimeout(sync, Math.min(deadline - at, 86_400_000));
				return;
			}
			done = true;
			callback.current(at);
			setNow(at);
		}
		sync();
		document.addEventListener("visibilitychange", sync);
		window.addEventListener("pageshow", sync);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", sync);
			window.removeEventListener("pageshow", sync);
		};
	}, [deadline]);
	return now;
}
