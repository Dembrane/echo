import { useQuery } from "@tanstack/react-query";
import { deletionApi, deletionKey, type LogFilters, type Scope } from "./api";

export const NO_LOG_FILTERS: LogFilters = { from: null, to: null, type: null };

/** One page of the destruction records. */
export const useDeletionLog = (
	scope: Scope,
	filters: LogFilters,
	page: number,
) =>
	useQuery({
		queryFn: () => deletionApi.log(scope, filters, page),
		queryKey: deletionKey(scope, "log", filters, page),
	});
