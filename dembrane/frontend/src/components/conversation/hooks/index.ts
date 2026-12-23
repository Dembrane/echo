import { plural, t } from "@lingui/core/macro";
import {
	type UseQueryOptions,
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import posthog from "posthog-js";
import { useProjectChatContext } from "@/components/chat/hooks";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import {
	addChatContext,
	apiNoAuth,
	deleteChatContext,
	deleteConversationById,
	getConversationContentLink,
	getConversationEmails,
	getConversationTranscriptString,
	retranscribeConversation,
	selectAllContext,
} from "@/lib/api";
import { bff } from "@/lib/bff";
import { isFreeTierLimitError } from "@/lib/freeTier";
import type { ListQuery } from "@/lib/listQuery";
import { invalidateConversationCounts } from "@/lib/orgQueryKeys";
import { isChunkTranscribing } from "../isChunkTranscribing";
import type { FinalTranscriptData } from "../sentences";

type ConversationBffListParams = {
	search_text?: string;
	sort?:
		| "-created_at"
		| "created_at"
		| "-participant_name"
		| "participant_name"
		| "-duration"
		| "duration"
		| "-updated_at"
		| "updated_at";
	tag_ids?: string;
	verified_only?: true;
};

type ConversationQueryFilter = {
	conversation_artifacts?: {
		_some?: {
			approved_at?: {
				_nnull?: unknown;
			};
		};
	};
	tags?: {
		_some?: {
			project_tag_id?: {
				id?: {
					_in?: unknown;
				};
			};
		};
	};
};

const conversationQueryToBffParams = (
	query?: Partial<ListQuery<Conversation>>,
): ConversationBffListParams => {
	const params: ConversationBffListParams = {};
	const rawQuery = query as
		| {
				filter?: ConversationQueryFilter;
				search?: unknown;
				sort?: unknown;
		  }
		| undefined;

	const search = rawQuery?.search;
	if (typeof search === "string" && search.trim()) {
		params.search_text = search.trim();
	}

	const sort = Array.isArray(rawQuery?.sort)
		? rawQuery?.sort[0]
		: rawQuery?.sort;
	if (
		sort === "-created_at" ||
		sort === "created_at" ||
		sort === "-participant_name" ||
		sort === "participant_name" ||
		sort === "-duration" ||
		sort === "duration" ||
		sort === "-updated_at" ||
		sort === "updated_at"
	) {
		params.sort = sort;
	}

	const filter = rawQuery?.filter;
	const tagIds = filter?.tags?._some?.project_tag_id?.id?._in;
	if (Array.isArray(tagIds) && tagIds.length > 0) {
		params.tag_ids = tagIds.filter(Boolean).join(",");
	}

	if (filter?.conversation_artifacts?._some?.approved_at?._nnull) {
		params.verified_only = true;
	}

	return params;
};

type AddChatContextMutationContext = {
	conversationId?: string;
	optimisticId?: string;
	previousChatContext?: TProjectChatContext;
};

// A refetch reloads every loaded page, so stop once the parts can no longer change.
export const transcriptRefetchInterval = (
	isFinished: boolean,
	pages:
		| { chunks: Pick<ConversationChunk, "error" | "transcript">[] }[]
		| undefined,
	interval: number | false,
): number | false => {
	if (!isFinished) return interval;
	const isTranscribing = (pages ?? []).some((page) =>
		page.chunks.some(isChunkTranscribing),
	);
	return isTranscribing ? interval : false;
};

export const useInfiniteConversationChunks = (
	conversationId: string,
	options?: {
		initialLimit?: number;
		isFinished?: boolean;
		refetchInterval?: number | false;
	},
) => {
	const defaultOptions = {
		initialLimit: 10,
		refetchInterval: 30000,
	};

	const { initialLimit, isFinished, refetchInterval } = {
		...defaultOptions,
		...options,
	};

	return useInfiniteQuery({
		getNextPageParam: (lastPage: { nextOffset?: number }) =>
			lastPage.nextOffset,
		initialPageParam: 0,
		queryFn: async ({ pageParam = 0 }) => {
			const response = await bff.get<ConversationChunk[]>(
				`/conversations/${conversationId}/chunks`,
				{
					fields:
						"id,conversation_id,transcript,path,timestamp,error,audio_deleted_at",
					limit: initialLimit,
					offset: pageParam * initialLimit,
					sort: "timestamp",
				},
			);

			return {
				chunks: response,
				nextOffset:
					response.length === initialLimit ? pageParam + 1 : undefined,
			};
		},
		queryKey: ["conversations", conversationId, "chunks", "infinite"],
		refetchInterval: (query) =>
			isFinished === undefined
				? refetchInterval
				: transcriptRefetchInterval(
						isFinished,
						query.state.data?.pages,
						refetchInterval,
					),
	});
};

/**
 * The transcript made from the whole recording once the conversation is finished, with its
 * timed sentences and the merged audio. Until it exists the dashboard shows the live text,
 * so a finished conversation is asked again every half minute.
 */
export const useConversationFinalTranscript = (
	conversationId: string,
	isFinished: boolean,
) =>
	useQuery({
		queryFn: () =>
			bff.get<FinalTranscriptData>(
				`/conversations/${conversationId}/final-transcript`,
			),
		queryKey: ["conversations", conversationId, "final-transcript"],
		refetchInterval: (query) =>
			isFinished && !query.state.data?.available ? 30000 : false,
		// The audio link is signed for hours; a refetch hands out a fresh one.
		staleTime: 5 * 60 * 1000,
	});

export const useUpdateConversationByIdMutation = (
	opts: { onError?: (error: unknown) => void } = {},
) => {
	const queryClient = useQueryClient();
	return useMutation({
		// Set, it replaces the app-wide error toast.
		...(opts.onError && { onError: opts.onError }),
		mutationFn: ({
			id,
			payload,
		}: {
			id: string;
			payload: Partial<Conversation>;
		}) => bff.patch<Conversation>(`/conversations/${id}`, payload),
		onSuccess: (values, variables) => {
			queryClient.setQueryData(
				["conversations", variables.id],
				(oldData: Conversation | undefined) => {
					return {
						...oldData,
						...values,
					};
				},
			);
			queryClient.invalidateQueries({
				queryKey: ["conversations"],
			});
		},
	});
};

// you always need to provide all the tags
export const useUpdateConversationTagsMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({
			conversationId,
			projectId,
			projectTagIdList,
		}: {
			projectId: string;
			conversationId: string;
			projectTagIdList: string[];
		}) => {
			// Delegates add + remove delta to the server — it validates
			// every tag belongs to the project, computes the diff, and
			// returns the fresh junction list.
			await bff.post("/conversation-project-tags/replace", {
				conversation_id: conversationId,
				project_tag_ids: projectTagIdList,
			});
			// Project id is a side-channel for cache invalidation; the
			// server doesn't need it but we keep the arg name stable.
			void projectId;
			return bff.get<Conversation>(`/conversations/${conversationId}`);
		},
		onSuccess: (_values, variables) => {
			queryClient.invalidateQueries({
				queryKey: ["conversations", variables.conversationId],
			});
			queryClient.invalidateQueries({
				queryKey: ["projects", variables.projectId],
			});
		},
	});
};

