import { useQuery } from "@tanstack/react-query";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { bff } from "@/lib/bff";
import { ApiRequestError } from "@/lib/errors/read";

export const pilotPath = (projectId: string) =>
	`/present/projects/${encodeURIComponent(projectId)}/map-pilot`;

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
		refetchInterval: 15_000,
		refetchOnWindowFocus: "always",
		retry: false,
	});
}
