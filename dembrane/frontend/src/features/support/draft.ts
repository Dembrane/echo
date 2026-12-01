import { useEffect, useRef, useState } from "react";
import { useImageDrafts } from "@/components/common/ImageDrafts";
import { useV2Me } from "@/hooks/useV2Me";
import { imagesOf, keepDraft, keepImages, readDraft } from "@/lib/drafts";
import { draftId } from "./api";

type Fields = Record<string, string>;
type Held<F extends Fields> = { id: string; fields: F };

/** The person's kept draft, its images still in this page, and how many a reload took. */
function kept<F extends Fields>(user: string | null, name: string, empty: F) {
	const d = user ? readDraft(user, name) : null;
	if (!user || !d) return null;
	const files = imagesOf(user, name);
	return {
		files,
		held: { fields: { ...empty, ...d.fields }, id: d.id },
		lost: files.length ? 0 : d.images,
	};
}

/** What is written, its images and the id it goes out with, kept for this person and tab under `name`. */
export function useDraft<F extends Fields>(name: string, empty: F) {
	const user = useV2Me().data?.directus_user_id ?? null;
	const [start] = useState(() => kept(user, name, empty));
	const [held, setHeld] = useState<Held<F>>(
		() => start?.held ?? { fields: empty, id: draftId() },
	);
	// Images a reload took: said on this visit, until new ones are added or the draft goes; the tab forgets them at once.
	const [lost, setLost] = useState(start?.lost ?? 0);
	// Writes in one turn build on each other, as a state updater would; they also land after unmount.
	const latest = useRef(held);
	const files = useRef<readonly File[]>(start?.files ?? []);
	// Nothing past the starting values is nothing to keep.
	const blank = (f: F) =>
		Object.keys(empty).every((k) => f[k]?.trim() === empty[k]?.trim());
	const persist = () => {
		if (!user) return;
		const images = files.current.length;
		keepImages(user, name, files.current);
		keepDraft(
			user,
			name,
			blank(latest.current.fields) && !images
				? null
				: { ...latest.current, images },
		);
	};
	const show = (next: Held<F>) => {
		latest.current = next;
		setHeld(next);
	};
	const forgetLost = () => setLost(0);
	const images = useImageDrafts(start?.files, (next) => {
		files.current = next;
		if (next.length) forgetLost();
		persist();
	});
	const hold = (next: Held<F>) => {
		show(next);
		persist();
	};
	// Who is signed in may be known only after the first draw (a reload): then take their draft.
	const owner = useRef(user);
	// biome-ignore lint/correctness/useExhaustiveDependencies: follows the signed-in person alone
	useEffect(() => {
		if (owner.current === user) return;
		owner.current = user;
		const k = kept(user, name, empty);
		if (!k || !blank(latest.current.fields) || files.current.length) return;
		show(k.held);
		setLost(k.lost);
		if (k.files.length) images.add([...k.files]);
		if (k.lost) persist();
	}, [user]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, at the start
	useEffect(() => {
		if (start?.lost) persist();
	}, []);
	return {
		/** Nothing written, no images, a new id. */
		clear: () => {
			forgetLost();
			show({ fields: empty, id: draftId() });
			images.clear();
			persist();
		},
		fields: held.fields,
		id: held.id,
		images,
		/** How many images a reload took from this draft. */
		lostImages: lost,
		/** Whose draft it is is known; until then nothing typed could be kept. */
		ready: user !== null,
		/** Takes this tab's kept copy, which another view may have written since. */
		reload: () => {
			const next = kept(user, name, empty);
			if (next) show(next.held);
		},
		/** The same words under a new id, once an earlier send took the old one. */
		renew: () => hold({ ...latest.current, id: draftId() }),
		/** After a send: true when the box still holds it (nothing kept, words on screen until cleared); else what was added since stays, under a new id. */
		sent: (what: Partial<F>, sent: readonly File[]) => {
			const now = latest.current;
			const same = Object.entries(what).every(
				([k, v]) => now.fields[k]?.trim() === v?.trim(),
			);
			show({ ...now, id: draftId() });
			if (same) {
				forgetLost();
				if (user) keepDraft(user, name, null);
				return true;
			}
			images.drop(sent);
			persist();
			return false;
		},
		set: (change: Partial<F> | ((fields: F) => Partial<F>)) => {
			const now = latest.current;
			const patch = typeof change === "function" ? change(now.fields) : change;
			hold({ ...now, fields: { ...now.fields, ...patch } });
		},
	};
}
