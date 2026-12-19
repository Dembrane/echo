import type { ReceiptView } from "@/lib/api";

/**
 * Rules the recording screen and the deck share. A file of its own: the recording screen is
 * in the first load and must not import the deck.
 */

/** The old finish threshold can be reached with unchecked cards still in
 * the deck. A completed review has no open cards or outstanding blocks. */
export const reviewComplete = (view: ReceiptView | null | undefined): boolean =>
	!!view &&
	!view.preparing &&
	view.items.length > 0 &&
	view.plan.every(({ id }) => view.blocks.includes(id)) &&
	view.items.every((item) => item.status !== "pending" && !item.revising_at);

/**
 * The view the cache keeps. Several receipt requests run at once and answer out of order,
 * so a view replaces the cached one only when its `seq` is higher.
 *
 * Two fields follow the server's clock without a write, so they change at the same `seq`:
 * a `revising_at` past its age is sent as null, and `upgrade.due` turns true when a
 * running upgrade goes stale. A view of the same `seq` is taken when either happened,
 * so the 4 s refetch stops and the stale upgrade is claimed again.
 */
export const newerView = (
	cached: ReceiptView | null | undefined,
	next: ReceiptView,
): ReceiptView => {
	if (!cached || next.seq > cached.seq) return next;
	if (next.seq < cached.seq) return cached;
	const revisingCleared = cached.items.some(
		(c) =>
			c.revising_at !== null &&
			next.items.find((n) => n.id === c.id)?.revising_at === null,
	);
	const upgradeDue = next.upgrade.due && !cached.upgrade.due;
	return revisingCleared || upgradeDue ? next : cached;
};
