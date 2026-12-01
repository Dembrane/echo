import { useRef, useState } from "react";
import { keepDraft, readDraft } from "@/lib/drafts";
import { draftId } from "./api";

type Fields = Record<string, string>;
type Held<F extends Fields> = { id: string; fields: F };

const kept = <F extends Fields>(name: string, empty: F): Held<F> | null => {
	const d = readDraft(name);
	return d && { fields: { ...empty, ...d.fields }, id: d.id };
};

/** What is written and the id it goes out with, kept for this tab under `name`. */
export function useDraft<F extends Fields>(name: string, empty: F) {
	const [held, setHeld] = useState(
		() => kept(name, empty) ?? { fields: empty, id: draftId() },
	);
	// Writes in one turn build on each other, as a state updater would.
	const latest = useRef(held);
	const show = (next: Held<F>) => {
		latest.current = next;
		setHeld(next);
	};
	// Nothing past the starting values is nothing to keep.
	const blank = (f: F) =>
		Object.keys(empty).every((k) => f[k]?.trim() === empty[k]?.trim());
	const hold = (next: Held<F>) => {
		keepDraft(name, blank(next.fields) ? null : next);
		show(next);
	};
	return {
		/** After sending: nothing written, a new id. */
		clear: () => hold({ fields: empty, id: draftId() }),
		fields: held.fields,
		id: held.id,
		/** Sent, with the words left on screen for now: a new id and no kept copy. */
		markSent: () => {
			keepDraft(name, null);
			show({ ...latest.current, id: draftId() });
		},
		/** Takes this tab's kept copy, which another view may have written since. */
		reload: () => {
			const next = kept(name, empty);
			if (next) show(next);
		},
		/** The same words under a new id, once an earlier send took the old one. */
		renew: () => hold({ ...latest.current, id: draftId() }),
		set: (change: Partial<F> | ((fields: F) => Partial<F>)) => {
			const now = latest.current;
			const patch = typeof change === "function" ? change(now.fields) : change;
			hold({ ...now, fields: { ...now.fields, ...patch } });
		},
	};
}
