import { useContext, useEffect, useRef } from "react";
import { CardVisible } from "./cardVisibility";
import {
	type Reaction,
	recordVisit,
	resumeVisits,
	type Visit,
} from "./visitQueue";

export { recordVisit };

export function useResumeVisits(id: string | undefined) {
	useEffect(() => {
		const resume = () => resumeVisits(id);
		resume();
		window.addEventListener("online", resume);
		return () => window.removeEventListener("online", resume);
	}, [id]);
}

type OpenVisit = {
	identity: string;
	id: string | null;
	leave: (at: string) => void;
	mounted: boolean;
	rating?: Reaction;
};

/** A completed visible card is a visit. Close it when leaving the card, tab
 * or page. A React StrictMode effect replay is still the same visit. */
export function useCardVisit(
	conversationId: string | undefined,
	key: string | null,
	card: Visit | null,
) {
	const active = useRef<OpenVisit | null>(null);
	const visible = useContext(CardVisible);
	const identity = visible && card && key ? `${conversationId}/${key}` : null;
	useEffect(() => {
		const previous = active.current;
		if (previous && previous.identity !== identity)
			previous.leave(new Date().toISOString());
		if (!identity || !card) return;
		const show = () => {
			if (document.visibilityState === "hidden") return;
			if (active.current) {
				active.current.mounted = true;
				return;
			}
			const id = recordVisit(conversationId, card);
			active.current = {
				id,
				identity,
				leave(at) {
					if (active.current !== this) return;
					active.current = null;
					if (id) recordVisit(conversationId, { type: "left", visit: id }, at);
				},
				mounted: true,
			};
		};
		const close = () => active.current?.leave(new Date().toISOString());
		const visibility = () =>
			document.visibilityState === "hidden" ? close() : show();
		show();
		document.addEventListener("visibilitychange", visibility);
		window.addEventListener("pagehide", close);
		return () => {
			document.removeEventListener("visibilitychange", visibility);
			window.removeEventListener("pagehide", close);
			const current = active.current;
			if (!current) return;
			current.mounted = false;
			const at = new Date().toISOString();
			queueMicrotask(() => {
				if (!current.mounted) current.leave(at);
			});
		};
	}, [conversationId, identity, card]);
	return (rating: Reaction) => {
		const current = active.current;
		if (!current?.id || current.rating === rating) return;
		current.rating = rating;
		recordVisit(conversationId, { rating, type: "rating", visit: current.id });
	};
}
