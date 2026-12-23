import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Anchor,
	Avatar,
	Badge,
	Button,
	Center,
	Divider,
	Group,
	Image,
	Menu,
	Paper,
	SimpleGrid,
	Skeleton,
	Stack,
	Tabs,
	Text,
	Textarea,
	TextInput,
	Title,
	Tooltip,
} from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import {
	CaretDownIcon,
	CaretRightIcon,
	InfoIcon,
	LockIcon,
	PlusIcon,
	UsersThree,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useLocation, useParams } from "react-router";
import { OrgAgentAccessPanel } from "@/components/agent-access/OrgAgentAccessPanel";
import { aiPartOf, aiPartTitle } from "@/components/ai-provider/hooks";
import { OrgAiProviderPanel } from "@/components/ai-provider/OrgAiProviderPanel";
import { OrgBillingTab } from "@/components/billing/BillingManager";
import { AvatarBubbles, pressable } from "@/components/common/AvatarBubbles";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { FetchErrorPanel } from "@/components/common/FetchErrorPanel";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { InviteModal } from "@/components/invite/InviteModal";
import { PageContainer } from "@/components/layout/PageContainer";
import {
	InviteMemberCard,
	MembersToolbar,
	PendingInvitesSection,
} from "@/components/members";
import { useOrgRoles } from "@/components/roles/api";
import { customRoleValue, roleChange } from "@/components/roles/memberRole";
import { securityAddress, securityPath } from "@/components/security/paths";
import { OrgTrainingPanel } from "@/components/training";
import { DiscoverableWorkspaces } from "@/components/workspace/DiscoverableWorkspaces";
import { UpgradeModal } from "@/components/workspace/FeatureGate";
import { OrganisationUsageRollup } from "@/components/workspace/OrganisationUsageRollup";
import { API_BASE_URL, ENABLE_TRAINING } from "@/config";
import { useTasksSummary } from "@/features/accounts/help/tasksSummary";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useUrlSearch } from "@/hooks/useUrlSearch";
import { useV2Me } from "@/hooks/useV2Me";
import { useWorkspace } from "@/hooks/useWorkspace";
import {
	avatarUrl,
	memberInitials,
	logoUrl as resolveLogoUrl,
} from "@/lib/avatar";
import { ApiRequestError } from "@/lib/errors/read";
import { openConfirm } from "@/lib/openConfirm";
import { invalidateOrgMembersEverywhere } from "@/lib/orgQueryKeys";
import { displayRole, isOutsiderRole, roleColor } from "@/lib/roles";
import { SELLABLE_TIER, type Tier } from "@/lib/tiers";
import { OrganisationExternalView } from "./OrganisationExternalView";

// The customer account's parts of the overview, for orgs with account content. Lazy, like
// the rest of src/features/accounts: they bring that feature's catalog and screens.
const AccountOverviewWork = lazy(() =>
	import("@/features/accounts/customer/AccountRoute").then((m) => ({
		default: m.AccountOverviewWork,
	})),
);
const AccountOverviewCorner = lazy(() =>
	import("@/features/accounts/customer/AccountRoute").then((m) => ({
		default: m.AccountOverviewCorner,
	})),
);
const AccountOverviewRoom = lazy(() =>
	import("@/features/accounts/customer/AccountRoute").then((m) => ({
		default: m.AccountOverviewRoom,
	})),
);
const AccountOverviewContact = lazy(() =>
	import("@/features/accounts/customer/AccountRoute").then((m) => ({
		default: m.AccountOverviewContact,
	})),
);

// Opened by few people and rarely, so they load when asked for.
const OrgSecurityRoute = lazy(() =>
	import("@/components/security/OrgSecurityRoute").then((m) => ({
		default: m.OrgSecurityRoute,
	})),
);

/**
 * Organisation admin page — single-page matrix view.
 *
 * Design call (2026-04-21): collapse the previous 3-tab layout (Members /
 * Matrix / Workspaces) into one canvas with the matrix as primary content.
 * The matrix rows already ARE the member list; the columns are the
 * workspaces. A secondary Drawer houses workspace management; everything
 * else is inline.
 */

interface OrganisationDetail {
	id: string;
	name: string;
	description: string | null;
	logo_url: string | null;
	role: string;
	member_count: number;
	workspace_count: number;
	external_count: number;
}

/** Everyone with access, as the People section lists them: members and externals. */
export const orgPeopleCount = (
	org: Pick<OrganisationDetail, "member_count" | "external_count">,
) => org.member_count + (org.external_count ?? 0);

interface WorkspaceMemberPreview {
	display_name: string;
	avatar: string | null;
}

interface WorkspacePinnedProject {
	id: string;
	name: string;
}

interface OrganisationMember {
	user_id: string;
	app_user_id: string;
	email: string;
	display_name: string;
	avatar: string | null;
	role: string;
	accessible_workspace_count: number;
	is_pending: boolean;
	// True when the person is only reachable via external workspace
	// memberships — no org_membership. Admins see them in the organisation
	// Members list with an External badge; no organisation-role picker is shown.
	is_external?: boolean;
	// workspace_id → role for direct memberships (not derived).
	direct_workspace_roles?: Record<string, string>;
	// workspace_id → membership_id for direct rows — enables in-row
	// role changes without a second lookup.
	direct_workspace_membership_ids?: Record<string, string>;
	// workspace_id → the organisation's own role held there, if any.
	direct_workspace_custom_roles?: Record<string, { id: string; name: string }>;
}

interface OrganisationWorkspace {
	id: string;
	name: string;
	tier: string;
	is_default: boolean;
	project_count: number;
	member_count: number;
	is_private: boolean;
	visibility?: string;
	bills_separately?: boolean;
	seat_invite_blocked?: boolean;
	// Top pinned projects per workspace — backend-enriched on
	// GET /v2/orgs/:id/workspaces. Merged into the access-scoped overview cards.
	pinned_projects?: WorkspacePinnedProject[];
}

async function fetchOrganisation(
	organisationId: string,
): Promise<OrganisationDetail | null> {
	const res = await fetch(`${API_BASE_URL}/v2/orgs/${organisationId}`, {
		credentials: "include",
	});
	// 401/403/404 → null feeds the "not found" UI; other failures must throw so 5xx isn't masked as 404.
	if (res.status === 401 || res.status === 403 || res.status === 404) {
		return null;
	}
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
	return res.json();
}

async function fetchOrganisationMembers(
	organisationId: string,
): Promise<OrganisationMember[] | null> {
	const res = await fetch(`${API_BASE_URL}/v2/orgs/${organisationId}/members`, {
		credentials: "include",
	});
	// Auth-style failures are not crashes — they're "you don't have
	// access here". Return null so callers can show an external state. 5xx
	// still throws (preserves the 2026-04-23 audit fix where a swallowed
	// 500 was masquerading as an empty organisation).
	if (res.status === 401 || res.status === 403 || res.status === 404) {
		return null;
	}
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
	return res.json();
}

async function fetchOrganisationWorkspaces(
	organisationId: string,
): Promise<OrganisationWorkspace[] | null> {
	const res = await fetch(
		`${API_BASE_URL}/v2/orgs/${organisationId}/workspaces`,
		{
			credentials: "include",
		},
	);
	// Same convention as fetchOrganisation / fetchOrganisationMembers:
	// auth failures return null (= external-only signal), 5xx throws.
	if (res.status === 401 || res.status === 403 || res.status === 404) {
		return null;
	}
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
	return res.json();
}

type RoleFilter = "all" | "admins" | "billing" | "members" | "externals";

// Role options by scope + caller role. Organisation-level doesn't include
// Matrix §5 retires "owner" as a user-facing role — it's a backend-only
// distinction kept for last-admin protection + ownership transfer
// mechanics. The UI offers only Admin and Member (+ Billing on
// workspaces), and any "owner" record displays as "Admin" through
// displayRole(). Ownership transfer is a separate staff/support flow,
// not a role picker.
const ORGANISATION_ROLE_OPTIONS = ["member", "admin"] as const;
const WS_ROLE_OPTIONS = ["member", "billing", "admin"] as const;

interface RoleBadgeMenuProps {
	currentRole: string;
	options: readonly string[];
	// The organisation's own roles on offer, and the name of the one held now.
	customOptions?: readonly { value: string; label: string }[];
	customName?: string;
	onChange: (next: string) => void;
	disabled?: boolean;
	size?: "xs" | "sm" | "md";
}

