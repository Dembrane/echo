export const SECURITY_TABS = [
	"overview",
	"sign-in",
	"access",
	"roles",
	"audit-log",
	"deleted-data",
] as const;

export type SecurityTab = (typeof SECURITY_TABS)[number];

export const securityPath = (orgId: string, tab: SecurityTab) =>
	`/o/${orgId}/settings/security/${tab}`;

/** Setting up Microsoft sign-in: its own page under Sign-in. */
export const signInSetupPath = (orgId: string) =>
	`${securityPath(orgId, "sign-in")}/setup`;

/**
 * The pages this area gathers, by the name their address had. Emails, notifications and
 * help pages link to them, so each leads to its tab.
 */
const GATHERED: Record<string, SecurityTab> = {
	"access-report": "access",
	deletion: "deleted-data",
	roles: "roles",
	security: "sign-in",
};

const isTab = (value: string): value is SecurityTab =>
	(SECURITY_TABS as readonly string[]).includes(value);

/**
 * What the part of an address after /o/:id/ means for the Security and privacy area: the tab
 * to show, and whether the address has to change to that tab's own. Null for other pages.
 */
export function securityAddress(
	segments: string[],
): { tab: SecurityTab; redirect: boolean; setup?: boolean } | null {
	const [first = "", second = "", third = ""] = segments;
	const gathered = (name: string) =>
		Object.keys(GATHERED).includes(name)
			? { redirect: true, tab: GATHERED[name] }
			: null;
	if (first !== "settings") return gathered(first);
	if (second !== "security") return gathered(second);
	if (!third) return gathered(second);
	if (!isTab(third)) return { redirect: true, tab: "overview" };
	if (third === "sign-in" && segments[3] === "setup" && segments.length === 4)
		return { redirect: false, setup: true, tab: third };
	return { redirect: segments.length > 3, tab: third };
}
