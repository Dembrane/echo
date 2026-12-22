import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Box,
	Button,
	CloseButton,
	Group,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import { House, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Navigate } from "react-router";
import { useCurrentUser } from "@/components/auth/hooks";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { FetchErrorPanel } from "@/components/common/FetchErrorPanel";
import classes from "@/components/common/ResultRow/ResultRow.module.css";
import { CreateOrganisationModal } from "@/components/organisation/CreateOrganisationModal";
import { createAccess } from "@/components/workspace/CreateMenu/access";
import {
	CreateMenu,
	type ProjectStart,
} from "@/components/workspace/CreateMenu/CreateMenu";
import { API_BASE_URL } from "@/config";
import {
	type SearchHit,
	useSearchHits,
} from "@/features/sidebar/hooks/useSearchHits";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useManagedFreeOrg } from "@/hooks/useManagedFreeOrg";
import { useMyInvites } from "@/hooks/useMyInvites";
import { useV2Me } from "@/hooks/useV2Me";
import { useWorkspace } from "@/hooks/useWorkspace";
import { track } from "@/lib/analytics/events";
import { isOutsiderRole } from "@/lib/roles";

// Full-page search over the orgs, workspaces, projects and settings the user
// can reach. Rich workspace cards live a level down at the org overview.

// Centered frame shared by every state on this page.
const FRAME_MAX_WIDTH = 580;
const FRAME_TOP_MARGIN = "13.33vh";

interface OrganisationRollup {
	id: string;
	name: string;
	role: string;
	logo_url: string | null;
	total_members: number;
	workspace_count: number;
}

interface WorkspaceLite {
	id: string;
	name: string;
	org_id: string;
	org_name: string;
	org_logo_url: string | null;
	role: string;
}

interface RecentRemoval {
	workspace_id: string;
	workspace_name: string;
	org_name: string;
	ended_at: string;
}

async function fetchWorkspaces(): Promise<{
	workspaces: WorkspaceLite[];
	organisations: OrganisationRollup[];
	recent_removals: RecentRemoval[];
}> {
	const res = await fetch(`${API_BASE_URL}/v2/workspaces`, {
		credentials: "include",
	});
	// Throw rather than [] — empty list is indistinguishable from "no access".
	if (!res.ok) {
		throw new Error(`Workspaces request failed (${res.status})`);
	}
	return res.json();
}

interface OrgListItem {
	id: string;
	name: string;
	logo_url: string | null;
	memberCount: number | null;
	isExternal: boolean;
}

// External orgs are derived from outsider workspaces (external + observer):
// outsiders have no org_membership, so without this an observer-only user gets an
// empty org list and sees "you're not part of any organisation".
function deriveOrgList(
	organisations: OrganisationRollup[],
	workspaces: WorkspaceLite[],
): OrgListItem[] {
	const internalOrgs: OrgListItem[] = organisations.map((o) => ({
		id: o.id,
		isExternal: false,
		logo_url: o.logo_url,
		memberCount: o.total_members,
		name: o.name,
	}));

	const internalOrgIds = new Set(internalOrgs.map((o) => o.id));
	const externalOrgMap = new Map<string, OrgListItem>();
	for (const w of workspaces) {
		if (!isOutsiderRole(w.role) || !w.org_id) continue;
		if (internalOrgIds.has(w.org_id)) continue;
		if (!externalOrgMap.has(w.org_id)) {
			externalOrgMap.set(w.org_id, {
				id: w.org_id,
				isExternal: true,
				logo_url: w.org_logo_url,
				memberCount: null,
				name: w.org_name || t`Organisation`,
			});
		}
	}

	return [...internalOrgs, ...externalOrgMap.values()].sort((a, b) => {
		if (a.isExternal !== b.isExternal) return a.isExternal ? 1 : -1;
		return a.name.localeCompare(b.name);
	});
}

const CenteredLoader = () => <BeautifulLoading />;

// Entry decision: single-org users go straight to their org overview, everyone
// else to the home list. Lives at the root (not inside /o) so the shortcut
// fires once on entry and doesn't bounce single-org users off /o on every visit.
export const RootRedirect = () => {
	const { data, isLoading, isError } = useQuery({
		queryFn: fetchWorkspaces,
		queryKey: ["v2", "workspaces"],
		staleTime: 30_000,
	});

	if (isLoading) {
		return <CenteredLoader />;
	}

	// On error fall through to the home list, which renders its own error panel.
	// Relative targets keep any active /:language prefix intact.
	if (isError || !data) {
		return <Navigate to="o" replace />;
	}

	const orgList = deriveOrgList(
		data.organisations ?? [],
		data.workspaces ?? [],
	);
	if (orgList.length === 1) {
		return <Navigate to={`o/${orgList[0].id}/overview`} replace />;
	}
	return <Navigate to="o" replace />;
};

