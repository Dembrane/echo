import { useState } from "react";

const KEY = "dembrane.support.staff.views";

export interface SavedView {
	name: string;
	/** The list's address query, metrics left out. */
	params: string;
}

function read(): SavedView[] {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
		return Array.isArray(v)
			? v.filter(
					(x): x is SavedView =>
						typeof x?.name === "string" && typeof x?.params === "string",
				)
			: [];
	} catch {
		return [];
	}
}

/** The same filters in a stable order, so a view knows when it is showing. */
export function viewParams(params: URLSearchParams): string {
	const keep = new URLSearchParams(
		[...params].filter(([k, v]) => k !== "metrics" && v !== ""),
	);
	keep.sort();
	return keep.toString();
}

/** Views staff saved in this browser; kept for the visit when storage is refused. */
export function useSavedViews() {
	const [views, setViews] = useState(read);
	const write = (next: SavedView[]) => {
		setViews(next);
		try {
			localStorage.setItem(KEY, JSON.stringify(next));
		} catch {
			// Kept for this visit only.
		}
	};
	return {
		remove: (name: string) => write(views.filter((v) => v.name !== name)),
		save: (name: string, params: string) =>
			write([...views.filter((v) => v.name !== name), { name, params }]),
		views,
	};
}