export const useDeleteConversationByIdMutation = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({
			conversationId,
			deleteReports,
		}: {
			conversationId: string;
			deleteReports: boolean;
		}) => deleteConversationById(conversationId, { deleteReports }),
		onError: (error: Error) => {
			void notifyError(error);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ["projects"],
			});
			queryClient.invalidateQueries({
				queryKey: ["conversations"],
			});
			// Drop it from the live monitor without waiting for the next poll.
			queryClient.invalidateQueries({
				queryKey: ["v2", "conversation-monitor"],
			});
			invalidateConversationCounts(queryClient);
			toast.success("Conversation deleted");
		},
	});
};

export const useMoveConversationMutation = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			conversationId,
			targetProjectId,
		}: {
			conversationId: string;
			targetProjectId: string;
		}) => {
			await bff.post(`/conversations/${conversationId}/move`, {
				target_project_id: targetProjectId,
			});
		},
		onError: (error: Error) => {
			void notifyError(error);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["conversations"] });
			queryClient.invalidateQueries({ queryKey: ["projects"] });
			invalidateConversationCounts(queryClient);
			toast.success("Conversation moved successfully");
		},
	});
};

export const useAddChatContextMutation = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (payload: { chatId: string; conversationId?: string }) =>
			addChatContext(payload.chatId, {
				conversationId: payload.conversationId,
			}),
		mutationKey: ["chat-context", "add"],
		onError: (error, variables, context) => {
			posthog.captureException(error);
			const mutationContext = context as
				| AddChatContextMutationContext
				| undefined;

			// Only rollback the failed optimistic entry
			if (mutationContext?.optimisticId && mutationContext.conversationId) {
				queryClient.setQueryData(
					["chats", "context", variables.chatId],
					(oldData: TProjectChatContext | undefined) => {
						if (!oldData) return oldData;
						return {
							...oldData,
							conversations: oldData.conversations.filter(
								(conv) =>
									conv.conversation_id !== mutationContext.conversationId ||
									conv.optimisticId !== mutationContext.optimisticId,
							),
						};
					},
				);
			} else if (mutationContext?.previousChatContext) {
				// fallback: full rollback
				queryClient.setQueryData(
					["chats", "context", variables.chatId],
					mutationContext.previousChatContext,
				);
			}
			void notifyError(error);
		},
		onMutate: async (variables) => {
			// Cancel any outgoing refetches
			await queryClient.cancelQueries({
				queryKey: ["chats", "context", variables.chatId],
			});

			// Snapshot the previous value
			const previousChatContext = queryClient.getQueryData([
				"chats",
				"context",
				variables.chatId,
			]);

			// Optimistically update the chat context
			let optimisticId: string | undefined;
			queryClient.setQueryData(
				["chats", "context", variables.chatId],
				(oldData: TProjectChatContext | undefined) => {
					if (!oldData) return oldData;

					// If conversationId is provided, add it to the conversations array
					if (variables.conversationId) {
						const existingConversation = oldData.conversations.find(
							(conv) => conv.conversation_id === variables.conversationId,
						);

						if (!existingConversation) {
							optimisticId = `optimistic-${Date.now()}${Math.random()}`;
							return {
								...oldData,
								conversations: [
									...oldData.conversations,
									{
										conversation_id: variables.conversationId,
										conversation_participant_name: t`Loading...`,
										locked: false,
										optimisticId,
										token_usage: 0,
									},
								],
							};
						}
					}

					return oldData;
				},
			);

			// Return a context object with the snapshotted value
			return {
				conversationId: variables.conversationId ?? undefined,
				optimisticId,
				previousChatContext,
			};
		},
		onSettled: (_, __, variables) => {
			queryClient.invalidateQueries({
				queryKey: ["chats", "context", variables.chatId],
			});
		},
		onSuccess: () => {
			toast.success(t`Conversation added to chat`);
		},
	});
};

