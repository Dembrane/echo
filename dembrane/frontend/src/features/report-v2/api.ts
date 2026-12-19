import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { z } from "zod4";
import type { FinalTranscriptData } from "@/components/conversation/sentences";
import { API_BASE_URL } from "@/config";
import { api, apiNoAuth } from "@/lib/api";
import { bff } from "@/lib/bff";
import {
	PublicReportV2,
	ReportV2Detail,
	ReportV2ProgressEvent,
	ReportV2Readiness,
	ReportV2Summary,
	type StoryFrom,
} from "./contract/contract.gen";

const MAX_PROGRESS_EVENTS = 40;

export const CreateReportV2Response = z.object({
	id: z.number().int(),
	status: z.literal("draft"),
});
export type CreateReportV2Response = z.infer<typeof CreateReportV2Response>;

export const AddPopcornsResponse = z.object({
	id: z.number().int(),
});
export type AddPopcornsResponse = z.infer<typeof AddPopcornsResponse>;

export const ReportV2SummaryList = z.array(ReportV2Summary);

// PATCH shares the v1 serializer, which returns bigint IDs as decimal strings.
export const UpdateReportV2Response = z.object({
	id: z
		.union([
			z.number(),
			z
				.string()
				.regex(/^[1-9]\d*$/)
				.transform(Number),
		])
		.pipe(z.number().int().positive()),
	show_portal_link: z.boolean().nullable().optional(),
	status: z.string(),
});
export type UpdateReportV2Response = z.infer<typeof UpdateReportV2Response>;

export const DeleteReportV2Response = z.object({
	deleted: z.boolean(),
});
export type DeleteReportV2Response = z.infer<typeof DeleteReportV2Response>;

export const PublicLatestReportWithKinds = z
	.object({
		id: z.number().int(),
		kind: z.string().nullable().optional(),
		project_id: z.string(),
		show_portal_link: z.boolean().nullable().optional(),
		status: z.string(),
	})
	.nullable();
export type PublicLatestReportWithKinds = z.infer<
	typeof PublicLatestReportWithKinds
>;

export type ReportV2StreamProgress =
	| ReportV2ProgressEvent
	| { type: "completed" }
	| { type: "failed" };

export type { ReportV2ProgressEvent };

export const reportV2Keys = {
	all: (projectId: string) => ["projects", projectId, "reports-v2"] as const,
	detail: (projectId: string, reportId: number) =>
		["projects", projectId, "reports-v2", reportId] as const,
	publicDetail: (projectId: string, reportId: number) =>
		["public-report-v2", projectId, reportId] as const,
	publicLatest: (projectId: string) =>
		["public-report-latest", projectId, "report,report_v2"] as const,
	readiness: (projectId: string) =>
		["projects", projectId, "reports-v2", "readiness"] as const,
	transcript: (conversationId: string) =>
		["conversations", conversationId, "final-transcript"] as const,
};

const reportHistory = z.union([
	z.object({
		permissions: z.object({
			generate: z.boolean(),
			manage: z.boolean(),
			publish: z.boolean(),
		}),
		reports: ReportV2SummaryList,
	}),
	// A server from before the permissions field can still show history.
	ReportV2SummaryList.transform((reports) => ({
		permissions: { generate: false, manage: false, publish: false },
		reports,
	})),
]);

export async function listReportsV2(projectId: string) {
	const data = await api.get<unknown, unknown>(
		`/v2/projects/${projectId}/reports-v2`,
		{ params: { include: "permissions" } },
	);
	return reportHistory.parse(data);
}

export async function getReportV2Detail(
	projectId: string,
	reportId: number,
): Promise<ReportV2Detail> {
	const data = await api.get<unknown, unknown>(
		`/v2/projects/${projectId}/reports-v2/${reportId}`,
	);
	return ReportV2Detail.parse(data);
}

export async function getReportV2Readiness(
	projectId: string,
): Promise<ReportV2Readiness> {
	const data = await api.get<unknown, unknown>(
		`/v2/projects/${projectId}/reports-v2/readiness`,
	);
	return ReportV2Readiness.parse(data);
}

export async function createReportV2(payload: {
	language?: string;
	projectId: string;
	userInstructions?: string | null;
	storyFrom?: StoryFrom;
	/** Other projects of the workspace the map covers too (decision B). */
	otherProjectIds?: readonly string[];
}): Promise<CreateReportV2Response> {
	const trimmed = payload.userInstructions?.trim();
	const data = await api.post<unknown, unknown>(
		`/v2/projects/${payload.projectId}/reports-v2`,
		{
			language: payload.language,
			project_ids: payload.otherProjectIds?.length
				? [...payload.otherProjectIds]
				: undefined,
			story_from: payload.storyFrom,
			user_instructions: trimmed ? trimmed : undefined,
		},
	);
	return CreateReportV2Response.parse(data);
}

