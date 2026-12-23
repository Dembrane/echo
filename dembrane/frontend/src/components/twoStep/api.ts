import { useQuery } from "@tanstack/react-query";
import { apiJson, postJson } from "@/lib/apiJson";

/** How the person stands in an organisation that requires two-step sign-in. */
export interface TwoStepOrg {
	org_id: string;
	name: string;
	/** met, skipped for today, a code still to enter, or two-step still to set up. */
	state: "met" | "skipped" | "code" | "setup";
	skips_left: number;
	skips_allowed: number;
	/** The organisation's own login that would also count. */
	provider: "microsoft" | null;
	/** Its workspaces, which the lists leave out while it is held. */
	workspace_ids?: string[];
}

export interface TwoStepStatus {
	account_set_up: boolean;
	has_password: boolean;
	/** Two-step is on and they never kept recovery codes: asked once. */
	codes_due: boolean;
	orgs: TwoStepOrg[];
}

export interface TwoStepMember {
	user_id: string;
	name: string;
	email: string;
	role: string | null;
	status: "app" | "provider" | "skipping" | "not_set_up";
	skips_left: number | null;
	/** False for someone who also belongs to another organisation: support resets them. */
	resettable: boolean;
}

export interface OrgTwoStep {
	required: boolean;
	skips_allowed: number;
	providers: {
		provider: "microsoft";
		connected: boolean;
		/** Members on the verified domains can sign in no other way. */
		only: boolean;
		/** The token of the current test sign-in reported a second step. */
		token_says: boolean;
		confirmed: { by_name: string | null; at: string } | null;
	}[];
	/** The admin's own: two-step on their account, and met in this login. */
	me: { set_up: boolean; meets: boolean };
	members: TwoStepMember[];
	lacking: number;
	/** The organisation's name, typed to stop requiring or to protect less. */
	confirm_word: string;
}

export const twoStepKey = ["v2", "me", "two-step"];
export const orgTwoStepKey = (orgId: string) => [
	"v2",
	"orgs",
	orgId,
	"two-step",
];

export const useTwoStepStatus = () =>
	useQuery({
		meta: { errorToast: false },
		queryFn: () => apiJson<TwoStepStatus>("/v2/me/two-step"),
		queryKey: twoStepKey,
		retry: false,
		staleTime: 60_000,
	});

/** The person keeps the codes they have: they are not asked again. */
export const recoveryCodesSeen = () =>
	postJson<TwoStepStatus>("/v2/me/two-step/codes-seen", {});

/** Puts setup off for the rest of today, everywhere that still allows it. */
export const skipTwoStep = () =>
	postJson<TwoStepStatus>("/v2/me/two-step/skip", {});

export const useOrgTwoStep = (orgId: string) =>
	useQuery({
		meta: { errorToast: false },
		queryFn: () => apiJson<OrgTwoStep>(`/v2/orgs/${orgId}/two-step`),
		queryKey: orgTwoStepKey(orgId),
	});

export const saveOrgTwoStep = (
	orgId: string,
	policy: { required: boolean; skips_allowed: number },
	confirm?: string,
) =>
	apiJson<OrgTwoStep>(`/v2/orgs/${orgId}/two-step`, {
		body: { ...policy, confirm },
		method: "PUT",
	});

export const saveProviderConfirmation = (
	orgId: string,
	confirmed: boolean,
	confirm?: string,
) =>
	apiJson<OrgTwoStep>(`/v2/orgs/${orgId}/two-step/providers/microsoft`, {
		body: { confirm, confirmed },
		method: "PUT",
	});

export const resetMemberTwoStep = (
	orgId: string,
	userId: string,
	confirm: string,
) =>
	postJson<{ status: string }>(
		`/v2/orgs/${orgId}/members/${userId}/two-step/reset`,
		{ confirm },
	);
