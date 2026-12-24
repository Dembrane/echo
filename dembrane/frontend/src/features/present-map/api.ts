import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type {
	LinkKind,
	MapLinkKinds,
	MapLinksRequest,
	PilotSnapshot,
	StakeholderData,
} from "@/features/report-v2/contract/present-map.gen";
import { pairKey } from "@/features/report-v2/engine/draw/edges";
import type { IndexEdge } from "@/features/report-v2/types";
import { bff } from "@/lib/bff";
import { ApiRequestError } from "@/lib/errors/read";

export const pilotPath = (projectId: string) =>
	`/present/projects/${encodeURIComponent(projectId)}/map-pilot`;

export function useStakeholders(
	projectId: string,
	enabled: boolean,
	slides = false,
) {
	const url = `${pilotPath(projectId)}/stakeholders`;
	return useQuery({
		enabled,
		gcTime: 0,
		networkMode: "always",
		queryFn: () =>
			bff.get<StakeholderData>(slides ? `${url}?view=slides` : url),
		queryKey: [
			"project",
			projectId,
			"map-pilot",
			"stakeholders",
			slides ? "slides" : "pairs",
		],
		refetchInterval: enabled ? 15_000 : false,
		refetchOnWindowFocus: "always",
		retry: false,
	});
}

type PilotAccess = { enabled: boolean; canProject: boolean };

export function usePilotAccess(projectId: string) {
	return useQuery({
		enabled: !!projectId,
		queryFn: () => bff.get<PilotAccess>(`${pilotPath(projectId)}/access`),
		queryKey: ["project", projectId, "map-pilot", "access"],
		retry: false,
		staleTime: 60_000,
	});
}

// Never use a previous project's results while a request is pending. A
// network error or a revoked session closes the view even on a refetch.
export function useHostSnapshot(projectId: string) {
	return useQuery({
		enabled: !!projectId,
		gcTime: 0,
		networkMode: "always",
		queryFn: async () => {
			const result = await bff.get<PilotSnapshot>(
				`${pilotPath(projectId)}/host`,
			);
			if (result.audience !== "host") throw new ApiRequestError(403, {});
			return result;
		},
		queryKey: ["project", projectId, "map-pilot", "host"],
		// A receipt can arrive before a host ever starts a live analysis.
		refetchInterval: ({ state }) =>
			state.data && !state.data.points.length ? 5000 : 15_000,
		refetchOnWindowFocus: "always",
		retry: false,
	});
}

/**
 * What each link on the host's own Map stands for, by `pairKey`. The kinds arrive in parts and
 * a link without one stays a plain line, so a slow or failed check never holds up the Map.
 * `wordingOf` ties a kind to the words it was read from: rewritten words lose it at once.
 */
export function useLinkKinds(
	projectId: string | undefined,
	entity: MapLinksRequest["entity"],
	edges: readonly IndexEdge[],
	wordingOf: ReadonlyMap<string, string>,
) {
	// The server takes this many at once.
	const asked = useMemo(() => edges.slice(0, 3000), [edges]);
	const wordings = useMemo(
		() =>
			asked.map((e) =>
				JSON.stringify([wordingOf.get(e.a), wordingOf.get(e.b)]),
			),
		[asked, wordingOf],
	);
	const { data } = useQuery({
		enabled: !!projectId && asked.length > 0,
		networkMode: "always",
		// A live session adds a point at a time. Keep the marks that still hold.
		placeholderData: keepPreviousData,
		queryFn: async () => {
			const { kinds, more } = await bff.post<MapLinkKinds>(
				`${pilotPath(projectId ?? "")}/links`,
				{ entity, pairs: asked.map((e) => [e.a, e.b]) },
			);
			return {
				byWording: new Map(
					kinds.flatMap((kind, i) =>
						kind ? [[wordings[i], kind] as const] : [],
					),
				),
				more,
			};
		},
		queryKey: ["project", projectId, "map-pilot", "links", entity, wordings],
		refetchInterval: ({ state }) => (state.data?.more ? 500 : false),
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: Number.POSITIVE_INFINITY,
	});
	return useMemo(() => {
		const kinds = new Map<string, LinkKind>();
		if (!projectId || !data) return kinds;
		for (const [i, edge] of asked.entries()) {
			const kind = data.byWording.get(wordings[i]);
			if (kind) kinds.set(pairKey(edge.a, edge.b), kind);
		}
		return kinds;
	}, [projectId, data, asked, wordings]);
}