export const useDeleteChatContextMutation = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (payload: { chatId: string; conversationId?: string }) =>
			deleteChatContext(payload.chatId, payload.conversationId),
		mutationKey: ["chat-context", "delete"],
		onError: (error, variables, context) => {
			posthog.captureException(error);
			// Only rollback the failed optimistic entry
			const conversationId = (context as { conversationId?: string })
				?.conversationId;
			const previousChatContext = (
				context as { previousChatContext?: TProjectChatContext }
			)?.previousChatContext;

			if (conversationId) {
				queryClient.setQueryData(
					["chats", "context", variables.chatId],
					(oldData: TProjectChatContext | undefined) => {
						if (!oldData) return oldData;

						const removedConversation = (
							previousChatContext as TProjectChatContext | undefined
						)?.conversations?.find(
							(conv) => conv.conversation_id === conversationId,
						);

						if (removedConversation) {
							return {
								...oldData,
								conversations: [
									...oldData.conversations,
									{
										...removedConversation,
									},
								],
							};
						}

						return oldData;
					},
				);
			} else if (previousChatContext) {
				// fallback: full rollback
				queryClient.setQueryData(
					["chats", "context", variables.chatId],
					previousChatContext,
				);
			}

			void notifyError(error);
		},
		onMutate: async (variables) => {
			// Cancel any outgoing refetches
			await queryClient.cancelQueries({
				queryKey: ["chats", "context", variables.chatId],
			});

			// Snapshot the previous value
			const previousChatContext = queryClient.getQueryData([
				"chats",
				"context",
				variables.chatId,
			]);

			// Optimistically update the chat context
			queryClient.setQueryData(
				["chats", "context", variables.chatId],
				(oldData: TProjectChatContext | undefined) => {
					if (!oldData) return oldData;

					// If conversationId is provided, remove it from the conversations array
					if (variables.conversationId) {
						const conversationToRemove = oldData.conversations.find(
							(conv) => conv.conversation_id === variables.conversationId,
						);

						if (conversationToRemove) {
							return {
								...oldData,
								conversations: oldData.conversations.filter(
									(conv) => conv.conversation_id !== variables.conversationId,
								),
							};
						}
					}

					return oldData;
				},
			);

			// Return a context object with the snapshotted value
			return {
				conversationId: variables.conversationId ?? undefined,
				previousChatContext,
			};
		},
		onSettled: (_, __, variables) => {
			queryClient.invalidateQueries({
				queryKey: ["chats", "context", variables.chatId],
			});
		},
		onSuccess: () => {
			toast.success(t`Conversation removed from chat`);
		},
	});
};

