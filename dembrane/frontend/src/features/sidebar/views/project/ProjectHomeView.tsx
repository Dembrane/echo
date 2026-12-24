import { Trans } from "@lingui/react/macro";
import {
	AppWindowIcon,
	BooksIcon,
	ChartBarIcon,
	ChatCircleDotsIcon,
	ChatCircleTextIcon,
	DeviceMobileIcon,
	FileTextIcon,
	GearIcon,
	GraphIcon,
	MapTrifoldIcon,
	NotePencilIcon,
	PlayIcon,
	PopcornIcon,
} from "@phosphor-icons/react";
import { useLocation, useParams } from "react-router";
import { useProjectChatsCountQuery } from "@/components/chat/hooks";
import { useConversationsCountByProjectId } from "@/components/conversation/hooks";
import { useProjectById } from "@/components/project/hooks";
import { ENABLE_CANVAS, ENABLE_MONITOR, ENABLE_PRESENT } from "@/config";
import { useProjectAsk } from "@/features/ask/ProjectAsk";
import { useToolStatuses } from "@/features/processes/store";
import { ENABLE_REPORT_V2 } from "@/features/report-v2/flag";
import { ReportV2NavLabel } from "@/features/report-v2/NavLabel";
import { useWorkspace } from "@/hooks/useWorkspace";
import { isReadOnlyRole } from "@/lib/roles";
import { BackButton } from "../../primitives/BackButton";
import { NavItem } from "../../primitives/NavItem";

