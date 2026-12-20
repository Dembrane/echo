import { Trans } from "@lingui/react/macro";
import { Button } from "@mantine/core";
import { MapTrifoldIcon } from "@phosphor-icons/react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { usePilotAccess } from "./api";
import { usePilotCatalog } from "./i18n";

export function pilotHref(projectId: string, workspaceId?: string) {
	return `${workspaceId ? `/w/${workspaceId}` : ""}/projects/${projectId}/present/map`;
}

export function PilotInvitation({ projectId }: { projectId: string }) {
	const access = usePilotAccess(projectId);
	if (access.isError || access.data?.enabled !== true) return null;
	return <Invite projectId={projectId} />;
}

function Invite({ projectId }: { projectId: string }) {
	const { workspaceId } = useParams();
	if (!usePilotCatalog()) return null;
	return (
		<Button
			size="sm"
			component={I18nLink}
			state={{ mapFrom: "present" }}
			to={pilotHref(projectId, workspaceId)}
			leftSection={<MapTrifoldIcon aria-hidden size={18} />}
		>
			<Trans>Try the Map privately</Trans>
		</Button>
	);
}
