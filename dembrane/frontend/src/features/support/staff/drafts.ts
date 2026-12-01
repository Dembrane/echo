import { draftId } from "../api";

export type Mode = "reply" | "note";

/** What staff are writing on one ticket; `id` goes with the message so a retry posts it once. */
export interface Draft {
	id: string;
	body: string;
	mode: Mode;
}

// Text and mode outlive a reload in this tab; images only in-app navigation.
const KEY = "dembrane.support.staff.drafts";
const KEEP = 20;
const images = new Map<string, readonly File[]>();

export const freshDraft = (): Draft => ({
	body: "",
	id: draftId(),
	mode: "reply",
});

const isDraft = (v: unknown): v is Draft => {
	const d = v as Partial<Draft> | null;
	return (
		typeof d?.id === "string" &&
		typeof d.body === "string" &&
		(d.mode === "reply" || d.mode === "note")
	);
};

function stored(): [string, Draft][] {
	try {
		const all: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
		return Array.isArray(all)
			? all.filter(
					(e): e is [string, Draft] =>
						Array.isArray(e) && typeof e[0] === "string" && isDraft(e[1]),
				)
			: [];
	} catch {
		return [];
	}
}

function store(drafts: [string, Draft][]) {
	try {
		sessionStorage.setItem(KEY, JSON.stringify(drafts.slice(-KEEP)));
	} catch {
		// Kept while the composer is open only.
	}
}

export const draftOf = (ticketId: string): Draft =>
	stored().find(([t]) => t === ticketId)?.[1] ?? freshDraft();

/** Remembers a ticket's draft, newest last; an untouched one is forgotten. */
export function keepDraft(ticketId: string, draft: Draft) {
	const others = stored().filter(([t]) => t !== ticketId);
	const untouched = !draft.body && draft.mode === "reply";
	store(untouched ? others : [...others, [ticketId, draft]]);
}

export const imagesOf = (ticketId: string) => images.get(ticketId) ?? [];

export function keepImages(ticketId: string, files: readonly File[]) {
	images.delete(ticketId);
	if (files.length) images.set(ticketId, files);
	for (const oldest of images.keys()) {
		if (images.size <= KEEP) break;
		images.delete(oldest);
	}
}

/** After a send: forgets the ticket's draft and its images. */
export function dropDraft(ticketId: string) {
	store(stored().filter(([t]) => t !== ticketId));
	images.delete(ticketId);
}

/** At sign-out: the next person in this browser sees none of it. */
export function forgetStaffDrafts() {
	images.clear();
	try {
		sessionStorage.removeItem(KEY);
	} catch {
		// Blocked storage holds nothing to forget.
	}
}