export const useClearChatContextMutation = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (payload: {
			chatId: string;
			conversationIds: string[];
		}) => {
			const results = await Promise.allSettled(
				payload.conversationIds.map((conversationId) =>
					deleteChatContext(payload.chatId, conversationId),
				),
			);
			const failed = results.filter((result) => result.status === "rejected");
			return {
				cleared: results.length - failed.length,
				failed,
				total: results.length,
			};
		},
		mutationKey: ["chat-context", "clear"],
		onError: (error) => {
			posthog.captureException(error);
			toast.error(t`Failed to clear conversations`);
		},
		onSettled: (_, __, variables) => {
			queryClient.invalidateQueries({
				queryKey: ["chats", "context", variables.chatId],
			});
		},
		onSuccess: ({ cleared, failed, total }) => {
			if (failed.length === 0) {
				toast.success(t`Conversations cleared`);
				return;
			}
			for (const failure of failed) {
				posthog.captureException(failure.reason);
			}
			if (cleared === 0) {
				toast.error(t`Failed to clear conversations`);
				return;
			}
			toast.error(
				plural(total, {
					one: `Cleared ${cleared} of # conversation`,
					other: `Cleared ${cleared} of # conversations`,
				}),
			);
		},
	});
};

export const useSelectAllContextMutation = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (payload: {
			chatId: string;
			projectId: string;
			tagIds?: string[];
			verifiedOnly?: boolean;
			searchText?: string;
		}) =>
			selectAllContext(payload.chatId, payload.projectId, {
				searchText: payload.searchText,
				tagIds: payload.tagIds,
				verifiedOnly: payload.verifiedOnly,
			}),
		onSettled: (_, __, variables) => {
			queryClient.invalidateQueries({
				queryKey: ["chats", "context", variables.chatId],
			});
			// Also invalidate the remaining conversations count query
			queryClient.invalidateQueries({
				queryKey: [
					"projects",
					variables.projectId,
					"chats",
					variables.chatId,
					"remaining-conversations-count",
				],
			});
		},
	});
};

export const useConversationChunkContentUrl = (
	conversationId: string,
	chunkId: string,
	enabled = true,
) => {
	return useQuery({
		enabled,
		gcTime: 1000 * 60 * 60, // 1 hour
		queryFn: async () => {
			// Relative to the axios baseURL: the link helper prefixes it too,
			// which doubles to /api/api locally where the base is relative.
			const url = `/conversations/${conversationId}/chunks/${chunkId}/content?return_url=true`;
			return apiNoAuth.get<unknown, string>(url);
		},
		queryKey: ["conversation", conversationId, "chunk", chunkId, "audio-url"],
		staleTime: 1000 * 60 * 30, // 30 minutes
	});
};

export const useConversationContentUrl = (
	conversationId: string,
	enabled = true,
) => {
	return useQuery({
		enabled,
		gcTime: 1000 * 60 * 60, // 1 hour
		queryFn: async () => {
			const url = getConversationContentLink(conversationId, true);
			return url;
		},
		queryKey: ["conversation", conversationId, "merged-audio-url"],
		staleTime: 1000 * 60 * 30, // 30 minutes
	});
};

export const useRetranscribeConversationMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({
			conversationId,
			newConversationName,
			usePiiRedaction,
			attachVerifiedArtifacts,
		}: {
			conversationId: string;
			newConversationName: string;
			usePiiRedaction: boolean;
			attachVerifiedArtifacts?: boolean;
		}) => {
			const res = await retranscribeConversation(
				conversationId,
				newConversationName,
				usePiiRedaction,
				attachVerifiedArtifacts,
			);
			// The endpoint answers most failures with 200 and status "error": treat those as
			// failures so the person sees one.
			if (res?.status !== "success" || !res.new_conversation_id)
				throw new Error(res?.message || "Retranscribe failed");
			return res;
		},
		onError: (error) => {
			// The modal opens the AI wall for a used-up budget.
			if (isFreeTierLimitError(error) === "ai_budget") return;
			toast.error(t`Failed to retranscribe conversation. Please try again.`);
			console.error("Retranscribe error:", error);
		},
		onSuccess: (_data) => {
			// Invalidate all conversation related queries
			queryClient.invalidateQueries({
				queryKey: ["conversations"],
			});
		},
	});
};

