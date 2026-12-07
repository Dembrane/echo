import type { Crumb, StaffTicket } from "./api";
import { appPath, crumbLabel } from "./labels";

export type Visit = NonNullable<StaffTicket["trail"]>["pages"][number];
export type ShownError = NonNullable<StaffTicket["trail"]>["errors"][number];
export type Link = {
	label: string;
	to: string;
	kind: Crumb["kind"];
	open: boolean;
};

// Named places; a page no longer named falls back to its own path.
export function placeLinks(crumbs: Crumb[], path: string | null): Link[] {
	const named = crumbs.flatMap((c) => {
		const to = appPath(c.path);
		return to
			? [{ kind: c.kind, label: crumbLabel(c), open: c.open !== false, to }]
			: [];
	});
	const page = appPath(path);
	return named.length
		? named
		: page
			? [{ kind: "page" as const, label: page, open: true, to: page }]
			: [];
}

/** A visit's place as one line: "Org › Workspace › Page", else its path. */
export const visitLabel = (p: Visit) =>
	placeLinks(p.crumbs, p.path)
		.map((l) => l.label)
		.join(" › ") || p.path;

// Each error goes under the latest visit to its page at or before it was shown.
export function pinErrors(pages: Visit[], errors: ShownError[]) {
	const pinned = pages.map(() => [] as ShownError[]);
	const loose: ShownError[] = [];
	for (const e of errors) {
		const same = pages.flatMap((p, i) => (p.path === e.path ? [i] : []));
		const i =
			[...same].reverse().find((j) => (pages[j]?.at ?? "") <= e.at) ??
			same.at(-1);
		if (i === undefined) loose.push(e);
		else pinned[i]?.push(e);
	}
	return { loose, pinned };
}

/** Back-to-back visits to one place; `first` and `last` index the trail's pages. */
export type TrailRun = {
	page: Visit;
	count: number;
	first: number;
	last: number;
};

/** Collapses back-to-back visits with the same label; A, B, A stays three runs. */
export function trailRuns(pages: Visit[]): TrailRun[] {
	const runs: (TrailRun & { label: string })[] = [];
	pages.forEach((page, i) => {
		const label = visitLabel(page);
		const prev = runs.at(-1);
		if (prev && prev.label === label) {
			prev.count++;
			prev.last = i;
		} else runs.push({ count: 1, first: i, label, last: i, page });
	});
	return runs.map(({ label: _, ...r }) => r);
}