export async function addPopcornsToReportV2(payload: {
	projectId: string;
	reportId: number;
}): Promise<AddPopcornsResponse> {
	const data = await api.post<unknown, unknown>(
		`/v2/projects/${payload.projectId}/reports-v2/${payload.reportId}/add-popcorns`,
	);
	return AddPopcornsResponse.parse(data);
}

export async function updateReportV2(
	projectId: string,
	reportId: number,
	payload: {
		show_portal_link?: boolean;
		status?: "published" | "archived";
	},
): Promise<UpdateReportV2Response> {
	const data = await api.patch<unknown, unknown>(
		`/projects/${projectId}/reports/${reportId}`,
		payload,
	);
	return UpdateReportV2Response.parse(data);
}

export async function deleteReportV2(
	projectId: string,
	reportId: number,
): Promise<DeleteReportV2Response> {
	const data = await api.delete<unknown, unknown>(
		`/projects/${projectId}/reports/${reportId}`,
	);
	return DeleteReportV2Response.parse(data);
}

export async function getPublicLatestReportWithKinds(
	projectId: string,
): Promise<PublicLatestReportWithKinds> {
	const data = await apiNoAuth.get<unknown, unknown>(
		`/participant/${projectId}/report/latest`,
		{ params: { kinds: "report,report_v2" } },
	);
	return PublicLatestReportWithKinds.parse(data);
}

export async function getPublicReportV2(
	projectId: string,
	reportId: number,
): Promise<PublicReportV2> {
	const data = await apiNoAuth.get<unknown, unknown>(
		`/participant/${projectId}/report-v2/${reportId}`,
	);
	return PublicReportV2.parse(data);
}

export async function getHostConversationTranscript(
	conversationId: string,
): Promise<FinalTranscriptData> {
	return bff.get<FinalTranscriptData>(
		`/conversations/${conversationId}/final-transcript`,
	);
}

export function useReportsV2(
	projectId: string | undefined,
	opts?: { enabled?: boolean },
) {
	return useQuery({
		enabled: Boolean(projectId) && (opts?.enabled ?? true),
		queryFn: () => listReportsV2(projectId ?? ""),
		queryKey: reportV2Keys.all(projectId ?? ""),
		refetchInterval: (query) =>
			query.state.data?.reports.some((report) => report.status === "draft")
				? 5000
				: false,
	});
}

export function useReportV2Detail(
	projectId: string | undefined,
	reportId: number | null | undefined,
	opts?: { enabled?: boolean },
) {
	return useQuery({
		enabled: Boolean(projectId && reportId) && (opts?.enabled ?? true),
		queryFn: () => getReportV2Detail(projectId ?? "", reportId ?? 0),
		queryKey: reportV2Keys.detail(projectId ?? "", reportId ?? 0),
	});
}

export function useReportV2Readiness(
	projectId: string | undefined,
	opts?: { enabled?: boolean },
) {
	return useQuery({
		enabled: Boolean(projectId) && (opts?.enabled ?? true),
		queryFn: () => getReportV2Readiness(projectId ?? ""),
		queryKey: reportV2Keys.readiness(projectId ?? ""),
	});
}

export function useCreateReportV2Mutation() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: createReportV2,
		onSuccess: async (_, vars) => {
			await queryClient.invalidateQueries({
				queryKey: reportV2Keys.all(vars.projectId),
			});
		},
	});
}

export function useAddPopcornsMutation() {
	return useMutation({
		mutationFn: addPopcornsToReportV2,
	});
}

