import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { ensureOk } from "@/lib/errors/read";

export interface CustomRole {
	id: string;
	name: string;
	description: string | null;
	policies: string[];
	member_count: number;
	/** False when the role holds a permission the viewer does not hold. */
	can_manage: boolean;
}

export interface RoleList {
	built_in: { role: string; policies: string[] }[];
	roles: CustomRole[];
	permissions: string[];
	/** permission → the permissions it is no use without */
	requires: Record<string, string[]>;
	grantable: string[];
}

export interface RoleInput {
	name: string;
	description: string;
	policies: string[];
}

export interface AccessRow {
	user_id: string;
	name: string;
	email: string;
	/** dembrane staff, named without an address. */
	dembrane_support: boolean;
	workspace_id: string | null;
	workspace_name: string | null;
	project_id: string | null;
	project_name: string | null;
	/** A workspace row that stands for every project there that is not private. */
	covers_open_projects: boolean;
	role: string;
	custom_role: string | null;
	extra_permissions: string[];
	access: "organisation" | "direct" | "inherited" | "project_share" | "support";
	since: string | null;
	granted_by: string | null;
	invitation_accepted_at: string | null;
	invited_by: string | null;
	expires_at: string | null;
	last_sign_in_at: string | null;
	two_step_sign_in: "app" | "provider" | "skipping" | "not_set_up" | null;
	two_step_skips_left: number | null;
}

export interface AccessReport {
	invitations?: InvitationRow[];
	agents?: AgentRow[];
	webhooks?: WebhookRow[];
	last_review?: { by: string; at: string } | null;
	organisation: { id: string; name: string };
	generated_at: string;
	people: AccessRow[];
	matrix: {
		permissions: {
			key: string;
			scope: "workspace" | "organisation";
			needs_plan: string | null;
		}[];
		roles: {
			name: string;
			kind: "workspace" | "custom" | "organisation";
			permissions: string[];
		}[];
	};
}

export interface InvitationRow {
	email: string;
	/** Null for an invitation to the organisation itself. */
	workspace_name: string | null;
	project_name: string | null;
	role: string;
	invited_by: string | null;
	invited_at: string | null;
	expires_at: string | null;
}

export interface AgentRow {
	user_id: string;
	name: string;
	email: string;
	dembrane_support: boolean;
	agent: string;
	connected_at: string | null;
	last_used_at: string | null;
	expires_at: string | null;
}

export interface WebhookRow {
	name: string;
	/** The receiving server. */
	host: string;
	workspace_name: string;
	project_name: string;
	status: string;
	created_by: string | null;
	created_at: string | null;
}

const request = async (path: string, init: RequestInit = {}) =>
	ensureOk(
		await fetch(`${API_BASE_URL}/v2/orgs/${path}`, {
			credentials: "include",
			...(init.body ? { headers: { "Content-Type": "application/json" } } : {}),
			...init,
		}),
	);

export const rolesKey = (orgId: string) => [
	"v2",
	"organisation",
	orgId,
	"roles",
];

export const useOrgRoles = (orgId: string, enabled = true) =>
	useQuery({
		enabled: enabled && Boolean(orgId),
		queryFn: async (): Promise<RoleList> =>
			(await request(`${orgId}/roles`)).json(),
		queryKey: rolesKey(orgId),
	});

export const saveRole = async (
	orgId: string,
	roleId: string | null,
	input: RoleInput,
) => {
	await request(roleId ? `${orgId}/roles/${roleId}` : `${orgId}/roles`, {
		body: JSON.stringify(input),
		method: roleId ? "PUT" : "POST",
	});
};

export const deleteRole = async (orgId: string, roleId: string) => {
	await request(`${orgId}/roles/${roleId}`, { method: "DELETE" });
};

export const useAccessReport = (orgId: string) =>
	useQuery({
		enabled: Boolean(orgId),
		queryFn: async (): Promise<AccessReport> =>
			(await request(`${orgId}/access-report`)).json(),
		queryKey: ["v2", "organisation", orgId, "access-report"],
		// A report is read as the state now, not as it was on the last visit.
		staleTime: 0,
	});

/** Saves one of the report's CSV files, so a refusal shows as a message, not a download. */
export const downloadReportCsv = async (
	orgId: string,
	file: "people" | "permissions" | "invitations" | "agents" | "webhooks",
	language: string,
) => {
	const res = await request(
		`${orgId}/access-report/${file}.csv?language=${encodeURIComponent(language)}`,
	);
	const url = URL.createObjectURL(await res.blob());
	const link = document.createElement("a");
	link.href = url;
	link.download = `access-${file}.csv`;
	link.click();
	URL.revokeObjectURL(url);
};

export const markReviewed = async (orgId: string) => {
	await request(`${orgId}/access-report/reviews`, { method: "POST" });
};
