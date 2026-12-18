import { apiNoAuth } from "@/lib/api";
import type { PopcornMapView } from "./types";

/** The project's map, read with a receipt's share token (in a header, never in the address). */
export const getPopcornMap = (token: string, projectId: string) =>
	apiNoAuth.get<unknown, PopcornMapView>("/verify/receipt/shared/map", {
		headers: { "X-Receipt-Share": token },
		params: { project_id: projectId },
	});