export const useGetConversationTranscriptStringMutation = () => {
	return useMutation({
		mutationFn: (conversationId: string) =>
			getConversationTranscriptString(conversationId),
	});
};

export const useConversationChunks = (
	conversationId: string,
	refetchInterval: number | false = 10000,
	fields: string[] = ["id"],
) => {
	return useQuery({
		queryFn: () =>
			bff.get<unknown[]>(`/conversations/${conversationId}/chunks`, {
				fields: fields.join(","),
				limit: 1,
				sort: "timestamp",
			}),
		queryKey: ["conversations", conversationId, "chunks"],
		refetchInterval,
	});
};

export const useConversationEmails = (
	conversationId: string,
	enabled = true,
) => {
	return useQuery({
		enabled: enabled && !!conversationId,
		queryFn: () => getConversationEmails(conversationId),
		queryKey: ["conversations", conversationId, "emails"],
	});
};

/** Ongoing: a portal session, not finished, with a chunk newer than the cutoff. */
export const isLiveConversation = (
	conversation: Partial<
		Pick<Conversation, "source" | "last_chunk_at" | "is_finished">
	>,
	cutoffTime: Date,
) =>
	["PORTAL_AUDIO", "PORTAL_TEXT"].includes(conversation.source ?? "") &&
	!conversation.is_finished &&
	!!conversation.last_chunk_at &&
	new Date(conversation.last_chunk_at) > cutoffTime;

export const useConversationsByProjectId = (
	projectId: string,
	loadChunks?: boolean,
	// unused
	loadWhereTranscriptExists?: boolean,
	query?: Partial<ListQuery<Conversation>>,
	filterBySource?: string[],
) => {
	const TIME_INTERVAL_SECONDS = 30;

	return useQuery({
		queryFn: async () => {
			void loadWhereTranscriptExists;
			const params = conversationQueryToBffParams(query);
			const conversations = await bff.get<Conversation[]>("/conversations", {
				include_chunks: Boolean(loadChunks),
				include_tags: true,
				limit: 1000,
				project_id: projectId,
				sources: filterBySource?.join(","),
				...params,
			});
			return conversations;
		},
		queryKey: [
			"projects",
			projectId,
			"conversations",
			loadChunks ? "chunks" : "no-chunks",
			loadWhereTranscriptExists ? "transcript" : "no-transcript",
			query,
			filterBySource,
		],
		refetchInterval: 30000,
		select: (data) => {
			// Add live field based on the server-derived last_chunk_at
			const cutoffTime = new Date(Date.now() - TIME_INTERVAL_SECONDS * 1000);

			if (data.length === 0) return [];

			return data.map((conversation) => ({
				...conversation,
				live: isLiveConversation(conversation, cutoffTime),
			}));
		},
	});
};

export const CONVERSATION_FIELDS_WITHOUT_PROCESSING_STATUS: NonNullable<
	ListQuery<Conversation>["fields"]
> = [
	"id",
	"created_at",
	"updated_at",
	"project_id",
	"participant_name",
	"participant_email",
	"title",
	"tags",
	"summary",
	"source",
	"chunks",
	"duration",
	"is_finished",
	"is_audio_processing_finished",
	"is_anonymized",
	"linked_conversations",
	"linking_conversations",
];

export const useConversationById = ({
	conversationId,
	loadConversationChunks = false,
	query = {},
	useQueryOpts = {
		// A deleted conversation answers 404 for good; stop asking.
		refetchInterval: (q) => (q.state.status === "error" ? false : 10000),
	},
}: {
	conversationId: string;
	loadConversationChunks?: boolean;
	// query overrides the default query and loadChunks
	query?: Partial<ListQuery<Conversation>>;
	useQueryOpts?: Partial<UseQueryOptions<Conversation>>;
}) => {
	return useQuery({
		queryFn: async () => {
			void query; // reserved for future fields param on BFF
			return bff.get<Conversation>(`/conversations/${conversationId}`, {
				include_chunks: loadConversationChunks,
				include_tags: true,
			});
		},
		queryKey: ["conversations", conversationId, loadConversationChunks, query],
		...useQueryOpts,
	});
};

