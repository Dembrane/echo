import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Box, Menu, UnstyledButton } from "@mantine/core";
import { CaretRightIcon, DotsThreeIcon } from "@phosphor-icons/react";
import { useMemo } from "react";
import { useLocation, useMatch, useParams } from "react-router";
import { useCanvas } from "@/components/canvas/hooks";
import { useChat } from "@/components/chat/hooks";
import { I18nLink } from "@/components/common/i18nLink";
import { useConversationById } from "@/components/conversation/hooks";
import { useProjectById } from "@/components/project/hooks";
import {
	isSectionKey,
	type SectionKey,
} from "@/components/project/portal-editor/sectionKeys";
import { SUPPORTED_LANGUAGES } from "@/config";
import { useMyTicket } from "@/features/support/api";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useSidebarView } from "../hooks/useSidebarView";

interface Crumb {
	label: string;
	href?: string;
}

const MAX_CRUMB_LABEL_LENGTH = 30;

const truncateMiddle = (text: string, maxLength = MAX_CRUMB_LABEL_LENGTH) => {
	if (text.length <= maxLength) return text;
	const ellipsis = "...";
	const visible = maxLength - ellipsis.length;
	const head = Math.ceil(visible / 2);
	const tail = Math.floor(visible / 2);
	return `${text.slice(0, head)}${ellipsis}${text.slice(text.length - tail)}`;
};

const ADMIN_TAB_LABELS: Record<string, MessageDescriptor> = {
	accounts: msg`Accounts`,
	"ai-costs": msg`AI costs`,
	"free-tier-limits": msg`Free tier limits`,
	partners: msg`Partners`,
	support: msg`Support`,
	upgrades: msg`Upgrades`,
	"usage-and-billing": msg`Usage and billing`,
};

const WORKSPACE_SETTINGS_LABELS: Record<string, MessageDescriptor> = {
	billing: msg`Billing`,
	danger: msg`Danger zone`,
	deletion: msg`Deleted data`,
	general: msg`General`,
	members: msg`Members`,
};

const PROJECT_SECTION_LABELS: Record<string, MessageDescriptor> = {
	access: msg`Access`,
	brief: msg`Project brief`,
	canvases: msg`Library`,
	chats: msg`Ask`,
	conversation: msg`Conversation`,
	conversations: msg`Conversations`,
	export: msg`Export`,
	home: msg`Overview`,
	"host-guide": msg`Host guide`,
	integrations: msg`Automation`,
	library: msg`Library`,
	map: msg`Map`,
	monitor: msg`Monitor`,
	overview: msg`Manage`,
	popcorn: msg`Popcorn`,
	portal: msg`Portal editor`,
	"portal-editor": msg`Portal editor`,
	report: msg`Report`,
	upload: msg`Upload`,
	usage: msg`Usage`,
};

// The portal editor's pages (ECHO-1060), one label for each of SECTION_KEYS.
const PORTAL_PAGE_LABELS: Record<SectionKey, MessageDescriptor> = {
	about: msg`About`,
	explore: msg`Explore`,
	finish: msg`Finish`,
	privacy: msg`Privacy`,
	verify: msg`Verify`,
	welcome: msg`Welcome`,
};

const USER_SETTINGS_LABELS: Record<string, MessageDescriptor> = {
	access: msg`My access`,
	account: msg`Account & security`,
	appearance: msg`Appearance`,
	assistant: msg`Assistant`,
};

const ORG_SECTION_LABELS: Record<string, MessageDescriptor> = {
	billing: msg`Billing`,
	documents: msg`Documents`,
	members: msg`Members`,
	overview: msg`Overview`,
	people: msg`Members`,
	"request-workspace": msg`Create workspace`,
	tasks: msg`Tasks`,
	usage: msg`Usage`,
};

const ORG_SETTINGS_LABELS: Record<string, MessageDescriptor> = {
	billing: msg`Billing`,
	general: msg`General`,
	members: msg`Members`,
	usage: msg`Usage and tier`,
};

const SECURITY_SECTION_LABELS: Record<string, MessageDescriptor> = {
	access: msg`Access report`,
	"audit-log": msg`Audit log`,
	"deleted-data": msg`Deleted data`,
	roles: msg`Roles`,
	"sign-in": msg`Sign-in`,
};

const AI_MODELS_LABELS: Record<string, string> = {
	analysis: "Analysis",
	changes: "Change log",
	fast: "Analysis",
	smart: "Analysis",
	transcription: "Transcription",
};

const isLanguage = (v: string | undefined) =>
	v === undefined || (SUPPORTED_LANGUAGES as readonly string[]).includes(v);

