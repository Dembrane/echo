import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";

export interface V2MeData {
	id: string | null;
	directus_user_id: string;
	email: string;
	display_name: string;
	avatar: string | null;
	onboarding_completed: boolean;
	orgs: Array<{
		id: string;
		name: string;
		role: string;
		is_partner?: boolean;
	}>;
	has_pending_invites: boolean;
	// Came to dembrane through an invite (one existed before the account did).
	is_invited?: boolean;
	// Gates internal-only UI (workspace tier-set, future audit controls).
	// Requires staff eligibility, an active grant and a verified session.
	is_staff: boolean;
	// The staff policies the caller may use. Being staff alone grants none.
	staff_policies?: string[];
	// Of those, the ones held read only: the server refuses any change made with them.
	staff_read_only?: string[];
	// An Administrator whose session was not made with the authenticator code: no staff access
	// until they sign in again with it.
	staff_needs_second_factor?: boolean;
	// An idle staff session retains only ordinary customer access. The local
	// deadline uses a server duration, so it needs no clock synchronisation.
	staff_locked?: boolean;
	staffIdleDeadline?: number;
	// True if the user has projects from before workspaces existed. Drives
	// the onboarding split: new users (false) see signup-time organisation name;
	// legacy users (true) see the migration screen copy.
	has_legacy_projects: boolean;
	// Post-register questionnaire answers (ISSUE-012). Null until submitted.
	// Drives whether the (required but non-blocking) questions step is shown.
	onboarding_answer_json: {
		version: string;
		data: Array<Record<string, unknown>>;
	} | null;
	// Training (ISSUE-020): per-user license status + the high-risk flag that,
	// with no active license, drives the non-blocking Inbox nudge (ISSUE-014).
	training_status?: {
		trained: boolean;
		trained_until: string | null;
		expiring_soon: boolean;
	};
	high_risk_context?: boolean;
	settings: Record<string, unknown>;
}

export const V2_ME_KEY = ["v2", "me"] as const;

export async function fetchV2Me(): Promise<V2MeData | null> {
	const start = Date.now();
	const res = await fetch(`${API_BASE_URL}/v2/me`, {
		credentials: "include",
	});
	if (!res.ok) return null;
	const me = (await res.json()) as
		| (V2MeData & { staff_idle_ms?: number })
		| null;
	if (!me?.is_staff || me.staff_idle_ms === undefined) return me;
	const { staff_idle_ms, ...profile } = me;
	return { ...profile, staffIdleDeadline: staffDeadline(start, staff_idle_ms) };
}

export function staffDeadline(start: number, duration: unknown) {
	return typeof duration === "number" && Number.isFinite(duration)
		? start + Math.max(0, Math.min(duration, 600_000))
		: start;
}

export const useV2Me = ({
	enabled = true,
	staffPage = false,
}: {
	enabled?: boolean;
	staffPage?: boolean;
} = {}) =>
	useQuery({
		enabled,
		queryFn: fetchV2Me,
		queryKey: V2_ME_KEY,
		retry: false,
		...(staffPage
			? {
					refetchInterval: 60_000,
					refetchOnMount: "always" as const,
					refetchOnWindowFocus: "always" as const,
				}
			: {}),
		staleTime: 60_000,
	});