export const useInfiniteConversationsByProjectId = (
	projectId: string,
	loadChunks?: boolean,
	// unused
	loadWhereTranscriptExists?: boolean,
	query?: Partial<ListQuery<Conversation>>,
	filterBySource?: string[],
	options?: {
		initialLimit?: number;
	},
) => {
	const { initialLimit = 15 } = options ?? {};
	const TIME_INTERVAL_SECONDS = 30;

	return useInfiniteQuery({
		getNextPageParam: (lastPage: { nextOffset?: number }) =>
			lastPage.nextOffset,
		initialPageParam: 0,
		queryFn: async ({ pageParam = 0 }) => {
			const params = conversationQueryToBffParams(query);
			const conversations = await bff.get<Conversation[]>("/conversations", {
				include_chunks: Boolean(loadChunks),
				include_tags: true,
				limit: initialLimit,
				offset: pageParam * initialLimit,
				project_id: projectId,
				sources: filterBySource?.join(","),
				transcript_required: Boolean(loadWhereTranscriptExists),
				...params,
			});

			return {
				conversations: conversations,
				nextOffset:
					conversations.length === initialLimit ? pageParam + 1 : undefined,
			};
		},
		queryKey: [
			"projects",
			projectId,
			"conversations",
			"infinite",
			loadChunks ? "chunks" : "no-chunks",
			loadWhereTranscriptExists ? "transcript" : "no-transcript",
			query,
			filterBySource,
		],
		refetchInterval: 30000,
		select: (data) => {
			// Add live field based on the server-derived last_chunk_at
			const cutoffTime = new Date(Date.now() - TIME_INTERVAL_SECONDS * 1000);

			return {
				...data,
				pages: data.pages.map((page) => ({
					...page,
					conversations: page.conversations.map((conversation) => ({
						...conversation,
						live: isLiveConversation(conversation, cutoffTime),
					})),
				})),
			};
		},
	});
};

export const useConversationsCountByProjectId = (
	projectId: string,
	query?: Partial<ListQuery<Conversation>>,
) => {
	return useQuery({
		queryFn: async () => {
			const params = conversationQueryToBffParams(query);
			const { count } = await bff.get<{ count: number }>(
				"/conversations/count",
				{ project_id: projectId, ...params },
			);
			return count;
		},
		queryKey: ["projects", projectId, "conversations", "count", query],
	});
};

export const useRemainingConversationsCount = (
	projectId: string,
	chatId: string | undefined,
	filters?: {
		tagIds?: string[];
		verifiedOnly?: boolean;
		searchText?: string;
	},
	options?: {
		enabled?: boolean;
	},
) => {
	const chatContextQuery = useProjectChatContext(chatId ?? "");

	return useQuery({
		// Wait for chat context to be loaded before running this query
		enabled:
			!!chatId &&
			!!projectId &&
			!chatContextQuery.isLoading &&
			chatContextQuery.data !== undefined &&
			options?.enabled !== false,
		queryFn: async () => {
			const conversationsInContext = chatContextQuery.data?.conversations ?? [];
			const conversationIdsInContext = Array.from(
				new Set(conversationsInContext.map((c) => c.conversation_id)),
			);
			const { count } = await bff.get<{ count: number }>(
				"/conversations/remaining-count",
				{
					exclude_ids:
						conversationIdsInContext.length > 0
							? conversationIdsInContext.join(",")
							: undefined,
					project_id: projectId,
					search_text: filters?.searchText?.trim() || undefined,
					tag_ids:
						filters?.tagIds && filters.tagIds.length > 0
							? filters.tagIds.join(",")
							: undefined,
					verified_only: filters?.verifiedOnly ? true : undefined,
				},
			);
			return count;
		},
		queryKey: [
			"projects",
			projectId,
			"chats",
			chatId,
			"remaining-conversations-count",
			filters,
			// Include the conversation IDs in context in the query key so it refetches when context changes
			chatContextQuery.data?.conversations
				?.map((c) => c.conversation_id)
				.sort(),
		],
	});
};

export const useConversationHasTranscript = (
	conversationId: string,
	refetchInterval = 10000,
	enabled = true,
) => {
	return useQuery({
		enabled: enabled,
		queryFn: async () => {
			const { count } = await bff.get<{ count: number }>(
				`/conversations/${conversationId}/chunk-count`,
				{ transcript_required: true },
			);
			return count;
		},
		queryKey: ["conversations", conversationId, "chunks", "transcript-count"],
		refetchInterval,
	});
};