function RoleBadgeMenu({
	currentRole,
	options,
	customOptions = [],
	customName,
	onChange,
	disabled,
	size = "sm",
}: RoleBadgeMenuProps) {
	const color = customName ? "gray" : roleColor(currentRole);
	const label = customName ?? displayRole(currentRole);
	if (disabled) {
		return (
			<Badge size={size} variant="light" color={color}>
				{label}
			</Badge>
		);
	}
	return (
		<Menu
			shadow="md"
			// Role names an organisation made itself need the room to stay on one line.
			width={customOptions.length > 0 ? 200 : 140}
			position="bottom-start"
		>
			<Menu.Target>
				<Badge
					component="button"
					type="button"
					size={size}
					variant="light"
					color={color}
					rightSection={<CaretDownIcon size={10} />}
				>
					{label}
				</Badge>
			</Menu.Target>
			<Menu.Dropdown>
				{options.map((role) => (
					<Menu.Item
						data-testid="role-badge-menu-menu-item"
						key={role}
						disabled={!customName && role === currentRole}
						onClick={() => onChange(role)}
					>
						{displayRole(role)}
					</Menu.Item>
				))}
				{customOptions.length > 0 && (
					<Divider
						labelPosition="left"
						my={4}
						px="xs"
						label={
							<Text span size="xs" fw={600}>
								<Trans>Your roles</Trans>
							</Text>
						}
					/>
				)}
				{customOptions.map((o) => (
					<Menu.Item
						key={o.value}
						disabled={o.label === customName}
						onClick={() => onChange(o.value)}
					>
						{o.label}
					</Menu.Item>
				))}
			</Menu.Dropdown>
		</Menu>
	);
}

async function changeOrganisationRole(
	orgId: string,
	userId: string,
	role: string,
): Promise<void> {
	const res = await fetch(
		`${API_BASE_URL}/v2/orgs/${orgId}/members/${userId}`,
		{
			body: JSON.stringify({ role }),
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			method: "PATCH",
		},
	);
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
}

async function changeWorkspaceMemberRole(
	workspaceId: string,
	membershipId: string,
	role: string,
): Promise<void> {
	const res = await fetch(
		`${API_BASE_URL}/v2/workspaces/${workspaceId}/members/${membershipId}`,
		{
			body: JSON.stringify(roleChange(role)),
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			method: "PATCH",
		},
	);
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
}

