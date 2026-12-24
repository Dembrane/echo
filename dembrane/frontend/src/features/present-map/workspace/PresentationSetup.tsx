import { Trans } from "@lingui/react/macro";
import { Button, Loader, Stack, Text } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useParams } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import {
	useEnsurePresentation,
	usePresentation,
} from "@/components/present/hooks";
import { usePilotAccess } from "../api";

/** Create the private presentation only. The new host read determines
 * whether this selection may now be previewed for the room. */
export function PresentationSetup({ projectId }: { projectId: string }) {
	const setup = useEnsurePresentation(projectId);
	const client = useQueryClient();
	return (
		<Stack align="start" gap="sm">
			<Text size="sm">
				<Trans>
					Set up a private presentation to preview what the room will see. You
					choose when to share or run an analysis.
				</Trans>
			</Text>
			<Button
				size="sm"
				loading={setup.isPending}
				onClick={() =>
					setup.mutate(false, {
						onSuccess: () =>
							void client.invalidateQueries({
								queryKey: ["project", projectId, "map-pilot", "host"],
							}),
					})
				}
			>
				<Trans>Set up presentation</Trans>
			</Button>
		</Stack>
	);
}

/** The locked Present popover is the only place outside Live analysis
 * that needs to check setup. Stakeholder slides always stay private. */
export default function RoomSetup({
	children,
	enabled,
}: {
	children: ReactNode;
	enabled: boolean;
}) {
	const { projectId = "" } = useParams();
	const access = usePilotAccess(enabled ? projectId : "");
	const check = enabled && access.isSuccess && access.data.canProject;
	const session = usePresentation(check ? projectId : "");
	if (access.isLoading || session.isLoading) return <Loader size="sm" />;
	if (check && session.isError) {
		return (
			<ErrorNotice
				error={session.error}
				onRetry={() => void session.refetch()}
			/>
		);
	}
	if (check && session.data?.can_edit && !session.data.presentation)
		return <PresentationSetup projectId={projectId} />;
	return children;
}
