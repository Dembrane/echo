import { Trans } from "@lingui/react/macro";
import {
	ChartLineIcon,
	DownloadSimpleIcon,
	SlidersHorizontalIcon,
	UsersThreeIcon,
} from "@phosphor-icons/react";
import { useParams } from "react-router";
import { useWorkspace } from "@/hooks/useWorkspace";
import { maySee } from "@/lib/roles";
import { BackButton } from "../../primitives/BackButton";
import { NavItem } from "../../primitives/NavItem";

export const ProjectSettingsView = () => {
	const { workspaceId, projectId } = useParams<{
		workspaceId: string;
		projectId: string;
	}>();

	const { workspace } = useWorkspace();

	if (!workspaceId || !projectId) return null;
	const base = `/w/${workspaceId}/projects/${projectId}`;

	return (
		<nav className="flex flex-col gap-0.5 p-1.5">
			<BackButton to={`${base}/home`} label={<Trans>Manage</Trans>} center />
			<NavItem
				to={`${base}/access`}
				label={<Trans>Access</Trans>}
				icon={UsersThreeIcon}
			/>
			{maySee(workspace, "workspace:view_usage") && (
				<NavItem
					to={`${base}/usage`}
					label={<Trans>Usage</Trans>}
					icon={ChartLineIcon}
				/>
			)}
			{/* The export is the transcripts. */}
			{maySee(workspace, "conversation:read") && (
				<NavItem
					to={`${base}/export`}
					label={<Trans>Export</Trans>}
					icon={DownloadSimpleIcon}
				/>
			)}
			{/* Webhooks, the experimental switch, moving and deleting (ECHO-1060). */}
			<NavItem
				to={`${base}/advanced`}
				label={<Trans>Advanced</Trans>}
				icon={SlidersHorizontalIcon}
			/>
		</nav>
	);
};