export const OrganisationRoute = () => {
	const { organisationId, "*": splat } = useParams<{
		organisationId: string;
		"*": string;
	}>();
	const navigate = useI18nNavigate();
	const { search: urlSearch, hash } = useLocation();
	const [search, setSearch] = useUrlSearch();
	const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
	const [inviteOpen, setInviteOpen] = useState(false);
	const queryClient = useQueryClient();
	// URL-driven tab state. Tab lives in the path segment
	// (`/o/:organisationId/<tab>`) so browser back steps between tabs and URLs
	// are shareable. We ALSO recognise sidebar-driven URLs:
	//   /o/:id/settings/<section>  → maps to an existing tab
	// The sidebar pushes those URLs so its view resolver lands on
	// "org-settings" while the content panel keeps using existing tabs.
	const allowedTabs = [
		"overview",
		"usage",
		"members",
		...(ENABLE_TRAINING ? (["training"] as const) : []),
		"billing",
		"agents",
		"security",
		"ai-models",
	] as const;
	type TabValue = (typeof allowedTabs)[number];
	const segments = (splat ?? "").split("/").filter(Boolean);
	const segment = segments[0] ?? "";

	const isSettingsPath = segment === "settings";
	// Security and privacy, or one of the addresses of the pages it gathers.
	const security = securityAddress(segments);
	const securityRedirect = security?.redirect ? security.tab : null;

	const viewRaw: TabValue = security
		? "security"
		: isSettingsPath
			? (() => {
					const section = segments[1] ?? "general";
					if (section === "usage") return "usage";
					if (section === "members") return "members";
					if (section === "training" && ENABLE_TRAINING) return "training";
					if (section === "billing") return "billing";
					if (section === "agents") return "agents";
					if (section === "ai-models") return "ai-models";
					// general / anything else → overview (general settings).
					return "overview";
				})()
			: segment === "people"
				? "members"
				: (allowedTabs as readonly string[]).includes(segment)
					? (segment as TabValue)
					: "overview";

	useEffect(() => {
		// Bounce bare /o/:id to /o/:id/overview. Don't bounce /settings/*; those are canonical sidebar URLs.
		if (!organisationId) return;
		if (securityRedirect) {
			navigate(
				`${securityPath(organisationId, securityRedirect)}${urlSearch}${hash}`,
				{ replace: true },
			);
			return;
		}
		// The page was called AI provider before it was split into parts.
		if (isSettingsPath && segments[1] === "ai-provider") {
			navigate(`/o/${organisationId}/settings/ai-models${urlSearch}`, {
				replace: true,
			});
			return;
		}
		// Fast model and Smart model are one page now, Analysis.
		if (
			isSettingsPath &&
			segments[1] === "ai-models" &&
			(segments[2] === "fast" || segments[2] === "smart")
		) {
			navigate(`/o/${organisationId}/settings/ai-models/analysis${urlSearch}`, {
				replace: true,
			});
			return;
		}
		if (isSettingsPath) return;
		// Billing lives under settings in the sidebar, so the naked /o/:id/billing
		// route leaves the sidebar inactive. Redirect it to the canonical
		// settings path instead of keeping a naked billing route.
		if (segment === "billing") {
			navigate(`/o/${organisationId}/settings/billing${urlSearch}`, {
				replace: true,
			});
			return;
		}
		if (segment !== viewRaw) {
			navigate(`/o/${organisationId}/${viewRaw}${urlSearch}`, {
				replace: true,
			});
		}
	}, [
		organisationId,
		viewRaw,
		segment,
		segments,
		isSettingsPath,
		navigate,
		urlSearch,
		hash,
		securityRedirect,
	]);

	const setView = (value: string | null) => {
		if (!value || !organisationId) return;
		navigate(`/o/${organisationId}/${value}${urlSearch}`, { replace: true });
	};

	const {
		data: organisation,
		isLoading: organisationLoading,
		error: organisationError,
	} = useQuery({
		enabled: Boolean(organisationId),
		queryFn: () => fetchOrganisation(organisationId as string),
		queryKey: ["v2", "organisation", organisationId],
		staleTime: 30_000,
	});
	// The org's row in the account tasks summary: present when it has account content
	// (an offer, a task, a document) the caller may see, with what waits on them.
	const { data: tasksSummary } = useTasksSummary();
	const account = tasksSummary?.find((o) => o.org_id === organisationId);
	const {
		data: membersData,
		error: membersError,
		isLoading: membersLoading,
	} = useQuery({
		enabled: Boolean(organisationId),
		queryFn: () => fetchOrganisationMembers(organisationId as string),
		queryKey: ["v2", "organisation", organisationId, "members"],
		retry: 1,
	});
	const members: OrganisationMember[] = membersData ?? [];
	const { data: workspacesData, error: workspacesError } = useQuery({
		enabled: Boolean(organisationId),
		queryFn: () => fetchOrganisationWorkspaces(organisationId as string),
		queryKey: ["v2", "organisation", organisationId, "workspaces"],
		retry: false,
	});
	const workspaces: OrganisationWorkspace[] = workspacesData ?? [];
	// The current user's full workspace list (provided by the app-level
	// WorkspaceProvider). Used to detect external-only mode when the
	// org-level fetches 403.
	const { workspaces: userWorkspaces, setWorkspace } = useWorkspace();

	// Free tier: one workspace per org. Gate the "Create workspace" action on click
	// (open the upgrade modal) rather than letting the user fill the create flow.
	const { data: orgBilling } = useQuery({
		enabled: Boolean(organisationId),
		queryFn: async (): Promise<{ tier?: string } | null> => {
			const res = await fetch(
				`${API_BASE_URL}/v2/orgs/${organisationId}/billing`,
				{ credentials: "include" },
			);
			if (!res.ok) return null;
			return res.json();
		},
		queryKey: ["v2", "orgs", organisationId, "billing"],
		staleTime: 60_000,
	});
	const orgTier = orgBilling?.tier ?? "free";
	const atWorkspaceLimit = orgTier === "free" && workspaces.length >= 1;
	const [wsUpgradeOpened, wsUpgradeHandlers] = useDisclosure(false);

	const isAdmin =
		organisation?.role === "owner" || organisation?.role === "admin";
	// Financial visibility mirrors the backend's `sees_financials`
	// (orgs.py get_org_usage): owner/admin/billing. Billing is a
	// finance-only role, so it must reach Usage + Billing even though it
	// isn't an admin.
	const canSeeFinancials = isAdmin || organisation?.role === "billing";
	// Views the caller can't open fall back to Members so landing state is
	// never an empty panel for them.
	const view: TabValue =
		(!canSeeFinancials && (viewRaw === "usage" || viewRaw === "billing")) ||
		(!isAdmin && (viewRaw === "agents" || viewRaw === "security"))
			? "members"
			: viewRaw;
	// Each part of AI models has its own browser title.
	const aiTitle =
		view === "ai-models" ? `${aiPartTitle(aiPartOf(segments[2]))} | ` : "";
	useDocumentTitle(
		// Security and privacy names the tab itself, from its own words. Keyed on the
		// view after the role check, so a redirected non-admin gets the organisation title.
		view === "security"
			? ""
			: organisation
				? `${aiTitle}${organisation.name} | dembrane`
				: t`Organisation | dembrane`,
	);

	const { data: orgRoles } = useOrgRoles(organisationId ?? "", isAdmin);
	const customRoleOptions = useMemo(
		() =>
			(orgRoles?.roles ?? [])
				.filter((r) => r.can_manage)
				.map((r) => ({ label: r.name, value: customRoleValue(r.id) })),
		[orgRoles],
	);

	// Organisation-level role change — admin + owner can edit; owner-only offers
	// the "owner" option (only owners can grant owner).
	const organisationRoleMutation = useMutation({
		mutationFn: ({ userId, role }: { userId: string; role: string }) => {
			if (!organisationId) throw new Error("No organisation");
			return changeOrganisationRole(organisationId, userId, role);
		},
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			invalidateOrgMembersEverywhere(queryClient, organisationId ?? "");
			// Org admins derive workspace seats; role changes shift effective seat counts.
			queryClient.invalidateQueries({ queryKey: ["v2", "workspace-usage"] });
			toast.success(t`Role changed`);
		},
	});

	// Per-workspace role change triggered from the organisation People tab's
	// expanded card. Works on direct memberships (backend returns the
	// membership id alongside the role). Invalidates both the organisation
	// members query and the target workspace's settings query so any
	// open surface reflects the new role.
	const workspaceRoleMutation = useMutation({
		mutationFn: ({
			workspaceId,
			membershipId,
			role,
		}: {
			workspaceId: string;
			membershipId: string;
			role: string;
		}) => changeWorkspaceMemberRole(workspaceId, membershipId, role),
		onError: (e: Error) => void notifyError(e),
		onSuccess: (_data, variables) => {
			invalidateOrgMembersEverywhere(queryClient, organisationId ?? "");
			queryClient.invalidateQueries({
				queryKey: ["v2", "workspace-settings", variables.workspaceId],
			});
			toast.success(t`Role changed`);
		},
	});

	const removeOrganisationMemberMutation = useMutation({
		mutationFn: async ({ userId }: { userId: string }) => {
			if (!organisationId) throw new Error("No organisation");
			const res = await fetch(
				`${API_BASE_URL}/v2/orgs/${organisationId}/members/${userId}`,
				{ credentials: "include", method: "DELETE" },
			);
			if (!res.ok) {
				const data = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, data);
			}
		},
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			invalidateOrgMembersEverywhere(queryClient, organisationId ?? "");
			// Removal cascades direct memberships across all org workspaces.
			queryClient.invalidateQueries({
				queryKey: ["v2", "organisation", organisationId, "workspaces"],
			});
			queryClient.invalidateQueries({ queryKey: ["v2", "workspace-settings"] });
			queryClient.invalidateQueries({ queryKey: ["v2", "workspace-usage"] });
			toast.success(t`Removed from organisation`);
		},
	});

	// Add-to-workspace from the Organisation Members tab. Reuses the workspace
	// invite endpoint — the target is an existing organisation member, so
	// posting role='member' (or admin/billing) writes the workspace_membership
	// directly. The invariant (ADR-0003) ensures the org_membership stays
	// in sync.
	const addToWorkspaceMutation = useMutation({
		mutationFn: async ({
			workspaceId,
			email,
			role,
		}: {
			workspaceId: string;
			email: string;
			role: string;
		}) => {
			const res = await fetch(
				`${API_BASE_URL}/v2/workspaces/${workspaceId}/invite`,
				{
					body: JSON.stringify({ email, role }),
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					method: "POST",
				},
			);
			if (!res.ok) {
				const data = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, data);
			}
			return res.json();
		},
		onError: (e: Error) => void notifyError(e),
		onSuccess: (_data, variables) => {
			invalidateOrgMembersEverywhere(queryClient, organisationId ?? "");
			queryClient.invalidateQueries({
				queryKey: ["v2", "workspace-settings", variables.workspaceId],
			});
			queryClient.invalidateQueries({
				queryKey: ["v2", "workspace-usage", variables.workspaceId],
			});
			toast.success(t`Added to workspace`);
		},
	});

	// Org admins self-join a workspace they're not in yet. /invite would 403
	// (it needs existing workspace access via member:invite); /join authorizes on
	// the caller's org role and writes their own direct admin row.
	const joinWorkspaceMutation = useMutation({
		mutationFn: async (workspaceId: string) => {
			const res = await fetch(
				`${API_BASE_URL}/v2/workspaces/${workspaceId}/join`,
				{ credentials: "include", method: "POST" },
			);
			if (!res.ok) {
				const data = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, data);
			}
			return res.json();
		},
		onError: (e: Error) => void notifyError(e),
		onSuccess: (_data, workspaceId) => {
			invalidateOrgMembersEverywhere(queryClient, organisationId ?? "");
			// Refresh the workspace lists so the joined workspace shows in the
			// sidebar and overview right away.
			for (const key of [
				["v2", "workspaces"],
				["v2", "workspaces-context"],
				["v2", "discoverable-workspaces", organisationId],
				["v2", "workspace-settings", workspaceId],
				["v2", "workspace-usage", workspaceId],
			]) {
				queryClient.invalidateQueries({ queryKey: key });
			}
			toast.success(t`Joined as admin`);
		},
	});

	const { data: meV2 } = useV2Me();
	const myAppUserId = meV2?.id ?? null;

	const hasExternals = useMemo(
		() => members.some((m) => m.is_external),
		[members],
	);

	// Org picker only offers admin/member but rows can still hold "billing"
	// via legacy/future flows — show the chip only when ≥1 such row exists.
	const hasBilling = useMemo(
		() => members.some((m) => !m.is_external && m.role === "billing"),
		[members],
	);

	const filteredMembers = useMemo(() => {
		const q = search.trim().toLowerCase();
		const list = members.filter((m) => {
			// Matrix §5: internal organisation roles are Admin / Billing / Member.
			// Externals show up as a fourth bucket ("externals") — they have
			// no org_membership, only per-workspace external rows. The
			// admins/members filters exclude externals; "externals" isolates
			// them. Filter collapses owner → admin for display.
			if (roleFilter === "admins") {
				if (m.is_external) return false;
				if (!(m.role === "owner" || m.role === "admin")) return false;
			}
			if (roleFilter === "members") {
				if (m.is_external) return false;
				if (m.role !== "member") return false;
			}
			if (roleFilter === "billing") {
				if (m.is_external) return false;
				if (m.role !== "billing") return false;
			}
			if (roleFilter === "externals" && !m.is_external) return false;
			if (!q) return true;
			return (
				(m.display_name || "").toLowerCase().includes(q) ||
				(m.email || "").toLowerCase().includes(q)
			);
		});
		// Pin the viewer's own row to the top (stable sort keeps the rest in
		// place) so "you" are always the first card you see.
		if (myAppUserId) {
			list.sort(
				(a, b) =>
					(a.app_user_id === myAppUserId ? 0 : 1) -
					(b.app_user_id === myAppUserId ? 0 : 1),
			);
		}
		return list;
	}, [members, search, roleFilter, myAppUserId]);

	if (organisationLoading) {
		return <BeautifulLoading />;
	}

	// Distinct from the "not found" branch below — a 5xx is not a 404.
	if (organisationError) {
		return (
			<FetchErrorPanel
				onRetry={() =>
					queryClient.invalidateQueries({
						queryKey: ["v2", "organisation", organisationId],
					})
				}
				detail={
					organisationError instanceof Error ? organisationError.message : null
				}
				message={
					<Trans>
						We couldn't load this organisation. Try again in a moment.
					</Trans>
				}
				onBack={() => navigate("/o")}
			/>
		);
	}

	if (!organisation) {
		// Outsiders (external OR observer) aren't org members, so the org fetch
		// 403s. Show the external landing instead of the generic "not found".
		const externalWorkspaces = userWorkspaces.filter(
			(w) => w.org_id === organisationId && isOutsiderRole(w.role),
		);
		if (organisationId && externalWorkspaces.length > 0) {
			return <OrganisationExternalView organisationId={organisationId} />;
		}
		return (
			<Center style={{ height: "60vh" }}>
				<Stack align="center">
					<Title order={2}>
						<Trans>Organisation not found</Trans>
					</Title>
					<Button
						data-testid="organisation-back-button"
						onClick={() => navigate("/o")}
					>
						<Trans>Back</Trans>
					</Button>
				</Stack>
			</Center>
		);
	}

	// Its own page: its heading and tabs, none of the organisation's header.
	if (view === "security" && security && organisationId) {
		return (
			<Suspense fallback={<BeautifulLoading />}>
				<OrgSecurityRoute
					orgId={organisationId}
					orgName={organisation.name}
					tab={security.tab}
					setup={security.setup}
				/>
			</Suspense>
		);
	}

	const peopleCount = orgPeopleCount(organisation);
	// Under the name, only what there is: open tasks, workspaces, and the people once
	// there is more than the one looking.
	const facts = [
		account && account.tasks_waiting > 0
			? plural(account.tasks_waiting, {
					one: "# open task",
					other: "# open tasks",
				})
			: null,
		organisation.workspace_count > 0
			? plural(organisation.workspace_count, {
					one: "# workspace",
					other: "# workspaces",
				})
			: null,
		peopleCount > 1
			? plural(peopleCount, { one: "# member", other: "# members" })
			: null,
	].filter(Boolean);

	return (
		<PageContainer width="xl">
			<Stack gap={24}>
				{/* Header — minimal. Name + counts on the left, action cluster
				    on the right. Tier is intentionally absent (it's a
				    per-workspace concept, shown in the column headers). */}
				{/* On a phone the room's pictures go under the name (app-stack-narrow). */}
				<Group
					justify="space-between"
					align="flex-start"
					gap="sm"
					className="app-stack-narrow"
				>
					<Group gap="md" wrap="nowrap" align="center" style={{ minWidth: 0 }}>
						{organisation.logo_url && (
							<Image
								src={resolveLogoUrl(organisation.logo_url)}
								alt={t`${organisation.name} logo`}
								h={48}
								w="auto"
								fit="contain"
								style={{ flexShrink: 0, maxWidth: 160 }}
							/>
						)}
						<Stack gap="xs" style={{ minWidth: 0 }}>
							<Title order={2}>{organisation.name}</Title>
							{facts.length > 0 && (
								<Text size="sm" c="dimmed" data-testid="org-facts">
									{facts.join(" · ")}
								</Text>
							)}
							{/* Matrix §5: organisation-level role set is Admin / Billing /
							    Member — no organisation-level Guest. Guest count intentionally
							    dropped from the header summary (HCD audit). */}
						</Stack>
					</Group>
					{/* An organisation with an account: the room's people, top right. */}
					{account && organisationId && (
						<Suspense fallback={null}>
							<AccountOverviewCorner orgId={organisationId} />
						</Suspense>
					)}
				</Group>

				{/* Tabbed canvas per demo feedback. Overview holds organisation name
				    + logo (no more hunting for /o/:id/settings). Usage pulls
				    up the rollup + per-project table. People is the matrix.
				    Workspaces and Projects tabs retired — projects fold into
				    Usage; workspaces are reachable via the home selector. */}
				{/* Add-to-workspace and the cap banner both read from this list. */}
				{workspacesError && (
					<ErrorNotice
						error={workspacesError}
						title={t`We couldn't load this organisation's workspaces. Some controls may be missing.`}
					/>
				)}

				{/* Tab strip hidden — the main AppSidebar drives section
				    navigation. Internal Tabs.value still wires the panels via URL. */}
				<Tabs value={view} onChange={setView} keepMounted={false}>
					<Tabs.Panel value="overview" pt="md">
						{isSettingsPath ? (
							// Sidebar "Settings" lands here (/o/:id/settings/general):
							// organisation name + logo editing lives in settings, not
							// on the at-a-glance overview.
							<OverviewPanel
								organisation={organisation}
								organisationId={organisationId as string}
								canEdit={isAdmin}
								queryClient={queryClient}
							/>
						) : (
							<OrganisationOverviewPanel
								organisation={organisation}
								members={members}
								membersLoading={membersLoading}
								workspaces={workspaces}
								isManager={isAdmin}
								hasAccount={Boolean(account)}
								atWorkspaceLimit={atWorkspaceLimit}
								onOpenWorkspace={(id) => {
									// Sync context first so workspace-scoped queries don't lag.
									setWorkspace(id);
									navigate(`/w/${id}/home`);
								}}
								onOpenProject={(wsId, projectId) => {
									setWorkspace(wsId);
									navigate(`/w/${wsId}/projects/${projectId}/home`);
								}}
								onRequestWorkspace={() => {
									if (atWorkspaceLimit) {
										wsUpgradeHandlers.open();
									} else {
										navigate(`/w/new?organisationId=${organisationId}`);
									}
								}}
							/>
						)}
					</Tabs.Panel>

					{canSeeFinancials && (
						<Tabs.Panel value="usage" pt="md">
							<Stack gap="md">
								{organisationId && (
									<OrganisationUsageRollup orgId={organisationId} />
								)}
							</Stack>
						</Tabs.Panel>
					)}

					{canSeeFinancials && (
						<Tabs.Panel value="billing" pt="md">
							<Stack gap="md">
								<div>
									<Text size="sm">
										<Trans>Billing</Trans>
									</Text>
									<Text size="xs">
										<Trans>
											Your organisation is on the free plan by default. One plan
											covers every workspace, billed per seat once you upgrade.
										</Trans>
									</Text>
								</div>
								{organisationId && <OrgBillingTab orgId={organisationId} />}
								<Text size="xs">
									<Trans>
										For invoices, a shared contract, to discuss a partnership,
										or anything custom, email{" "}
										<Anchor
											data-testid="organisation-support-dembrane-com-link"
											href="mailto:support@dembrane.com"
										>
											support@dembrane.com
										</Anchor>
										.
									</Trans>
								</Text>
							</Stack>
						</Tabs.Panel>
					)}

					{ENABLE_TRAINING && (
						<Tabs.Panel value="training" pt="md">
							{organisationId && <OrgTrainingPanel orgId={organisationId} />}
						</Tabs.Panel>
					)}

					{isAdmin && (
						<Tabs.Panel value="agents" pt="md">
							{organisationId && (
								<OrgAgentAccessPanel
									orgId={organisationId}
									orgName={organisation.name}
								/>
							)}
						</Tabs.Panel>
					)}

					<Tabs.Panel value="ai-models" pt="md">
						{organisationId && (
							<OrgAiProviderPanel
								orgId={organisationId}
								part={aiPartOf(segments[2])}
							/>
						)}
					</Tabs.Panel>

					<Tabs.Panel value="members" pt="md">
						<Stack gap="md">
							<MembersToolbar
								search={search}
								onSearchChange={setSearch}
								filter={{
									onChange: (v) => setRoleFilter(v as RoleFilter),
									options: [
										{ label: t`All`, value: "all" },
										{ label: t`Admins`, value: "admins" },
										...(hasBilling
											? [{ label: t`Billing`, value: "billing" }]
											: []),
										{ label: t`Members`, value: "members" },
										...(hasExternals
											? [{ label: t`Externals`, value: "externals" }]
											: []),
									],
									value: roleFilter,
								}}
								count={{ shown: filteredMembers.length, total: members.length }}
								error={
									membersError
										? t`Couldn't load organisation members. Try refreshing, and if it keeps failing, contact support.`
										: null
								}
							/>

							{/* Hero empty state — matches ProjectsHome pattern (audit §7).
				    A organisation with zero members is vanishingly rare in practice
				    (the organisation creator is always the first admin), but the
				    matrix rendered silently when it happened; surface that
				    instead so the state isn't "app looks broken." */}
							{!membersError && members.length === 0 && (
								<Text size="sm" c="dimmed">
									<Trans>
										No one on the organisation yet. Organisation members appear
										here once they join a workspace. Invites are sent from each
										workspace's Members tab.
									</Trans>
								</Text>
							)}

							{/* Members list: dotted invite card as the first row (same
				    shape as any other member), then one OrganisationPersonCard per
				    person. Externals render inline with an External badge so
				    admins see everyone reaching their data in one list. */}
							{!membersError && (
								<Stack gap="xs">
									{isAdmin && (
										<InviteMemberCard
											label={<Trans>Invite people</Trans>}
											helperText={
												<Trans>
													Invite to a workspace, or just the organisation.
												</Trans>
											}
											onClick={() => setInviteOpen(true)}
										/>
									)}
									{membersLoading && (
										<Stack
											gap="xs"
											aria-busy="true"
											aria-label={t`Loading members`}
										>
											{["s1", "s2", "s3", "s4"].map((k) => (
												<Skeleton key={k} height={64} radius="sm" />
											))}
										</Stack>
									)}
									{!membersLoading && members.length === 0 && (
										<Text size="sm" c="dimmed">
											<Trans>
												No one on the organisation yet. Organisation members
												appear here once they join a workspace.
											</Trans>
										</Text>
									)}
									{filteredMembers.length > 0 && (
										<Stack
											gap={0}
											style={{
												borderTop:
													"var(--app-stroke) solid var(--app-rule-color)",
											}}
										>
											{filteredMembers.map((m) => (
												<OrganisationPersonCard
													key={m.user_id}
													member={m}
													workspaces={workspaces}
													customRoleOptions={customRoleOptions}
													isAdmin={isAdmin}
													isSelf={m.app_user_id === myAppUserId}
													onOrganisationRoleChange={(next) =>
														organisationRoleMutation.mutate({
															role: next,
															userId: m.user_id,
														})
													}
													onWorkspaceRoleChange={(ws, membershipId, next) =>
														workspaceRoleMutation.mutate({
															membershipId,
															role: next,
															workspaceId: ws,
														})
													}
													onAddToWorkspace={(ws, role) =>
														addToWorkspaceMutation.mutate({
															email: m.email,
															role,
															workspaceId: ws,
														})
													}
													onJoinWorkspace={(ws) =>
														joinWorkspaceMutation.mutate(ws)
													}
													onRemove={() =>
														removeOrganisationMemberMutation.mutate({
															userId: m.user_id,
														})
													}
												/>
											))}
										</Stack>
									)}
									{members.length > 0 && filteredMembers.length === 0 && (
										<Text size="sm" c="dimmed" py="md">
											<Trans>No one matches that filter.</Trans>
										</Text>
									)}
								</Stack>
							)}
							{organisationId && organisation && (
								<InviteModal
									opened={inviteOpen}
									onClose={() => setInviteOpen(false)}
									orgId={organisationId}
									orgName={organisation.name}
								/>
							)}

							{isAdmin && organisationId && (
								<PendingInvitesSection orgId={organisationId} scope="org" />
							)}

							<Text size="xs" c="dimmed">
								<Trans>
									Admins can reach every workspace in this organisation. Members
									and externals only see the workspaces they've been given
									access to.
								</Trans>
							</Text>
						</Stack>
					</Tabs.Panel>
				</Tabs>
			</Stack>
			<UpgradeModal
				opened={wsUpgradeOpened}
				onClose={wsUpgradeHandlers.close}
				currentTier={orgTier as Tier}
				requiredTier={SELLABLE_TIER}
				canRequestUpgrade={isAdmin}
				workspaceId=""
				wallKey="workspace_cap"
			/>
		</PageContainer>
	);
};

