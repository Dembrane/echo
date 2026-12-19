import { t } from "@lingui/core/macro";
import { useState } from "react";
import { toast } from "@/components/common/Toaster";
import type {
	ReceiptChange,
	ReceiptItemStatus,
	ReceiptItemView,
	ReceiptView,
} from "@/lib/api";
import { type Draft, draftOf, emptyDraft } from "../ReceiptCard";
import { useDecideReceiptItem, useEditReceipt } from "./receipt";

type Entry = {
	original: ReceiptItemView;
	draft: Draft;
	status: ReceiptItemStatus;
};

const initial = (item: ReceiptItemView): Entry => ({
	draft: draftOf(item),
	original: item,
	status: item.status,
});

const changed = ({ original, draft }: Entry) => {
	if ("phrase" in draft && original.block === "popcorn")
		return (
			draft.phrase !== original.phrase ||
			(draft.kind ?? original.kind) !== original.kind
		);
	if ("text" in draft && "text" in original)
		return draft.text !== original.text;
	return JSON.stringify(draft) !== JSON.stringify(draftOf(original));
};

const conflict = (entry: Entry, item?: ReceiptItemView) =>
	item?.rev !== entry.original.rev || item.status !== entry.original.status;

/** Keep only touched fields in memory. Refetches may update every other card as usual.
 * A decision is provisional in edit mode, including Put back and Keep. */
export function useReceiptEditor(
	conversationId: string,
	view?: ReceiptView | null,
) {
	const [drafts, setDrafts] = useState<Map<string, Entry> | null>(null);
	const [failed, setFailed] = useState(false);
	const save = useEditReceipt(conversationId);
	const decide = useDecideReceiptItem(conversationId);
	const busy = save.isPending || decide.isPending;
	const cancel = () => {
		setDrafts(null);
		setFailed(false);
	};
	const entries = Array.from(drafts?.values() ?? []);
	const invalid = entries.some(
		(e) => e.status !== "dropped" && emptyDraft(e.draft),
	);
	const stale = entries.some((e) => {
		const item = view?.items.find((i) => i.id === e.original.id);
		return conflict(e, item) || !!item?.revising_at;
	});
	const done = async () => {
		if (!drafts || invalid || stale || busy || !view) return;
		const changes: ReceiptChange[] = entries.map((e) => ({
			from: e.original.status,
			id: e.original.id,
			rev: e.original.rev,
			status: e.status,
			...(e.status !== "dropped" && changed(e) ? { edit: e.draft } : {}),
		}));
		setFailed(false);
		try {
			if (changes.length) await save.mutateAsync(changes);
			cancel();
		} catch {
			setFailed(true);
		}
	};

	const field = (item: ReceiptItemView) => {
		const entry = drafts?.get(item.id) ?? initial(item);
		const update = (patch: Partial<Entry>) => {
			setFailed(false);
			setDrafts((previous) => {
				if (!previous) return null;
				const result = new Map(previous);
				const next = { ...(result.get(item.id) ?? initial(item)), ...patch };
				if (!changed(next) && next.status === next.original.status)
					result.delete(item.id);
				else result.set(item.id, next);
				return result;
			});
		};
		return {
			change: (draft: Draft) => update({ draft }),
			choose: async (status: ReceiptItemStatus) => {
				if (drafts) return update({ status });
				try {
					await decide.mutateAsync({ itemId: item.id, rev: item.rev, status });
				} catch {
					toast.error(t`Your change was not saved. Try again.`);
				}
			},
			conflict: conflict(entry, item),
			disabled: busy || !!item.revising_at,
			draft: drafts ? entry.draft : null,
			keepMine: () => update({ original: item }),
			restore: () => update(initial(item)),
			status: entry.status,
		};
	};
	return {
		busy,
		cancel,
		done,
		editing: !!drafts,
		failed,
		field,
		invalid,
		stale,
		start: () => setDrafts(new Map()),
	};
}

export type ReceiptEditor = ReturnType<typeof useReceiptEditor>;
