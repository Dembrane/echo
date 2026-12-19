import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	decideReceiptItem,
	editReceipt,
	editReceiptItem,
	generateReceiptBlock,
	getReceipt,
	markReceiptSeen,
	type ReceiptChange,
	type ReceiptItemEditBody,
	type ReceiptItemStatus,
	type ReceiptView,
	reviseReceiptItem,
	startReceipt,
	upgradeReceiptPopcorns,
} from "@/lib/api";
import { readApiError } from "@/lib/errors/read";
import { newerView } from "../receiptRules";

export const receiptQueryKey = (conversationId: string | undefined) =>
	["verify", "receipt", conversationId] as const;

/** Read as "no receipt": the recording screen asks for every conversation of a Verify project. */
const POLL_MS = 4000;
const DECISION_RETRIES = 3;

const busy = (view: ReceiptView | null | undefined) =>
	!!view &&
	(view.upgrade.state === "running" ||
		view.items.some((i) => i.revising_at !== null));

/**
 * The conversation's receipt, or null when there is none (or no access to it). Refetches
 * every 4 s while an upgrade or a voice rewrite runs.
 */
export const useReceipt = (
	conversationId: string | undefined,
	enabled = true,
) => {
	const queryClient = useQueryClient();
	const queryKey = receiptQueryKey(conversationId);
	return useQuery({
		enabled: enabled && !!conversationId,
		gcTime: 0,
		queryFn: async (): Promise<ReceiptView | null> => {
			if (!conversationId) return null;
			try {
				const view = await getReceipt(conversationId);
				return newerView(
					queryClient.getQueryData<ReceiptView | null>(queryKey),
					view,
				);
			} catch (error) {
				const { status } = readApiError(error);
				if (status === 401 || status === 403) return null;
				// A late "no receipt" never wipes one a write has put in the cache.
				if (status === 404)
					return queryClient.getQueryData<ReceiptView | null>(queryKey) ?? null;
				throw error;
			}
		},
		queryKey,
		refetchInterval: (query) => (busy(query.state.data) ? POLL_MS : false),
	});
};

/** A write: its answer enters the cache only when newer; a 409 reloads the receipt. */
const useReceiptWrite = <V>(
	conversationId: string,
	write: (variables: V) => Promise<ReceiptView>,
	retry?: (failureCount: number, error: unknown) => boolean,
) => {
	const queryClient = useQueryClient();
	const queryKey = receiptQueryKey(conversationId);
	return useMutation({
		mutationFn: write,
		// Offline mutation pausing otherwise leaves an editor waiting indefinitely.
		// Retry decisions with their revision, and return failed edits to the author.
		networkMode: "always",
		onError: (error) => {
			const { status } = readApiError(error);
			if (status === 401 || status === 403) {
				void queryClient.cancelQueries({ queryKey });
				queryClient.setQueryData(queryKey, null);
			}
			if (status === 409) void queryClient.invalidateQueries({ queryKey });
		},
		onSuccess: (view) => {
			queryClient.setQueryData<ReceiptView | null>(queryKey, (cached) =>
				newerView(cached, view),
			);
		},
		retry,
	});
};

export const useStartReceipt = (conversationId: string) =>
	useReceiptWrite<void>(conversationId, () => startReceipt(conversationId));

export const useGenerateReceiptBlock = (conversationId: string) =>
	useReceiptWrite(
		conversationId,
		(blockId: string) => generateReceiptBlock(conversationId, blockId),
		// Generation is idempotent for the same recording. Retry one interrupted draft,
		// never a refusal, an exhausted allowance or a participant's own edit.
		(count, error) => {
			const { network, status, code } = readApiError(error);
			return (
				count === 0 &&
				code !== "portal.ai_unavailable" &&
				code !== "verify.generation_failed" &&
				(network || (status ?? 0) >= 500)
			);
		},
	);

export const useUpgradeReceiptPopcorns = (conversationId: string) =>
	useReceiptWrite<void>(conversationId, () =>
		upgradeReceiptPopcorns(conversationId),
	);

export const useMarkReceiptSeen = (conversationId: string) =>
	useReceiptWrite(conversationId, (ids: string[]) =>
		markReceiptSeen(conversationId, ids),
	);

/** Looks right, Keep, Leave out, Put back. Retries three times while offline. */
export const useDecideReceiptItem = (conversationId: string) =>
	useReceiptWrite(
		conversationId,
		(v: { itemId: string; status: ReceiptItemStatus; rev: number }) =>
			decideReceiptItem(conversationId, v.itemId, {
				rev: v.rev,
				status: v.status,
			}),
		(failureCount, error) =>
			failureCount < DECISION_RETRIES && readApiError(error).network,
	);

export const useEditReceipt = (conversationId: string) =>
	useReceiptWrite(conversationId, (changes: ReceiptChange[]) =>
		editReceipt(conversationId, changes),
	);

export const useEditReceiptItem = (conversationId: string) =>
	useReceiptWrite(
		conversationId,
		({ itemId, ...body }: ReceiptItemEditBody & { itemId: string }) =>
			editReceiptItem(conversationId, itemId, body),
	);

/** The rewrite only; flushing the recording first is the deck's part. */
export const useReviseReceiptItem = (conversationId: string) =>
	useReceiptWrite(
		conversationId,
		({
			itemId,
			...body
		}: {
			itemId: string;
			card_shown_at: string;
			until: string;
			rev: number;
		}) => reviseReceiptItem(conversationId, itemId, body),
	);