// ── Overview panel — organisation name + logo edit + counts ─────────────────

async function updateOrganisationFromOverview(
	organisationId: string,
	body: { name?: string; description?: string },
) {
	const res = await fetch(`${API_BASE_URL}/v2/orgs/${organisationId}`, {
		body: JSON.stringify(body),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "PATCH",
	});
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
	return res.json();
}

function OverviewPanel({
	organisation,
	organisationId,
	canEdit,
	queryClient,
}: {
	organisation: OrganisationDetail;
	organisationId: string;
	canEdit: boolean;
	queryClient: ReturnType<typeof useQueryClient>;
}) {
	// Autosave on blur — matches the inline-edit pattern elsewhere in the
	// app (HostGuide titles, project portal). Local state lets the user
	// type without every keystroke round-tripping; blur commits.
	const [name, setName] = useState(organisation.name);
	const [description, setDescription] = useState(
		organisation.description ?? "",
	);

	const invalidate = () => {
		queryClient.invalidateQueries({
			queryKey: ["v2", "organisation", organisationId],
		});
		queryClient.invalidateQueries({ queryKey: ["v2", "workspaces"] });
	};

	const saveMutation = useMutation({
		mutationFn: (body: { name?: string; description?: string }) =>
			updateOrganisationFromOverview(organisationId, body),
		onError: (err: Error) => {
			// Roll back local state on failure so what's shown matches
			// what's actually stored.
			setName(organisation.name);
			setDescription(organisation.description ?? "");
			void notifyError(err);
		},
		onSuccess: () => {
			invalidate();
			toast.success(t`Saved`);
		},
	});

	return (
		<Stack gap="lg">
			{/* Organisation identity — name + description + logo. Admins edit
			    inline; others read. */}
			<Stack gap="md">
				<TextInput
					label={t`Organisation name`}
					description={t`Shown in the organisation header and in email subject lines.`}
					value={name}
					disabled={!canEdit || saveMutation.isPending}
					onChange={(e) => setName(e.currentTarget.value)}
					onBlur={() => {
						const next = name.trim();
						if (next && next !== organisation.name) {
							saveMutation.mutate({ name: next });
						} else if (!next) {
							setName(organisation.name);
						}
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
						if (e.key === "Escape") {
							setName(organisation.name);
							(e.currentTarget as HTMLInputElement).blur();
						}
					}}
					maxLength={100}
				/>
				<Textarea
					label={t`Description`}
					description={t`A short blurb shown on the organisation overview.`}
					value={description}
					disabled={!canEdit || saveMutation.isPending}
					autosize
					minRows={2}
					maxRows={6}
					onChange={(e) => setDescription(e.currentTarget.value)}
					onBlur={() => {
						const next = description.trim();
						if (next !== (organisation.description ?? "")) {
							saveMutation.mutate({ description: next });
						}
					}}
					maxLength={2000}
				/>
			</Stack>

			{/* Count tiles dropped 2026-04-23: the organisation header subtitle
			    already says "N workspaces · M people", and the Usage /
			    People tabs hold the detailed views. Repeating the same
			    numbers on Overview was just noise. */}

			{/* Danger section — not wired to a self-serve delete yet
			    (no backend endpoint; ownership transfer + organisation delete
			    are support flows for now). Primes the audit §3 pattern
			    without offering a fake affordance. Admin only. */}
			{canEdit && (
				<Stack gap={4} mt="xl">
					<Title order={5}>
						<Trans>Danger</Trans>
					</Title>
					<Text size="sm" c="dimmed">
						<Trans>
							Deleting an organisation is a support-assisted operation. Email{" "}
							<Anchor
								data-testid="overview-panel-support-dembrane-com-link"
								href="mailto:support@dembrane.com"
							>
								support@dembrane.com
							</Anchor>{" "}
							and we'll walk through it with you — all workspaces must be empty
							and deleted first.
						</Trans>
					</Text>
				</Stack>
			)}
		</Stack>
	);
}

