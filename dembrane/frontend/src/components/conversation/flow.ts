import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	api,
	type ReceiptItemStatus,
	type ReceiptItemView,
	type ReceiptPopcornSnapshot,
	type ReceiptRowsSnapshot,
	type ReceiptTextSnapshot,
	type ReceiptVersionSource,
	type VerificationArtifact,
} from "@/lib/api";

export type AbridgedTranscript = {
	type: "abridged_transcript";
	id: string;
	text: string;
	created_at: string;
};
export type Snapshot =
	| (ReceiptTextSnapshot & { left_out?: string[] })
	| ReceiptPopcornSnapshot
	| ReceiptRowsSnapshot;
type Wording = { rev: number; snapshot: Snapshot };
export type Version = Wording & {
	at: string;
	source: ReceiptVersionSource;
	feedback?: {
		about_rev: number;
		approximate?: boolean;
		from: string;
		until: string;
		text: string | null;
	};
};
export type Outcome = {
	id: string;
	block: ReceiptItemView["block"];
	label: string | null;
	status: ReceiptItemStatus | null;
	versions: Version[];
	current?: Wording;
};
export type QuestionSignal =
	| "positive"
	| "negative"
	| "repetitive"
	| "unclear"
	| "intrusive"
	| "off_topic";
export type FlowEvent = {
	at: string;
	discussion?: { text: string; until: string; approximate: boolean };
} & (
	| {
			type: "explore";
			source: "host" | "ai";
			text: string | null;
			rating: "good" | "bad" | null;
			feedback?: QuestionSignal[];
	  }
	| {
			type: "format_feedback";
			outcome_id: string;
			rating: "up" | "down" | null;
	  }
	| { type: "verify_started" }
	| ({ item_id: string; rev: number } & (
			| { type: "shown" | "skipped" | "version" }
			| { type: "decision"; status: ReceiptItemStatus }
	  ))
);
export type ConversationFlow = {
	abridged_transcript: AbridgedTranscript | null;
	has_transcript: boolean;
	artifacts: VerificationArtifact[];
	events: FlowEvent[];
	outcomes: Outcome[];
};

const flowKey = (id: string) => ["conversations", id, "flow"] as const;
export const useConversationFlow = (
	id: string,
	enabled: boolean,
	finished: boolean,
) =>
	useQuery({
		enabled: !!id && enabled,
		gcTime: 0,
		queryFn: ({ signal }) =>
			api.get<unknown, ConversationFlow>(
				`/v2/conversations/${encodeURIComponent(id)}/flow`,
				{ signal },
			),
		queryKey: flowKey(id),
		// Finish, the final transcript and the last receipt edits land in separate requests.
		// Reconcile briefly after Finish without polling historical recordings forever.
		refetchInterval: ({ state }) =>
			!finished ||
			(state.data?.has_transcript === false && state.dataUpdateCount < 4)
				? 15000
				: false,
		retry: 1,
	});

export const useGenerateAbridgement = (
	id: string,
	onError: (error: Error) => void,
) => {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () =>
			api.post<unknown, AbridgedTranscript>(
				`/v2/conversations/${encodeURIComponent(id)}/abridged-transcript`,
			),
		mutationKey: ["abridgement", id],
		onError,
		onSuccess: async (outcome) => {
			// A read started before generation must not replace the new selection.
			await client.cancelQueries({ queryKey: flowKey(id) });
			client.setQueryData<ConversationFlow>(
				flowKey(id),
				(flow) => flow && { ...flow, abridged_transcript: outcome },
			);
		},
		retry: false,
	});
};