export const WorkspaceSelectorRoute = () => {
	const navigate = useI18nNavigate();

	useDocumentTitle(t`Organisations | dembrane`);

	const [q, setQ] = useState("");
	// Keyboard highlight: first result while searching, -1 (none) when empty.
	const [activeIndex, setActiveIndex] = useState(-1);
	const searchInputRef = useRef<HTMLInputElement>(null);

	const { data, isLoading, isError, refetch } = useQuery({
		queryFn: fetchWorkspaces,
		queryKey: ["v2", "workspaces"],
		staleTime: 30_000,
	});

	// Logged-in user, for the greeting.
	const { data: me } = useV2Me();

	// Pending invites for this user. Used by the empty state so a guest who got
	// bounced at the cap (or hasn't accepted yet) doesn't see the "no access"
	// copy that they can't act on.
	const { data: pendingInvites } = useMyInvites();

	const organisations = data?.organisations ?? [];
	const workspaces = data?.workspaces ?? [];
	const recentRemovals = data?.recent_removals ?? [];
	const invites = pendingInvites ?? [];

	// No single-org redirect here (it's in RootRedirect), so this list stays
	// reachable for single-org users.
	const orgList = useMemo(
		() => deriveOrgList(organisations, workspaces),
		[organisations, workspaces],
	);

	const { hits, isFetching } = useSearchHits(q, workspaces);

	// Create: the menu above the search box (createAccess says who may create what). It
	// reads this page's own answer, loaded before the menu shows, so no item comes late;
	// the organisations' roles are the org memberships, as me.orgs carries them.
	const { workspaceId: lastWorkspaceId, setWorkspace } = useWorkspace();
	const { data: user } = useCurrentUser();
	const orgCapped = !!useManagedFreeOrg();
	const [createOrgOpened, createOrgHandlers] = useDisclosure(false);
	const { projectWorkspaces, canCreateWorkspace } = createAccess({
		orgs: organisations,
		projectsBlocked: !!user?.disable_create_project,
		workspaces,
	});
	const startProject = (workspaceId: string, start: ProjectStart) => {
		// Sync the context first so the create page's workspace queries do not lag.
		setWorkspace(workspaceId);
		track("project_create_started");
		if (start === "template") {
			navigate(`/w/${workspaceId}/projects/new`);
			return;
		}
		// Quick project is Quick start, the plain project, chosen here: the create page
		// opens on the name with it, so the choice is counted here, as workspace home does.
		track("project_template_selected", {
			featured: false,
			filters_active: [],
			setup: null,
			surface: "home",
			template_key: "blank",
			verbs: [],
		});
		navigate(`/w/${workspaceId}/projects/new?template=blank`);
	};

	const onSelect = (hit: SearchHit) => {
		navigate(hit.href);
	};

	const onClear = () => {
		setQ("");
		setActiveIndex(-1);
		searchInputRef.current?.focus();
	};

	const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "ArrowDown") {
			e.preventDefault();
			setActiveIndex((i) => Math.min(i + 1, hits.length - 1));
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			setActiveIndex((i) => Math.max(i - 1, 0));
		} else if (e.key === "Enter") {
			e.preventDefault();
			const hit = hits[activeIndex];
			if (hit) onSelect(hit);
		}
	};

	if (isLoading) {
		return <CenteredLoader />;
	}

	// Distinct from the empty-state branch below — a 5xx is not "no access."
	if (isError) {
		return (
			<FetchErrorPanel
				onRetry={() => refetch()}
				message={
					<Trans>
						We couldn't load your organisations. Check your connection and try
						again.
					</Trans>
				}
			/>
		);
	}

	const firstName = me?.display_name ? me.display_name.split(" ")[0] : "";

	let content: React.ReactNode;
	if (orgList.length > 0) {
		content = (
			<Box w="100%" maw={FRAME_MAX_WIDTH} mt={FRAME_TOP_MARGIN}>
				<House aria-hidden size={32} style={{ marginBottom: 16 }} />
				<Title order={2}>
					{firstName ? <Trans>Hi {firstName}</Trans> : <Trans>Hi</Trans>}
				</Title>
				{/* One row: on a phone Create is a plus alone (CreateMenu), so the lede keeps
				    its line beside it. */}
				<Group
					justify="space-between"
					align="center"
					gap="md"
					mt={8}
					wrap="nowrap"
				>
					<Text size="md">
						<Trans>What would you like to do?</Trans>
					</Text>
					<CreateMenu
						projectWorkspaces={projectWorkspaces}
						lastWorkspaceId={lastWorkspaceId}
						onProject={startProject}
						onWorkspace={
							canCreateWorkspace ? () => navigate("/w/new") : undefined
						}
						onOrganisation={createOrgHandlers.open}
						orgCapped={orgCapped}
					/>
				</Group>
				<CreateOrganisationModal
					opened={createOrgOpened}
					onClose={createOrgHandlers.close}
				/>

				<TextInput
					ref={searchInputRef}
					mt={32}
					size="lg"
					leftSection={<MagnifyingGlassIcon size={20} />}
					placeholder={t`Search projects, organisations, workspaces, settings…`}
					value={q}
					onChange={(e) => {
						const value = e.currentTarget.value;
						setQ(value);
						setActiveIndex(value ? 0 : -1);
					}}
					onKeyDown={onKeyDown}
					autoFocus
					rightSectionPointerEvents="auto"
					rightSection={
						q ? (
							<CloseButton
								data-testid="workspace-selector-clear-search-close-button"
								aria-label={t`Clear search`}
								onClick={onClear}
							/>
						) : undefined
					}
					role="combobox"
					aria-expanded={hits.length > 0}
					aria-controls="search-results-list"
					aria-activedescendant={
						hits[activeIndex] ? `search-option-${activeIndex}` : undefined
					}
				/>

				<Stack
					id="search-results-list"
					role="listbox"
					aria-label={t`Search results`}
					gap={8}
					mt={16}
					py={4}
				>
					{hits.length === 0 ? (
						<Text py="lg" size="sm" c="dimmed">
							{isFetching ? (
								<Trans>Searching…</Trans>
							) : (
								<Trans>No matches found</Trans>
							)}
						</Text>
					) : (
						hits.map((hit, i) => {
							const Icon = hit.icon;
							const active = i === activeIndex;
							return (
								<button
									data-testid="workspace-selector-select-button"
									type="button"
									key={hit.id}
									id={`search-option-${i}`}
									role="option"
									aria-selected={active}
									onClick={() => onSelect(hit)}
									className={`app-do ${classes.resultRow}`}
									data-selected={active || undefined}
								>
									<Icon size={20} className={classes.resultIcon} />
									<span className={classes.resultLabel}>
										<span className={classes.resultTitle}>{hit.label}</span>
										{hit.subtitle ? (
											<span className={classes.resultSubtitle}>
												{hit.subtitle}
											</span>
										) : null}
									</span>
								</button>
							);
						})
					)}
				</Stack>
			</Box>
		);
	} else if (invites.length > 0) {
		content = (
			<Box w="100%" maw={FRAME_MAX_WIDTH} mt={FRAME_TOP_MARGIN}>
				<Stack align="flex-start" gap="md">
					<Text c="dimmed" size="sm">
						{invites[0].type === "org" ? (
							<Trans>
								You have a pending invite to {invites[0].org_name}. Open it to
								join the organisation.
							</Trans>
						) : (
							<Trans>
								You have a pending invite to{" "}
								{invites[0].workspace_name ?? t`a workspace`}. The admin needs
								to free a seat before you can join.
							</Trans>
						)}
					</Text>
					<Button
						data-testid="workspace-selector-view-invite-button"
						variant="filled"
						size="sm"
						onClick={() => navigate("/invites")}
					>
						<Trans>View invite</Trans>
					</Button>
				</Stack>
			</Box>
		);
	} else if (recentRemovals.length > 0) {
		content = (
			<Box w="100%" maw={FRAME_MAX_WIDTH} mt={FRAME_TOP_MARGIN}>
				<Stack gap="sm">
					<Text c="dimmed" size="sm">
						<Trans>
							Your access to {recentRemovals[0].workspace_name} ended on{" "}
							{new Date(recentRemovals[0].ended_at).toLocaleDateString()}.
						</Trans>
					</Text>
					<Text c="dimmed" size="xs">
						<Trans>Contact the admin if this was unexpected.</Trans>
					</Text>
				</Stack>
			</Box>
		);
	} else {
		content = (
			<Box w="100%" maw={FRAME_MAX_WIDTH} mt={FRAME_TOP_MARGIN}>
				<Stack gap="sm">
					<Text c="dimmed" size="sm">
						<Trans>You're not part of any organisation right now.</Trans>
					</Text>
					<Text c="dimmed" size="sm">
						<Trans>
							If you were expecting access, please ask the person who invited
							you to send it again.
						</Trans>
					</Text>
				</Stack>
			</Box>
		);
	}

	return (
		<Box
			w="100%"
			px={16}
			style={{
				alignItems: "center",
				display: "flex",
				flexDirection: "column",
				position: "relative",
			}}
		>
			{content}
		</Box>
	);
};
