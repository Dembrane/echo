// Unsent support writing, kept per tab and per person, so leaving a page or closing a dialog loses none of it.
export const DRAFTS_KEY = "dembrane.support.drafts";
const MAX_DRAFTS = 20;
const MAX_CHARS = 10_000;
const MAX_ID = 64;
const MAX_IMAGES = 10;

/** What is written, by field, the id it will be sent with, and how many images go with it. */
export type Draft = {
	id: string;
	fields: Record<string, string>;
	images: number;
};
type Kept = Draft & { at: number };

// Images cannot be stored as text: they live in this page only, so a reload loses them.
const files = new Map<string, readonly File[]>();

// A draft is its writer's: the key starts with their user id.
const keyOf = (user: string, name: string) => `${user}:${name}`;
const writer = (key: string) => key.slice(0, key.indexOf(":"));

const isKept = (v: unknown): v is Kept => {
	const d = v as Kept | null;
	return (
		!!d &&
		typeof d === "object" &&
		typeof d.at === "number" &&
		typeof d.id === "string" &&
		d.id.length <= MAX_ID &&
		Number.isInteger(d.images) &&
		d.images >= 0 &&
		d.images <= MAX_IMAGES &&
		!!d.fields &&
		typeof d.fields === "object" &&
		!Array.isArray(d.fields) &&
		Object.values(d.fields).every(
			(f) => typeof f === "string" && f.length <= MAX_CHARS,
		)
	);
};

function load(): Record<string, Kept> {
	try {
		const all: unknown = JSON.parse(sessionStorage.getItem(DRAFTS_KEY) ?? "{}");
		if (!all || typeof all !== "object" || Array.isArray(all)) return {};
		return Object.fromEntries(Object.entries(all).filter(([, d]) => isKept(d)));
	} catch {
		return {};
	}
}

function store(all: Record<string, Kept>) {
	const kept = Object.entries(all)
		.sort(([, a], [, b]) => b.at - a.at)
		.slice(0, MAX_DRAFTS);
	try {
		if (kept.length)
			sessionStorage.setItem(
				DRAFTS_KEY,
				JSON.stringify(Object.fromEntries(kept)),
			);
		else sessionStorage.removeItem(DRAFTS_KEY);
	} catch {
		// Full or blocked: the draft lives on in the page only.
	}
}

export function readDraft(user: string, name: string): Draft | null {
	const d = load()[keyOf(user, name)];
	return d ? { fields: d.fields, id: d.id, images: d.images } : null;
}

/** Keeps the draft, or forgets it and its images given null; the oldest go past the cap. */
export function keepDraft(user: string, name: string, draft: Draft | null) {
	const key = keyOf(user, name);
	const all = load();
	delete all[key];
	if (draft) all[key] = { ...draft, at: Date.now() };
	else files.delete(key);
	store(all);
}

export const imagesOf = (user: string, name: string): readonly File[] =>
	files.get(keyOf(user, name)) ?? [];

export function keepImages(user: string, name: string, list: readonly File[]) {
	const key = keyOf(user, name);
	files.delete(key);
	if (list.length) files.set(key, list);
	for (const oldest of files.keys()) {
		if (files.size <= MAX_DRAFTS) break;
		files.delete(oldest);
	}
}

/** Forgets every draft but `keep`'s; with no one to keep, all of them. */
export function forgetDrafts(keep?: string) {
	for (const key of files.keys()) if (writer(key) !== keep) files.delete(key);
	if (!keep) {
		try {
			sessionStorage.removeItem(DRAFTS_KEY);
		} catch {
			// Blocked storage holds nothing to forget.
		}
		return;
	}
	const all = load();
	for (const key of Object.keys(all)) if (writer(key) !== keep) delete all[key];
	store(all);
}
