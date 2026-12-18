import { byEnv } from "@/config";

/**
 * Report v2 (the report map) in the dashboard: the sidebar entry and the route. On locally,
 * on staging and on PR previews ("testing"), off in production until the server's
 * ENABLE_REPORT_V2 is on there too. A published v2 report is always readable.
 */
export const ENABLE_REPORT_V2 = byEnv(
	{ local: true, staging: true, testing: true },
	false,
);