// Render when there is at least 1 meaningful crumb to show.
export const AppBreadcrumbs = () => {
	const { i18n, t } = useLingui();
	const isReleaseNotesPage = !!useMatch("/:language?/release-notes");
	// Support's own pages sit under the user's home; name them in the trail.
	// The optional segment is a language only when it is one: /admin/support/:id is the staff inbox.
	const atSupport = (m: { params: { language?: string } } | null) =>
		!!m && isLanguage(m.params.language);
	const listMatch = useMatch("/:language?/support");
	const newMatch = useMatch("/:language?/support/new");
	const ticketMatch = useMatch("/:language?/support/:ticketId");
	const supportPage = atSupport(listMatch);
	const supportNew = atSupport(newMatch);
	const supportTicketId = atSupport(ticketMatch)
		? ticketMatch?.params.ticketId
		: undefined;
	const openTicket = supportNew ? "" : (supportTicketId ?? "");
	const ticketQuery = useMyTicket(openTicket);
	const { view, params } = useSidebarView();
	const { pathname } = useLocation();
	const isPopcornPath = pathname
		.replace(/\/$/, "")
		.endsWith("/library/popcorn");
	const { orgId: routeOrgId, organisationId } = useParams<{
		orgId?: string;
		organisationId?: string;
	}>();
	const orgId = routeOrgId ?? organisationId;
	const { workspaces } = useWorkspace();
	const projectQuery = useProjectById({
		projectId: params.projectId ?? "",
		query: { fields: ["id", "name"] },
	});
	// Same default args as the detail page, so this reads its cached entry
	// instead of issuing a second request.
	const conversationQuery = useConversationById({
		conversationId: params.conversationId ?? "",
		useQueryOpts: { enabled: !!params.conversationId },
	});
	const chatQuery = useChat(params.chatId ?? "");
	const canvasQuery = useCanvas(params.canvasId ?? "");

	const workspace = useMemo(
		() => workspaces.find((w) => w.id === params.workspaceId),
		[workspaces, params.workspaceId],
	);
	const orgNameForId = useMemo(() => {
		const id = orgId ?? params.orgId;
		return workspaces.find((w) => w.org_id === id)?.org_name ?? null;
	}, [workspaces, orgId, params.orgId]);

	// Where in Support the page is, and the open ticket's number once it is known.
	const support = useMemo(() => {
		if (supportNew) return { number: undefined, where: "new" as const };
		if (supportTicketId)
			return { number: ticketQuery.data?.number, where: "ticket" as const };
		if (supportPage) return { number: undefined, where: "list" as const };
		return null;
	}, [supportNew, supportTicketId, supportPage, ticketQuery.data?.number]);

	const crumbs: Crumb[] = useMemo(() => {
		// Always start with Home so the trail is anchored to a real
		// clickable parent.
		const out: Crumb[] = [{ href: "/o", label: t`Home` }];
		// Emit the org crumb before the workspace one, so workspace/project
		// trails read Home › Org › Workspace › Project.
		const pushWorkspaceCrumbs = (ws: NonNullable<typeof workspace>) => {
			if (ws.org_id) {
				out.push({ href: `/o/${ws.org_id}/overview`, label: ws.org_name });
			}
			out.push({ href: `/w/${ws.id}/home`, label: ws.name });
		};
		// Support is a page under Home of its own, whatever the sidebar shows.
		if (support) {
			out.push(
				support.where === "list"
					? { label: t`Support` }
					: { href: "/support", label: t`Support` },
			);
			if (support.where === "new") out.push({ label: t`New ticket` });
			if (support.number) out.push({ label: `#${support.number}` });
			return out;
		}
		switch (view) {
			case "inbox":
			case "help":
				return out;
			case "user-home":
				if (isReleaseNotesPage) out.push({ label: t`Release notes` });
				return out;
			case "user-settings": {
				out.push({ href: "/settings/account", label: t`User settings` });
				const section = params.section;
				if (section && USER_SETTINGS_LABELS[section]) {
					out.push({ label: i18n._(USER_SETTINGS_LABELS[section]) });
				}
				return out;
			}
			case "admin-home": {
				out.push({
					href: "/admin/usage-and-billing",
					label: t`Admin dashboard`,
				});
				const section = params.section ?? "usage-and-billing";
				if (ADMIN_TAB_LABELS[section]) {
					out.push({ label: i18n._(ADMIN_TAB_LABELS[section]) });
				}
				return out;
			}
			case "org-home": {
				const name = orgNameForId ?? t`Organisation`;
				out.push({ href: `/o/${params.orgId}/overview`, label: name });
				const section = params.section;
				if (section && ORG_SECTION_LABELS[section]) {
					out.push({ label: i18n._(ORG_SECTION_LABELS[section]) });
				}
				return out;
			}
			case "org-settings": {
				const name = orgNameForId ?? t`Organisation`;
				out.push({ href: `/o/${params.orgId}/overview`, label: name });
				out.push({
					href: `/o/${params.orgId}/settings/general`,
					label: t`Settings`,
				});
				const section = params.section;
				if (section && ORG_SETTINGS_LABELS[section]) {
					out.push({ label: i18n._(ORG_SETTINGS_LABELS[section]) });
				}
				return out;
			}
			case "org-security": {
				out.push({
					href: `/o/${params.orgId}/overview`,
					label: orgNameForId ?? t`Organisation`,
				});
				out.push({
					href: `/o/${params.orgId}/settings/general`,
					label: t`Settings`,
				});
				// The overview is the area itself; every other page adds its own name.
				const section = params.section;
				const own = section ? SECURITY_SECTION_LABELS[section] : undefined;
				if (own && section !== "overview") {
					out.push({
						href: `/o/${params.orgId}/settings/security/overview`,
						label: t`Security and privacy`,
					});
					// Setting up Microsoft sign-in is a page under Sign-in.
					if (pathname.endsWith("/sign-in/setup")) {
						out.push({
							href: `/o/${params.orgId}/settings/security/sign-in`,
							label: i18n._(own),
						});
						out.push({ label: t`Set up Microsoft sign-in` });
					} else out.push({ label: i18n._(own) });
				} else {
					out.push({ label: t`Security and privacy` });
				}
				return out;
			}
			case "org-ai-models": {
				const name = orgNameForId ?? "Organisation";
				out.push({ href: `/o/${params.orgId}/overview`, label: name });
				out.push({
					href: `/o/${params.orgId}/settings/general`,
					label: "Settings",
				});
				out.push({
					href: `/o/${params.orgId}/settings/ai-models`,
					label: "AI models",
				});
				const section = params.section;
				out.push({
					label: (section && AI_MODELS_LABELS[section]) || "Overview",
				});
				return out;
			}
			case "workspace-home": {
				if (!workspace) return out;
				pushWorkspaceCrumbs(workspace);
				if (window.location.pathname.endsWith("/projects/new")) {
					out.push({ label: t`Create project` });
				}
				const section = params.section;
				if (section === "members") {
					out.push({ label: t`Members` });
				}
				return out;
			}
			case "workspace-settings": {
				if (workspace) {
					pushWorkspaceCrumbs(workspace);
				}
				out.push({ label: t`Settings` });
				const section = params.section;
				if (section && WORKSPACE_SETTINGS_LABELS[section]) {
					out.push({ label: i18n._(WORKSPACE_SETTINGS_LABELS[section]) });
				}
				return out;
			}
			case "project-home": {
				if (workspace) {
					pushWorkspaceCrumbs(workspace);
				}
				if (projectQuery.data?.name) {
					out.push({
						href: `/w/${params.workspaceId}/projects/${params.projectId}/home`,
						label: projectQuery.data.name,
					});
				}
				const section = params.section;
				if (section === "conversations" && params.conversationId) {
					// Detail page: link back to the conversations list first.
					out.push({
						href: `/w/${params.workspaceId}/projects/${params.projectId}/conversations`,
						label: i18n._(PROJECT_SECTION_LABELS.conversations),
					});
					out.push({
						label:
							conversationQuery.data?.title?.trim() ||
							conversationQuery.data?.participant_name?.trim() ||
							i18n._(PROJECT_SECTION_LABELS.conversation),
					});
				} else if (
					section === "chats" &&
					params.chatId &&
					params.chatId !== "new"
				) {
					out.push({
						href: `/w/${params.workspaceId}/projects/${params.projectId}/chats/new`,
						label: i18n._(PROJECT_SECTION_LABELS.chats),
					});
					// An unnamed chat would just repeat the section label; one
					// linked "Ask" crumb reads better than "Ask > Ask".
					const chatName = chatQuery.data?.name?.trim();
					if (chatName) {
						out.push({ label: chatName });
					}
				} else if (section === "library" && isPopcornPath) {
					out.push({
						href: `/w/${params.workspaceId}/projects/${params.projectId}/library`,
						label: i18n._(PROJECT_SECTION_LABELS.library),
					});
					out.push({ label: i18n._(PROJECT_SECTION_LABELS.popcorn) });
				} else if (section === "canvases" && params.canvasId) {
					out.push({
						href: `/w/${params.workspaceId}/projects/${params.projectId}/library`,
						label: i18n._(PROJECT_SECTION_LABELS.library),
					});
					out.push({ label: canvasQuery.data?.name?.trim() || t`Canvas` });
				} else if (
					section &&
					section !== "home" &&
					PROJECT_SECTION_LABELS[section]
				) {
					out.push({ label: i18n._(PROJECT_SECTION_LABELS[section]) });
				}
				return out;
			}
			case "project-settings": {
				if (workspace) {
					pushWorkspaceCrumbs(workspace);
				}
				if (projectQuery.data?.name) {
					out.push({
						href: `/w/${params.workspaceId}/projects/${params.projectId}/home`,
						label: projectQuery.data.name,
					});
				}
				out.push({ label: t`Manage` });
				const section = params.section;
				if (section === "access") out.push({ label: t`Access` });
				else if (section === "usage") out.push({ label: t`Usage` });
				else if (section === "export") out.push({ label: t`Export` });
				else if (section === "advanced") out.push({ label: t`Advanced` });
				return out;
			}
			case "project-portal": {
				if (workspace) {
					pushWorkspaceCrumbs(workspace);
				}
				if (projectQuery.data?.name) {
					out.push({
						href: `/w/${params.workspaceId}/projects/${params.projectId}/home`,
						label: projectQuery.data.name,
					});
				}
				out.push({
					href: `/w/${params.workspaceId}/projects/${params.projectId}/portal/welcome`,
					label: t`Portal editor`,
				});
				if (isSectionKey(params.section))
					out.push({ label: i18n._(PORTAL_PAGE_LABELS[params.section]) });
				return out;
			}
		}
		return out;
	}, [
		view,
		params,
		workspace,
		orgNameForId,
		projectQuery.data?.name,
		conversationQuery.data,
		chatQuery.data,
		canvasQuery.data?.name,
		isPopcornPath,
		isReleaseNotesPage,
		pathname,
		i18n,
		support,
		t,
	]);

	if (crumbs.length === 0) return null;

	return (
		<nav
			className="flex h-[57px] shrink-0 items-center gap-1 text-xs print:hidden"
			aria-label="Breadcrumb"
			style={{
				// A faint line under the bar, level with the sidebar header's.
				borderBottom: "1px solid var(--app-rule-color)",
				// Muted (cool slate) passes AA; the old 55% graphite did not.
				color: "var(--mantine-color-dimmed)",
				paddingLeft: "16px",
				paddingRight: "16px",
			}}
		>
			{/* A phone drops words, never wraps structure: the trail collapses to
			    the current page, and the way back sits in a menu behind "…". One
			    trail renders; the middle crumbs hide below sm. */}
			{crumbs.length > 1 && (
				<Box hiddenFrom="sm" className="flex shrink-0 items-center gap-1">
					<Menu position="bottom-start">
						<Menu.Target>
							<UnstyledButton
								data-testid="breadcrumb-path-button"
								aria-label={t`Show the path to this page`}
								className="flex h-8 w-8 items-center justify-center hover:bg-[var(--app-quiet)]"
								style={{ color: "var(--app-text)" }}
							>
								<DotsThreeIcon size={20} />
							</UnstyledButton>
						</Menu.Target>
						<Menu.Dropdown>
							{crumbs.slice(0, -1).map((c, i) =>
								c.href ? (
									<Menu.Item
										data-testid="breadcrumb-menu-item"
										key={`${c.label}-${i}`}
										component={I18nLink}
										to={c.href}
									>
										{c.label}
									</Menu.Item>
								) : (
									<Menu.Item key={`${c.label}-${i}`} disabled>
										{c.label}
									</Menu.Item>
								),
							)}
						</Menu.Dropdown>
					</Menu>
					<CaretRightIcon size={16} />
				</Box>
			)}
			{crumbs.map((c, i) => {
				const isLast = i === crumbs.length - 1;
				const displayLabel = truncateMiddle(c.label);
				return (
					<span
						key={`${c.label}-${i}`}
						className={`min-w-0 items-center gap-1 ${isLast ? "flex" : "hidden sm:flex"}`}
					>
						{i > 0 && (
							<span className="hidden sm:inline-flex">
								<CaretRightIcon size={16} />
							</span>
						)}
						{c.href && !isLast ? (
							<I18nLink
								data-testid="breadcrumb-link"
								to={c.href}
								className="truncate hover:underline"
								style={{ color: "var(--app-text)" }}
								title={c.label}
							>
								{displayLabel}
							</I18nLink>
						) : (
							<span
								className="truncate"
								style={{
									color: isLast
										? "var(--app-text)"
										: "var(--mantine-color-dimmed)",
								}}
								title={c.label}
							>
								{displayLabel}
							</span>
						)}
					</span>
				);
			})}
		</nav>
	);
};
