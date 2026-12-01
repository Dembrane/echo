// Unsent support writing, kept per tab so leaving a page or closing a dialog loses none of it.
export const DRAFTS_KEY = "dembrane.support.drafts";
const MAX_DRAFTS = 20;
const MAX_CHARS = 10_000;
const MAX_ID = 64;

/** What is written, by field, and the id it will be sent with. */
export type Draft = { id: string; fields: Record<string, string> };
type Kept = Draft & { at: number };

const isKept = (v: unknown): v is Kept => {
	const d = v as Kept | null;
	return (
		!!d &&
		typeof d === "object" &&
		typeof d.at === "number" &&
		typeof d.id === "string" &&
		d.id.length <= MAX_ID &&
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

export function readDraft(name: string): Draft | null {
	const d = load()[name];
	return d ? { fields: d.fields, id: d.id } : null;
}

/** Keeps the draft, or forgets it given null; the oldest go past the cap. */
export function keepDraft(name: string, draft: Draft | null): void {
	const all = load();
	delete all[name];
	if (draft) all[name] = { ...draft, at: Date.now() };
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

export function forgetDrafts(): void {
	try {
		sessionStorage.removeItem(DRAFTS_KEY);
	} catch {
		// Blocked storage holds nothing to forget.
	}
}
