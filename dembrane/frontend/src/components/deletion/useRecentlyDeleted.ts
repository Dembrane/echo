import { useQuery } from "@tanstack/react-query";
import { deletionApi, deletionKey, type Scope } from "./api";

/** What can still be restored: a workspace's items, or an organisation's workspaces. */
export const useRecentlyDeleted = (scope: Scope, page = 1) =>
	useQuery({
		queryFn: async () => {
			if ("workspaceId" in scope)
				return deletionApi.recentlyDeleted(scope.workspaceId, page);
			const found = await deletionApi.deletedWorkspaces(scope.orgId);
			return {
				...found,
				page: 1,
				page_size: found.items.length || 1,
				total: found.items.length,
			};
		},
		queryKey: deletionKey(scope, "recently-deleted", page),
		// A running deletion finishes on its own; look again until it has.
		refetchInterval: (q) =>
			q.state.data?.items.some((i) => i.destroying) ? 5000 : false,
	});