export const ProjectHomeView = () => {
	const { workspaceId, projectId } = useParams<{
		workspaceId: string;
		projectId: string;
	}>();
	const { pathname, search } = useLocation();
	const { workspace } = useWorkspace();
	// Observers are read-only and have no chat access. Hide the Ask tab and skip
	// its count query (it 403s for them); passing "" disables the query.
	const isObserver = isReadOnlyRole(workspace?.role);
	// Fetch by id so the project name renders even when the workspace
	// context hasn't yet synced from the URL (saves a one-tick flash).
	const projectQuery = useProjectById({
		projectId: projectId ?? "",
		query: { fields: ["id", "name", "is_canvas_enabled"] },
	});
	const conversationsCountQuery = useConversationsCountByProjectId(
		projectId ?? "",
	);
	const chatsCountQuery = useProjectChatsCountQuery(
		isObserver ? "" : (projectId ?? ""),
		{ hasMessages: true },
	);
	const project = projectQuery.data;
	const processes = useToolStatuses(projectId);
	const ask = useProjectAsk();

	if (!workspaceId || !projectId) return null;
	const base = `/w/${workspaceId}/projects/${projectId}`;
	const onWorkshop = pathname.includes(`${base}/present/map`);
	const presenting =
		onWorkshop && new URLSearchParams(search).get("view") === "popcorn";
	const popcornActive = pathname.includes(
		`/projects/${projectId}/library/popcorn`,
	);
	const libraryActive =
		!popcornActive &&
		(pathname.includes(`/projects/${projectId}/library`) ||
			pathname.includes(`/projects/${projectId}/canvases/`));
	const portalActive = pathname.includes(`/projects/${projectId}/portal/`);

	return (
		<nav className="flex h-full flex-col gap-0.5 p-1.5">
			{/* Back button doubles as the section title: centered label is the
			    current context (the project), not the destination. */}
			<BackButton
				to={`/w/${workspaceId}/home`}
				label={project?.name ?? <Trans>Project</Trans>}
				center
			/>

			<NavItem
				to={`${base}/home`}
				label={<Trans>Overview</Trans>}
				icon={AppWindowIcon}
			/>
			<NavItem
				to={`${base}/brief`}
				label={<Trans>Project brief</Trans>}
				icon={NotePencilIcon}
			/>
			<NavItem
				to={`${base}/portal/welcome`}
				label={<Trans>Portal editor</Trans>}
				icon={DeviceMobileIcon}
				active={portalActive}
				pushes
			/>
			{!isObserver && (
				<NavItem
					to={`${base}/chats/new`}
					onClick={
						ask.enabled && !pathname.includes("/chats/")
							? (event) => {
									if (
										event.metaKey ||
										event.ctrlKey ||
										event.shiftKey ||
										event.altKey ||
										event.button !== 0
									)
										return;
									event.preventDefault();
									ask.toggle();
								}
							: undefined
					}
					active={
						ask.enabled && !pathname.includes("/chats/")
							? ask.opened
							: undefined
					}
					label={<Trans>Ask</Trans>}
					process={{ status: processes.ask, tool: "ask" }}
					icon={ChatCircleDotsIcon}
					badge={chatsCountQuery.data || undefined}
				/>
			)}
			<NavItem
				to={`${base}/conversations`}
				label={<Trans>Conversations</Trans>}
				process={{ status: processes.conversations, tool: "conversations" }}
				icon={ChatCircleTextIcon}
				badge={conversationsCountQuery.data || undefined}
			/>
			<div className="mt-2 flex flex-col gap-0.5">
				{ENABLE_MONITOR && (
					<NavItem
						to={`${base}/monitor`}
						label={<Trans>Monitor</Trans>}
						icon={ChartBarIcon}
						badge={<Trans>Beta</Trans>}
					/>
				)}
				{ENABLE_PRESENT && (
					<NavItem
						to={
							ask.enabled
								? `${base}/present/map?view=popcorn`
								: `${base}/present`
						}
						active={
							ask.enabled
								? presenting ||
									(!onWorkshop && pathname.includes(`${base}/present`))
								: undefined
						}
						label={<Trans>Present</Trans>}
						process={
							ask.enabled
								? undefined
								: { status: processes.present, tool: "present" }
						}
						icon={PlayIcon}
						badge={<Trans>Beta</Trans>}
					/>
				)}
			</div>
			{/* Library is the canvas surface: the env flag mounts the routes,
			    but each project also opts in via the experimental toggle in
			    project settings (is_canvas_enabled). */}
			{!ENABLE_PRESENT && ENABLE_CANVAS && project?.is_canvas_enabled && (
				<NavItem
					to={`${base}/library`}
					label={<Trans>Library</Trans>}
					icon={BooksIcon}
					active={libraryActive}
				/>
			)}
			{/* Popcorn lives in the Library but earns a shortcut. Before the
			    project opts in, the page itself explains and offers to turn it on. */}
			{!ENABLE_PRESENT && ENABLE_CANVAS && (
				<NavItem
					to={`${base}/library/popcorn`}
					label={<Trans>Popcorn</Trans>}
					icon={PopcornIcon}
					badge={<Trans>Beta</Trans>}
					active={popcornActive}
				/>
			)}
			<div className="mt-2 flex flex-col gap-0.5">
				{/* Map takes Analysis's place in the sidebar; /analysis stays
				    routed for existing links but is not listed. */}
				<NavItem
					to={ask.enabled ? `${base}/present/map` : `${base}/map`}
					active={
						ask.enabled
							? (onWorkshop && !presenting) ||
								pathname.includes(`${base}/map`) ||
								pathname.includes(`${base}/report`)
							: undefined
					}
					label={<Trans>Map</Trans>}
					process={{ status: processes.map, tool: "map" }}
					icon={GraphIcon}
					badge={<Trans>Beta</Trans>}
				/>
				{!ask.enabled && (
					<NavItem
						to={`${base}/report`}
						label={<Trans>Report</Trans>}
						process={{ status: processes.report, tool: "report" }}
						icon={FileTextIcon}
						end
					/>
				)}
				{!ask.enabled && ENABLE_REPORT_V2 && (
					<NavItem
						to={`${base}/report/map`}
						label={<ReportV2NavLabel />}
						icon={MapTrifoldIcon}
						badge={<Trans>Beta</Trans>}
					/>
				)}
			</div>
			{/* Who has access, usage, export and the rest (ECHO-1060). Webhooks moved from
			    Automation to Manage, Advanced. */}
			<div className="mt-2 flex flex-col gap-0.5">
				<NavItem
					to={`${base}/access`}
					label={<Trans>Manage</Trans>}
					icon={GearIcon}
					pushes
				/>
			</div>
		</nav>
	);
};
