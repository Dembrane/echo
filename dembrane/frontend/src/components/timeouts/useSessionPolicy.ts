import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { ensureOk } from "@/lib/errors/read";

export interface SessionPolicy {
	idle_minutes: number | null;
	absolute_minutes: number | null;
	/** The organisation's name, typed to lengthen a limit or turn it off. */
	confirm_word?: string;
}

const url = (orgId: string) =>
	`${API_BASE_URL}/v2/orgs/${orgId}/session-policy`;

export const sessionPolicyKey = (orgId: string) => [
	"v2",
	"orgs",
	orgId,
	"session-policy",
];

export async function savePolicy(
	orgId: string,
	{ idle_minutes, absolute_minutes }: SessionPolicy,
	confirm?: string,
): Promise<SessionPolicy> {
	const res = await fetch(url(orgId), {
		body: JSON.stringify({ absolute_minutes, confirm, idle_minutes }),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "PUT",
	});
	return (await ensureOk(res)).json();
}

/** The organisation's time-outs. Its failure is shown where they would be. */
export const useSessionPolicy = (orgId: string) =>
	useQuery({
		meta: { errorToast: false },
		queryFn: async (): Promise<SessionPolicy> => {
			const res = await fetch(url(orgId), { credentials: "include" });
			return (await ensureOk(res)).json();
		},
		queryKey: sessionPolicyKey(orgId),
	});