// ── Organisation overview — people bubbles + workspace cards ────────────────
//
// The at-a-glance landing for /o/:id/overview. People first (who's on the
// team), then the workspaces the caller actually has access to (same
// membership-scoped source the sidebar uses), then a discovery surface for
// workspaces they can join/request, plus any pending workspace requests.
// Editing (name/logo) lives in Settings, reached from the sidebar.

interface MyWorkspace {
	id: string;
	name: string;
	org_id: string;
	role: string;
	tier: string;
	project_count: number;
	member_count: number;
	members_preview?: WorkspaceMemberPreview[];
	usage?: { audio_hours?: number; conversation_count?: number };
	created_at?: string | null;
	logo_url?: string | null;
}

async function fetchMyWorkspaces(): Promise<{
	workspaces: MyWorkspace[];
}> {
	const res = await fetch(`${API_BASE_URL}/v2/workspaces`, {
		credentials: "include",
	});
	if (!res.ok) {
		throw new Error(`Workspaces request failed (${res.status})`);
	}
	return res.json();
}

interface WorkspaceCardModel {
	id: string;
	name: string;
	tier: string;
	project_count: number;
	member_count: number;
	members_preview: WorkspaceMemberPreview[];
	audio_hours: number;
	conversation_count: number;
	is_private: boolean;
	visibility: string;
	bills_separately: boolean;
	logo_url: string | null;
	pinned_projects: WorkspacePinnedProject[];
	recently_approved: boolean;
}

/**
 * Visibility indicator for a workspace. invite_only and private are both
 * restricted (hidden from members), but read differently, so they get distinct
 * icons + tooltips. Renders nothing for open_to_organisation.
 */
function WorkspaceVisibilityIcon({
	visibility,
	size = 14,
}: {
	visibility: string | undefined;
	size?: number;
}) {
	if (visibility === "private") {
		return (
			<Tooltip label={t`Private workspace`}>
				<span style={{ display: "inline-flex", flexShrink: 0 }}>
					<LockIcon size={size} color="var(--app-muted)" />
				</span>
			</Tooltip>
		);
	}
	if (visibility === "invite_only") {
		return (
			<Tooltip label={t`Invite-only workspace`}>
				<span style={{ display: "inline-flex", flexShrink: 0 }}>
					<UsersThree size={size} color="var(--app-muted)" />
				</span>
			</Tooltip>
		);
	}
	return null;
}

