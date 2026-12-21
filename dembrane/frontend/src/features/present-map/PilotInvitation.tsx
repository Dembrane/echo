import { Trans } from "@lingui/react/macro";
import { Button, Group } from "@mantine/core";
import { MapTrifoldIcon, PopcornIcon } from "@phosphor-icons/react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { usePilotAccess } from "./api";
import { usePilotCatalog } from "./i18n";
import { projectHref } from "./paths";

export function pilotHref(projectId: string, workspaceId?: string) {
	return `${projectHref(projectId, workspaceId)}/present/map`;
}

/** The preview stays faithful to the current screen. Hosts can explore the
 * same project privately without changing a published link or going live. */
export function PilotInvitation({ projectId }: { projectId: string }) {
	const access = usePilotAccess(projectId);
	if (access.isError || access.data?.enabled !== true) return null;
	return <Explore projectId={projectId} />;
}

function Explore({ projectId }: { projectId: string }) {
	const { workspaceId } = useParams();
	if (!usePilotCatalog()) return null;
	const path = pilotHref(projectId, workspaceId);
	return (
		<Group gap={0} ms="auto" wrap="wrap">
			<Button
				size="compact-sm"
				variant="subtle"
				color="gray"
				component={I18nLink}
				state={{ mapFrom: "present" }}
				to={path}
				leftSection={<MapTrifoldIcon aria-hidden size={17} />}
			>
				<Trans>Private Map</Trans>
			</Button>
			<Button
				size="compact-sm"
				variant="subtle"
				color="gray"
				component={I18nLink}
				state={{ mapFrom: "present" }}
				to={`${path}?view=popcorn`}
				leftSection={<PopcornIcon aria-hidden size={17} />}
			>
				<Trans>Play Popcorn</Trans>
			</Button>
		</Group>
	);
}
