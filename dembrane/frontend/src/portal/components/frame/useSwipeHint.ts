import { useEffect, useState } from "react";

/** Talk rates a question and Verify checks an outcome. Show each gesture once
 * when its first usable card arrives, even if the deck starts on a loader. */
export function useSwipeHint(
	kind: "talk" | "verify",
	conversationId: string | undefined,
	card: string | null,
) {
	const key = conversationId && `dembrane:swipe:${kind}:${conversationId}`;
	// undefined waits for the first card. null means the hint is spent.
	const [first, setFirst] = useState<string | null | undefined>(() => {
		try {
			if (key && sessionStorage.getItem(key)) return null;
		} catch {
			/* Storage is optional. */
		}
		return undefined;
	});
	useEffect(() => {
		if (first === undefined && card) {
			setFirst(card);
			try {
				if (key) sessionStorage.setItem(key, "1");
			} catch {
				/* The current deck still remembers. */
			}
		} else if (first && card !== first) setFirst(null);
	}, [first, card, key]);
	return !!card && (first === undefined || first === card);
}