function OrganisationOverviewPanel({
	organisation,
	members,
	membersLoading,
	workspaces,
	isManager,
	hasAccount,
	atWorkspaceLimit = false,
	onOpenWorkspace,
	onOpenProject,
	onRequestWorkspace,
}: {
	organisation: OrganisationDetail;
	members: OrganisationMember[];
	membersLoading: boolean;
	// Org roster (manager view / People matrix). Only consulted here for
	// per-workspace pinned projects + private flag — the cards themselves are
	// driven by the caller's own membership list so we never show a workspace
	// the user can't actually open.
	workspaces: OrganisationWorkspace[];
	isManager: boolean;
	/** The org has customer-account content the caller sees: tasks, documents, contact. */
	hasAccount: boolean;
	atWorkspaceLimit?: boolean;
	onOpenWorkspace: (workspaceId: string) => void;
	onOpenProject: (workspaceId: string, projectId: string) => void;
	onRequestWorkspace: () => void;
}) {
	const orgId = organisation.id;
	const navigate = useI18nNavigate();

	const handlePeopleClick = () => {
		navigate(`/o/${orgId}/settings/members`);
	};

	// The caller's own workspaces (direct memberships) + their pending
	// new-workspace / upgrade requests. Same endpoint the home page used.
	const { data: mine, isLoading: workspacesLoading } = useQuery({
		queryFn: fetchMyWorkspaces,
		queryKey: ["v2", "workspaces"],
		staleTime: 30_000,
	});

	// Pinned projects + private flag live on the enriched org roster; key them
	// by workspace id so the access-scoped cards can pull them in.
	const rosterMap = useMemo(
		() => new Map(workspaces.map((w) => [w.id, w])),
		[workspaces],
	);

	const ONE_DAY_MS = 86_400_000;
	const myCards: WorkspaceCardModel[] = useMemo(() => {
		const list = (mine?.workspaces ?? []).filter((w) => w.org_id === orgId);
		return list
			.map((w) => {
				const roster = rosterMap.get(w.id);
				// Free workspaces are auto-created on signup, never "approved".
				const recentlyApproved =
					!!w.created_at &&
					w.tier !== "free" &&
					Date.now() - new Date(w.created_at).getTime() < ONE_DAY_MS;
				return {
					audio_hours: w.usage?.audio_hours ?? 0,
					bills_separately: roster?.bills_separately ?? false,
					conversation_count: w.usage?.conversation_count ?? 0,
					id: w.id,
					is_private: roster?.is_private ?? false,
					logo_url: w.logo_url ?? null,
					member_count: w.member_count,
					members_preview: w.members_preview ?? [],
					name: w.name,
					pinned_projects: roster?.pinned_projects ?? [],
					project_count: w.project_count,
					recently_approved: recentlyApproved,
					tier: w.tier,
					visibility: roster?.visibility ?? "open_to_organisation",
				};
			})
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [mine, orgId, rosterMap]);

	// Pending invites aren't on the team yet, so they don't count toward the
	// people glance. Everyone with access (incl. externals) shows as a bubble.
	const people = members.filter((m) => !m.is_pending);
	const MAX_BUBBLES = 8;
	const visiblePeople = people.slice(0, MAX_BUBBLES);
	const overflowPeople = people.length - visiblePeople.length;

	// The overview gathers what is open and relevant from the org's own pages, and leaves
	// out what has nothing to say: Members while you are alone, Workspaces while there are
	// none. A manager of a self-serve org still sees Workspaces, to create the first one.
	// With an account, the room's pictures at the top stand in for the Members bubbles.
	const showMembers = !hasAccount && (membersLoading || people.length > 1);
	const showWorkspaces =
		workspacesLoading || myCards.length > 0 || (isManager && !hasAccount);

	return (
		<Stack gap={32}>
			{hasAccount && (
				<Suspense fallback={null}>
					<AccountOverviewWork orgId={orgId} />
				</Suspense>
			)}

			{hasAccount && (
				<Suspense fallback={null}>
					<AccountOverviewRoom orgId={orgId} />
				</Suspense>
			)}

			{organisation.description && (
				<Text
					size="sm"
					c="dimmed"
					style={{ maxWidth: 640, whiteSpace: "pre-wrap" }}
				>
					{organisation.description}
				</Text>
			)}

			{showMembers && (
				<Stack gap="sm">
					<Group gap="xs" align="baseline">
						<Title order={2} size="h3">
							<Trans>Members</Trans>
						</Title>
						{!membersLoading && (
							<Text size="sm" c="dimmed">
								{people.length}
							</Text>
						)}
					</Group>
					{membersLoading && people.length === 0 ? (
						<Skeleton h={36} w={240} />
					) : people.length === 0 ? (
						<Text size="sm" c="dimmed">
							<Trans>No one on this organisation yet.</Trans>
						</Text>
					) : (
						<AvatarBubbles
							people={visiblePeople.map((m) => {
								const label = `${m.display_name} · ${
									m.is_external ? t`External` : displayRole(m.role)
								}`;
								return {
									key: m.user_id,
									label,
									picture: (
										<Avatar
											component="button"
											type="button"
											size={36}
											src={avatarUrl(m.avatar)}
											color="primary"
											aria-label={label}
											className={pressable}
											onClick={handlePeopleClick}
										>
											{memberInitials(m.display_name, m.email)}
										</Avatar>
									),
								};
							})}
							more={overflowPeople}
							moreLabel={t`${overflowPeople} more`}
							onMore={handlePeopleClick}
							add={
								isManager
									? { label: t`Manage members`, onClick: handlePeopleClick }
									: undefined
							}
						/>
					)}
				</Stack>
			)}

			{showWorkspaces && (
				<Stack gap="sm">
					<Group justify="space-between" align="center">
						<Group gap="xs" align="baseline">
							<Title order={2} size="h3">
								<Trans>Workspaces</Trans>
							</Title>
							{!workspacesLoading && (
								<Text size="sm" c="dimmed">
									{myCards.length}
								</Text>
							)}
						</Group>
						{isManager && (
							<Group gap={4}>
								<Button
									data-testid="organisation-overview-panel-create-workspace-button"
									leftSection={<PlusIcon size={20} />}
									onClick={onRequestWorkspace}
									opacity={atWorkspaceLimit ? 0.8 : 1}
								>
									<Trans>Create workspace</Trans>
								</Button>
								{atWorkspaceLimit && (
									<Tooltip
										label={t`Free plan allows 1 workspace per organisation`}
									>
										<InfoIcon
											size={16}
											color="var(--mantine-color-dimmed)"
											style={{ cursor: "help" }}
										/>
									</Tooltip>
								)}
							</Group>
						)}
					</Group>
					{workspacesLoading && myCards.length === 0 ? (
						<Skeleton h={160} />
					) : myCards.length === 0 ? (
						<Text size="sm" c="dimmed">
							<Trans>
								You haven't joined any workspace in this organisation yet.
							</Trans>
						</Text>
					) : (
						<SimpleGrid cols={{ base: 1, lg: 3, sm: 2 }} spacing="md">
							{myCards.map((ws) => (
								<OrganisationWorkspaceCard
									key={ws.id}
									workspace={ws}
									onOpen={() => onOpenWorkspace(ws.id)}
									onOpenProject={(projectId) => onOpenProject(ws.id, projectId)}
								/>
							))}
						</SimpleGrid>
					)}
				</Stack>
			)}

			{/* Workspaces in this org the caller isn't a member of but can join or
			    request access to. Self-hides when there's nothing to surface. */}
			{/* Once the viewer's own list is in: with no workspace of theirs it is the
			    page's workspaces section, otherwise a fold under their cards. */}
			{!workspacesLoading && (
				<DiscoverableWorkspaces
					orgId={orgId}
					standalone={myCards.length === 0}
				/>
			)}

			{hasAccount && (
				<Suspense fallback={null}>
					<AccountOverviewContact orgId={orgId} />
				</Suspense>
			)}
		</Stack>
	);
}

function WorkspaceMemberBubbles({
	members,
	count,
}: {
	members: WorkspaceMemberPreview[];
	count: number;
}) {
	const MAX_VISIBLE = 3;
	const visible = members.slice(0, MAX_VISIBLE);
	const overflow = count - visible.length;
	if (visible.length === 0 && overflow <= 0) return null;

	return (
		<Tooltip.Group>
			<Avatar.Group spacing="sm">
				{visible.map((m, i) => (
					<Tooltip
						key={`${m.display_name}-${i}`}
						label={m.display_name}
						withArrow
					>
						<Avatar
							size={26}
							radius="full"
							src={avatarUrl(m.avatar)}
							color="primary"
						>
							{memberInitials(m.display_name)}
						</Avatar>
					</Tooltip>
				))}
				{overflow > 0 && (
					<Avatar size={26} radius="full" color="gray">
						+{overflow}
					</Avatar>
				)}
			</Avatar.Group>
		</Tooltip.Group>
	);
}

function OrganisationWorkspaceCard({
	workspace,
	onOpen,
	onOpenProject,
}: {
	workspace: WorkspaceCardModel;
	onOpen: () => void;
	onOpenProject: (projectId: string) => void;
}) {
	const capitalizedTier =
		workspace.tier.charAt(0).toUpperCase() + workspace.tier.slice(1);
	const audioHours = workspace.audio_hours;
	const conversationCount = workspace.conversation_count;
	const membersPreview = workspace.members_preview;
	const pinned = workspace.pinned_projects;

	return (
		<Paper
			p="lg"
			withBorder={false}
			role="button"
			tabIndex={0}
			className="app-do"
			onClick={onOpen}
			onKeyDown={(e) => {
				// Keys on a nested button (a pinned-project badge) belong to it.
				if (e.target !== e.currentTarget) return;
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onOpen();
				}
			}}
		>
			<Stack gap="sm">
				<Group gap="xs" wrap="nowrap" align="center">
					{workspace.logo_url && (
						<Image
							src={resolveLogoUrl(workspace.logo_url)}
							alt={t`${workspace.name} logo`}
							h={24}
							w="auto"
							fit="contain"
							style={{ flexShrink: 0, maxWidth: 80 }}
						/>
					)}
					<Text size="md" lineClamp={1} style={{ flex: 1, minWidth: 0 }}>
						{workspace.name}
					</Text>
					<WorkspaceVisibilityIcon
						visibility={workspace.visibility}
						size={14}
					/>
				</Group>
				<Text size="xs" c="dimmed" lineClamp={1}>
					{capitalizedTier}
					{workspace.bills_separately && (
						<Tooltip
							label={t`Partner workspace, billed on its own and not part of the organisation's plan.`}
						>
							<Text component="span" size="xs" c="dimmed">
								{" ("}
								<Trans>partner</Trans>
								{")"}
							</Text>
						</Tooltip>
					)}
				</Text>

				<Group gap="lg" wrap="wrap">
					<Text size="xs" c="dimmed">
						{workspace.project_count}{" "}
						{workspace.project_count === 1 ? t`project` : t`projects`}
					</Text>
					<Text size="xs" c="dimmed">
						{audioHours}h {t`total`}
					</Text>
					<Text size="xs" c="dimmed">
						{conversationCount}{" "}
						{conversationCount === 1 ? t`conversation` : t`conversations`}
					</Text>
				</Group>

				{pinned.length > 0 && (
					<Group gap="xs" wrap="wrap">
						{pinned.map((p) => (
							<Badge
								key={p.id}
								component="button"
								type="button"
								size="sm"
								variant="light"
								color="gray"
								onClick={(e) => {
									e.stopPropagation();
									onOpenProject(p.id);
								}}
							>
								{p.name || t`Untitled`}
							</Badge>
						))}
					</Group>
				)}

				<WorkspaceMemberBubbles
					members={membersPreview}
					count={workspace.member_count}
				/>

				{workspace.recently_approved && (
					<Group gap="xs">
						<Badge size="xs" color="gray" variant="light">
							<Trans>New</Trans>
						</Badge>
					</Group>
				)}
			</Stack>
		</Paper>
	);
}