export function useUpdateReportV2Mutation() {
	const queryClient = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: ({
			payload,
			projectId,
			reportId,
		}: {
			payload: {
				show_portal_link?: boolean;
				status?: "published" | "archived";
			};
			projectId: string;
			reportId: number;
		}) => updateReportV2(projectId, reportId, payload),
		onSettled: async (_, _error, vars) => {
			// A connection can drop after the server commits. Always reconcile the
			// selected report before enabling another publication attempt.
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: reportV2Keys.all(vars.projectId),
				}),
				queryClient.invalidateQueries({
					queryKey: ["projects", vars.projectId, "report"],
				}),
				queryClient.invalidateQueries({
					queryKey: ["projects", vars.projectId, "allReports"],
				}),
				queryClient.invalidateQueries({
					queryKey: reportV2Keys.publicLatest(vars.projectId),
				}),
				queryClient.invalidateQueries({
					queryKey: ["public-report-v2", vars.projectId],
				}),
			]);
		},
		onSuccess: (updated, vars) => {
			// Reflect the confirmed result immediately while refetching the whole
			// list, including whichever version was previously public.
			queryClient.setQueryData<ReportV2Detail>(
				reportV2Keys.detail(vars.projectId, vars.reportId),
				(old) =>
					old && updated.id === old.id
						? {
								...old,
								show_portal_link:
									updated.show_portal_link ?? old.show_portal_link,
								status:
									updated.status === "published" ||
									updated.status === "archived"
										? updated.status
										: old.status,
							}
						: old,
			);
		},
	});
}

export function useDeleteReportV2Mutation() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({
			projectId,
			reportId,
		}: {
			projectId: string;
			reportId: number;
		}) => deleteReportV2(projectId, reportId),
		onSuccess: (_, vars) => {
			queryClient.invalidateQueries({
				queryKey: reportV2Keys.all(vars.projectId),
			});
		},
	});
}

export function usePublicLatestReportWithKinds(projectId: string | undefined) {
	return useQuery({
		enabled: Boolean(projectId),
		queryFn: () => getPublicLatestReportWithKinds(projectId ?? ""),
		queryKey: reportV2Keys.publicLatest(projectId ?? ""),
	});
}

export function usePublicReportV2(
	projectId: string | undefined,
	reportId: number | null | undefined,
) {
	return useQuery({
		enabled: Boolean(projectId && reportId),
		gcTime: 0,
		queryFn: () => getPublicReportV2(projectId ?? "", reportId ?? 0),
		queryKey: reportV2Keys.publicDetail(projectId ?? "", reportId ?? 0),
		refetchOnWindowFocus: "always",
		retry: false,
	});
}

export function useHostConversationTranscript(
	conversationId: string | undefined,
) {
	return useQuery({
		enabled: Boolean(conversationId),
		queryFn: () => getHostConversationTranscript(conversationId ?? ""),
		queryKey: reportV2Keys.transcript(conversationId ?? ""),
		staleTime: 5 * 60 * 1000,
	});
}

/**
 * Streams generation progress for a Report v2 draft via the reused v1 SSE endpoint.
 * Validates each progress event with ReportV2ProgressEvent, drops invalid payloads,
 * and keeps the last 40 events in arrival order (newest last).
 */
export function useReportV2Progress(
	projectId: string | undefined,
	reportId: number | null,
) {
	const [progress, setProgress] = useState<ReportV2StreamProgress | null>(null);
	const [events, setEvents] = useState<ReportV2ProgressEvent[]>([]);
	const [isConnected, setIsConnected] = useState(false);
	const eventSourceRef = useRef<EventSource | null>(null);

	useEffect(() => {
		setProgress(null);
		setEvents([]);
		setIsConnected(false);
		if (!reportId || !projectId || typeof EventSource === "undefined") return;

		const eventSource = new EventSource(
			`${API_BASE_URL}/projects/${projectId}/reports/${reportId}/progress`,
			{ withCredentials: true },
		);
		eventSourceRef.current = eventSource;

		eventSource.addEventListener("progress", (ev: Event) => {
			if (!(ev instanceof MessageEvent)) return;
			try {
				const raw: unknown = JSON.parse(ev.data);
				if (!raw || typeof raw !== "object") return;
				const rawType = (raw as { type?: unknown }).type;
				if (rawType === "connected") {
					setIsConnected(true);
					return;
				}
				if (rawType === "completed" || rawType === "failed") {
					setProgress({ type: rawType });
					eventSource.close();
					return;
				}
				const parsed = ReportV2ProgressEvent.safeParse(raw);
				if (!parsed.success) return;
				setProgress(parsed.data);
				setEvents((prev) => [...prev, parsed.data].slice(-MAX_PROGRESS_EVENTS));
			} catch {
				// Ignore malformed SSE payloads.
			}
		});

		eventSource.addEventListener("heartbeat", () => {
			// Keepalive ping from the server.
		});

		eventSource.addEventListener("error", () => {
			setIsConnected(false);
		});

		return () => {
			eventSource.close();
			eventSourceRef.current = null;
		};
	}, [projectId, reportId]);

	return { events, isConnected, progress };
}
