import { Trans } from "@lingui/react/macro";
import { Button, Group } from "@mantine/core";
import { useSessionStorage } from "@mantine/hooks";
import { MapTrifoldIcon } from "@phosphor-icons/react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { usePilotAccess } from "./api";
import { usePilotCatalog } from "./i18n";
import { projectHref } from "./paths";

export function pilotHref(projectId: string, workspaceId?: string) {
	return `${projectHref(projectId, workspaceId)}/present/map`;
}

export function PilotInvitation({ projectId }: { projectId: string }) {
	const access = usePilotAccess(projectId);
	if (access.isError || access.data?.enabled !== true) return null;
	return <Invite projectId={projectId} />;
}

function Invite({ projectId }: { projectId: string }) {
	const { workspaceId } = useParams();
	// Remember only the introduction, never a project, a filter or a story.
	const [seen, setSeen] = useSessionStorage({
		defaultValue: false,
		getInitialValueInEffect: false,
		key: "present-map-introduction-seen",
	});
	if (!usePilotCatalog()) return null;
	return (
		<Group gap="xs">
			<Button
				size="sm"
				variant={seen ? "subtle" : "outline"}
				component={I18nLink}
				onClick={() => setSeen(true)}
				state={{ mapFrom: "present" }}
				to={pilotHref(projectId, workspaceId)}
				leftSection={<MapTrifoldIcon aria-hidden size={18} />}
			>
				{seen ? (
					<Trans>Private Map</Trans>
				) : (
					<Trans>Try the Map privately</Trans>
				)}
			</Button>
			{!seen && (
				<Button size="sm" variant="subtle" onClick={() => setSeen(true)}>
					<Trans>Keep using Present</Trans>
				</Button>
			)}
		</Group>
	);
}
