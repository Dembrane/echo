import { draftId } from "../api";

export type Mode = "reply" | "note";

/** What staff are writing on one ticket; `id` goes with the message so a retry posts it once. */
export interface Draft {
	id: string;
	body: string;
	mode: Mode;
	/** How many images go with it: a reload keeps the count, not the images. */
	images?: number;
}

// Text and mode outlive a reload in this tab; images only in-app navigation.
const KEY = "dembrane.support.staff.drafts";
const KEEP = 20;
const images = new Map<string, readonly File[]>();

/** A ticket's draft is its writer's: the key starts with their user id. */
export const draftKey = (user: string, ticketId: string) =>
	`${user}:${ticketId}`;
const writer = (key: string) => key.slice(0, key.indexOf(":"));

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
		(d.mode === "reply" || d.mode === "note") &&
		(d.images === undefined ||
			(Number.isInteger(d.images) && d.images >= 0 && d.images <= 10))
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

export const draftOf = (key: string): Draft =>
	stored().find(([k]) => k === key)?.[1] ?? freshDraft();

/** Remembers a ticket's draft, newest last; an untouched one is forgotten. */
export function keepDraft(key: string, draft: Draft) {
	const others = stored().filter(([k]) => k !== key);
	const untouched = !draft.body && draft.mode === "reply" && !draft.images;
	store(untouched ? others : [...others, [key, draft]]);
}

export const imagesOf = (key: string) => images.get(key) ?? [];

export function keepImages(key: string, files: readonly File[]) {
	images.delete(key);
	if (files.length) images.set(key, files);
	for (const oldest of images.keys()) {
		if (images.size <= KEEP) break;
		images.delete(oldest);
	}
}

/** A draft once `sentBody` went: words typed meanwhile stay under a new id; a note keeps note mode. */
export const afterSend = (d: Draft, sentBody: string): Draft =>
	d.body === sentBody
		? { ...freshDraft(), mode: d.mode }
		: { ...d, id: draftId() };

/** After a send, even with the composer gone: forgets what went, keeps what was added meanwhile. */
export function settleDraft(
	key: string,
	sent: { body: string; files: readonly File[] },
) {
	keepDraft(key, afterSend(draftOf(key), sent.body));
	keepImages(
		key,
		imagesOf(key).filter((f) => !sent.files.includes(f)),
	);
}

/** Forgets every staff draft but `keep`'s; with no one to keep, all of them. */
export function forgetStaffDrafts(keep?: string) {
	for (const key of images.keys()) if (writer(key) !== keep) images.delete(key);
	if (keep) return store(stored().filter(([k]) => writer(k) === keep));
	try {
		sessionStorage.removeItem(KEY);
	} catch {
		// Blocked storage holds nothing to forget.
	}
}