export default OrganisationRoute;

/**
 * One row on the organisation People tab. Summarizes a person's organisation role +
 * their per-workspace access, expands to let an admin change
 * per-workspace roles or remove the person from the organisation.
 *
 * Role changes go through a confirm modal (never silent). Uniform
 * per-workspace role shows as a single "Admin across all" pill
 * instead of listing each workspace — common case, less noise.
 */
function OrganisationPersonCard({
	member,
	workspaces,
	customRoleOptions,
	isAdmin,
	isSelf,
	onOrganisationRoleChange,
	onWorkspaceRoleChange,
	onAddToWorkspace,
	onJoinWorkspace,
	onRemove,
}: {
	member: OrganisationMember;
	workspaces: OrganisationWorkspace[];
	customRoleOptions: { value: string; label: string }[];
	isAdmin: boolean;
	isSelf: boolean;
	onOrganisationRoleChange: (next: string) => void;
	onWorkspaceRoleChange: (
		workspaceId: string,
		membershipId: string,
		next: string,
	) => void;
	onAddToWorkspace: (workspaceId: string, role: string) => void;
	onJoinWorkspace: (workspaceId: string) => void;
	onRemove: () => void;
}) {
	const [open, setOpen] = useState(false);

	// Workspaces the viewer themselves belongs to. The per-workspace access
	// matrix is admin-only; a non-admin must not see access info (or even the
	// names) of workspaces they can't reach. Admins see the full matrix, and a
	// member always sees their own self-row, scoped to their own workspaces.
	const { workspaces: myWorkspaces } = useWorkspace();
	const myWorkspaceIds = useMemo(
		() => new Set(myWorkspaces.map((w) => w.id)),
		[myWorkspaces],
	);
	// Workspaces the VIEWER can invite others into (they're admin/owner there).
	// Inviting requires existing workspace access — for any other workspace we
	// surface a "join first" hint instead of a button that 403s server-side.
	const myInvitableWorkspaceIds = useMemo(
		() =>
			new Set(
				myWorkspaces
					.filter((w) => w.role === "owner" || w.role === "admin")
					.map((w) => w.id),
			),
		[myWorkspaces],
	);
	const canSeeWorkspaceBreakdown = isAdmin || isSelf;

	// Workspace access summary — direct role wins; derivation fills in
	// for admin/owner rows on non-private workspaces. Matches the old
	// matrix rules so the upgrade doesn't hide access state.
	const perWorkspace = useMemo(() => {
		const rows = workspaces.map((ws) => {
			const directRole = member.direct_workspace_roles?.[ws.id];
			const membershipId = member.direct_workspace_membership_ids?.[ws.id];
			const derivedAdmin =
				!directRole &&
				(member.role === "owner" ||
					(member.role === "admin" && !ws.is_private));
			const role: string | null = directRole
				? directRole
				: derivedAdmin
					? "admin"
					: null;
			const custom = member.direct_workspace_custom_roles?.[ws.id];
			return {
				customName: custom?.name,
				isDirect: Boolean(directRole),
				// What the person reads: a custom role's name over the role stored under it.
				label: custom?.name ?? (role ? displayRole(role) : null),
				membershipId: membershipId ?? null,
				role,
				ws,
			};
		});
		// Non-admins only ever see workspaces they belong to (the backend
		// already redacts the roles; this drops the rows so their names
		// never render either).
		if (isAdmin) return rows;
		return rows.filter((r) => myWorkspaceIds.has(r.ws.id));
	}, [
		workspaces,
		member.direct_workspace_roles,
		member.direct_workspace_membership_ids,
		member.direct_workspace_custom_roles,
		member.role,
		isAdmin,
		myWorkspaceIds,
	]);

	// Summary line: "Admin across all" when uniform, otherwise a short
	// breakdown. Ignore workspaces they don't appear on at all.
	const reached = perWorkspace.filter((w) => w.role !== null);
	const summary = useMemo(() => {
		if (reached.length === 0) return t`No workspace access yet`;
		const roleSet = new Set(reached.map((w) => w.label as string));
		if (reached.length === perWorkspace.length && roleSet.size === 1) {
			return t`${reached[0].label as string} across all`;
		}
		// Mixed state — "Admin on 3 · Member on 2"
		const counts = new Map<string, number>();
		for (const w of reached) {
			const key = w.label as string;
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		return (
			Array.from(counts.entries())
				// The role, and the number of workspaces it is held on.
				.map(([r, n]) => t`${r} on ${n}`)
				.join(" · ")
		);
	}, [reached, perWorkspace.length]);

	const handleOrganisationRoleChange = (next: string) => {
		const person = member.display_name || member.email || t`this person`;
		openConfirm({
			children: (
				<Text size="sm">
					<Trans>
						Change {person}'s organisation role from{" "}
						<em>{displayRole(member.role)}</em> to <em>{displayRole(next)}</em>?
					</Trans>
				</Text>
			),
			labels: { cancel: t`Cancel`, confirm: t`Change role` },
			onConfirm: () => onOrganisationRoleChange(next),
			title: t`Change organisation role?`,
		});
	};

	const handleWorkspaceRoleChange = (
		wsId: string,
		wsName: string,
		membershipId: string,
		currentLabel: string,
		next: string,
	) => {
		const person = member.display_name || member.email || t`this person`;
		const nextLabel =
			customRoleOptions.find((o) => o.value === next)?.label ??
			displayRole(next);
		openConfirm({
			children: (
				<Text size="sm">
					<Trans>
						Change {person}'s role on {wsName} from <em>{currentLabel}</em> to{" "}
						<em>{nextLabel}</em>?
					</Trans>
				</Text>
			),
			labels: { cancel: t`Cancel`, confirm: t`Change role` },
			onConfirm: () => onWorkspaceRoleChange(wsId, membershipId, next),
			title: t`Change workspace role?`,
		});
	};

	const handleRemove = () => {
		const person = member.display_name || member.email || t`this person`;
		openConfirm({
			children: (
				<Stack gap="sm">
					<Text size="sm">
						<Trans>
							{person} will lose access to every workspace in this organisation.
							Direct-only workspace invites stay intact.
						</Trans>
					</Text>
					<Text size="xs" c="dimmed">
						<Trans>You can re-invite them later from any workspace.</Trans>
					</Text>
				</Stack>
			),
			danger: true,
			labels: { cancel: t`Cancel`, confirm: t`Remove` },
			onConfirm: onRemove,
			title: t`Remove from organisation?`,
		});
	};

	return (
		<Paper
			p="md"
			withBorder={false}
			style={{
				borderBottom: "var(--app-stroke) solid var(--app-rule-color)",
			}}
		>
			<Stack gap={open ? "sm" : 0}>
				<Group
					className="app-stack-narrow"
					justify="space-between"
					wrap="nowrap"
					gap="md"
				>
					<Group gap="sm" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
						<Avatar src={avatarUrl(member.avatar, 64)} size="md" radius="full">
							{memberInitials(member.display_name, member.email)}
						</Avatar>
						<Stack gap={0} style={{ minWidth: 0 }}>
							<Text size="sm" truncate>
								{member.display_name || member.email || t`Unknown member`}
							</Text>
							{member.email && member.email !== member.display_name && (
								<Text size="xs" c="dimmed" truncate>
									{member.email}
								</Text>
							)}
							{canSeeWorkspaceBreakdown && (
								<Text size="xs" c="dimmed" mt={4}>
									{summary}
								</Text>
							)}
						</Stack>
					</Group>
					<Group gap="xs" wrap="nowrap">
						{member.is_external ? (
							<Tooltip
								label={t`No organisation role. Access via workspace invites.`}
								multiline
								w={240}
							>
								<Badge size="sm" variant="light" color="gray">
									<Trans>External</Trans>
								</Badge>
							</Tooltip>
						) : (
							<RoleBadgeMenu
								currentRole={member.role}
								options={ORGANISATION_ROLE_OPTIONS}
								disabled={!isAdmin || isSelf}
								onChange={handleOrganisationRoleChange}
							/>
						)}
						{canSeeWorkspaceBreakdown && (
							<ActionIcon
								data-testid="organisation-person-card-hide-detail-button"
								variant="subtle"
								color="gray"
								onClick={() => setOpen((v) => !v)}
								aria-label={open ? t`Hide detail` : t`Show detail`}
							>
								{open ? (
									<CaretDownIcon size={20} />
								) : (
									<CaretRightIcon size={20} />
								)}
							</ActionIcon>
						)}
					</Group>
				</Group>

				{open && (
					<Stack gap="sm" pl={{ base: 0, sm: 56 }}>
						<Title order={5}>
							<Trans>Per-workspace access</Trans>
						</Title>
						{/* Capped width + per-row hover band so the workspace name (left)
						    and its control (right) read as one row instead of drifting
						    apart across a wide card. */}
						<Stack gap="xs" maw={560}>
							{perWorkspace.map(
								({ ws, role, isDirect, membershipId, customName, label }) => (
									<Group
										key={ws.id}
										justify="space-between"
										wrap="nowrap"
										gap="sm"
										className="app-stack-narrow px-2 py-1 hover:bg-[var(--mantine-color-default-hover)]"
									>
										<Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
											<WorkspaceVisibilityIcon
												visibility={ws.visibility}
												size={12}
											/>
											<Text size="sm" truncate>
												{ws.name}
											</Text>
										</Group>
										{role ? (
											// External rows can't be flipped to/from a non-external
											// role from this dropdown (ADR-0003). Promotion goes
											// through the explicit add-to-org + re-invite flow.
											role === "external" ? (
												<Tooltip
													label={t`No workspace role change. Add this person to the organisation, then re-invite from the workspace.`}
													multiline
													w={260}
												>
													<Badge
														size="xs"
														variant="light"
														color={roleColor(role)}
													>
														{label}
													</Badge>
												</Tooltip>
											) : isAdmin && isDirect && membershipId ? (
												<RoleBadgeMenu
													currentRole={role}
													options={WS_ROLE_OPTIONS}
													customOptions={customRoleOptions}
													customName={customName}
													size="xs"
													onChange={(next) =>
														handleWorkspaceRoleChange(
															ws.id,
															ws.name,
															membershipId,
															label ?? displayRole(role),
															next,
														)
													}
												/>
											) : (
												<Tooltip
													label={
														isDirect
															? t`Change in workspace settings`
															: t`Admin here via organisation role`
													}
												>
													<Badge
														size="xs"
														variant="light"
														color={roleColor(role)}
													>
														{label}
													</Badge>
												</Tooltip>
											)
										) : isAdmin && member.email ? (
											// Admin can add this person to a workspace they
											// don't currently have a role on. Reuses the
											// workspace invite endpoint with a non-external role
											// so the server sees this as a direct grant,
											// not a fresh invitation.
											isSelf ? (
												// Self-join uses /join (authorized on org role). /invite would
												// 403 here — an org admin isn't a member of a private
												// workspace yet. Always grants admin.
												<Button
													data-testid="organisation-person-card-join-button"
													size="compact-xs"
													leftSection={<PlusIcon size={12} />}
													onClick={() =>
														openConfirm({
															children: (
																<Text size="sm">
																	<Trans>
																		Join {ws.name} as <em>admin</em>? It'll show
																		in your sidebar right after.
																	</Trans>
																</Text>
															),
															labels: { cancel: t`Cancel`, confirm: t`Join` },
															onConfirm: () => onJoinWorkspace(ws.id),
															title: t`Join ${ws.name}?`,
														})
													}
												>
													<Trans>Join</Trans>
												</Button>
											) : ws.is_private &&
												!myInvitableWorkspaceIds.has(ws.id) ? (
												// Can't invite others into a private workspace the viewer
												// isn't an admin of — say so instead of a button that 403s.
												<Tooltip
													label={t`Join ${ws.name} as an admin first to add others.`}
													multiline
													w={240}
												>
													<Text size="xs" c="dimmed" fs="italic">
														<Trans>Join first</Trans>
													</Text>
												</Tooltip>
											) : member.is_external ? (
												// External members can only be added back as external
												// (ADR-0003), so no role choice here.
												<Button
													data-testid="organisation-person-card-add-button"
													size="compact-xs"
													leftSection={<PlusIcon size={12} />}
													onClick={() =>
														openConfirm({
															children: (
																<Text size="sm">
																	<Trans>
																		Add{" "}
																		{member.display_name ||
																			member.email ||
																			t`this person`}{" "}
																		to {ws.name} as{" "}
																		<em>{displayRole("external")}</em>?
																	</Trans>
																</Text>
															),
															labels: { cancel: t`Cancel`, confirm: t`Add` },
															onConfirm: () =>
																onAddToWorkspace(ws.id, "external"),
															title: t`Add to ${ws.name}?`,
														})
													}
												>
													<Trans>Add</Trans>
												</Button>
											) : (
												// No role on this workspace yet: pick the role to grant.
												// Default state shows "+ Add"; choosing a role creates a
												// direct grant via onAddToWorkspace.
												<Menu shadow="md" width={150} position="bottom-end">
													<Menu.Target>
														<Button
															data-testid="organisation-person-card-add-plus-button"
															size="compact-xs"
															leftSection={<PlusIcon size={12} />}
															rightSection={<CaretDownIcon size={10} />}
														>
															<Trans>Add</Trans>
														</Button>
													</Menu.Target>
													<Menu.Dropdown>
														{WS_ROLE_OPTIONS.map((roleOpt) => (
															<Menu.Item
																data-testid="organisation-person-card-open-confirm-menu-item"
																key={roleOpt}
																onClick={() =>
																	openConfirm({
																		children: (
																			<Text size="sm">
																				<Trans>
																					Add{" "}
																					{member.display_name ||
																						member.email ||
																						t`this person`}{" "}
																					to {ws.name} as{" "}
																					<em>{displayRole(roleOpt)}</em>?
																				</Trans>
																			</Text>
																		),
																		labels: {
																			cancel: t`Cancel`,
																			confirm: t`Add`,
																		},
																		onConfirm: () =>
																			onAddToWorkspace(ws.id, roleOpt),
																		title: t`Add to ${ws.name}?`,
																	})
																}
															>
																{displayRole(roleOpt)}
															</Menu.Item>
														))}
													</Menu.Dropdown>
												</Menu>
											)
										) : ws.is_private ? (
											<Text size="xs" c="dimmed">
												<Trans>No access</Trans>
											</Text>
										) : (
											<Text size="xs" c="dimmed">
												—
											</Text>
										)}
									</Group>
								),
							)}
						</Stack>
						{isAdmin && !isSelf && (
							<Group justify="flex-start" mt={4}>
								<Button
									data-testid="organisation-person-card-remove-from-organisation-button"
									size="compact-xs"
									variant="subtle"
									color="red"
									onClick={handleRemove}
								>
									<Trans>Remove from organisation</Trans>
								</Button>
							</Group>
						)}
					</Stack>
				)}
			</Stack>
		</Paper>
	);
}
