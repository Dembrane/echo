import { Trans } from "@lingui/react/macro";
import { Group, Loader, Stack, Text } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { AiBudgetNotice } from "@/components/popcorn/AiBudgetNotice";
import {
	liveBooking,
	usePopcornLiveMutation,
	usePopcornStopLiveMutation,
	useRefreshPopcornMutation,
} from "@/components/popcorn/hooks";
import { type Presentation, usePresentation } from "@/components/present/hooks";
import { LiveButton } from "@/components/sharing/LiveButton";
import { StatusLine } from "@/components/sharing/StatusLine";
import {
	AiBudgetWall,
	useAiBudgetWall,
} from "@/components/workspace/AiBudgetWall";
import { PresentationSetup } from "./PresentationSetup";

function AnalysisActions({
	projectId,
	presentation,
}: {
	projectId: string;
	presentation: Presentation;
}) {
	const { workspaceId = "" } = useParams();
	const { id, loop, settings, ai_budget: budget } = presentation;
	const refresh = useRefreshPopcornMutation(projectId, id);
	const live = usePopcornLiveMutation(projectId, id);
	const stop = usePopcornStopLiveMutation(projectId, id);
	const client = useQueryClient();
	const wall = useAiBudgetWall();
	const options = {
		onError: (error: unknown) => {
			wall.openFor(error);
		},
		onSuccess: () => {
			void client.invalidateQueries({
				queryKey: ["project", projectId, "map-pilot"],
			});
		},
	};
	const active = loop?.mode === "live";
	const booking = liveBooking(loop);
	return (
		<>
			<StatusLine
				live={active}
				liveUntil={loop?.expires_at}
				booking={booking}
				isPublic={!!settings.public}
			/>
			<Text size="sm">
				<Trans>
					Playback uses existing results. A new analysis also reads
					conversations outside your current selection.
				</Trans>
			</Text>
			{settings.public && (
				<Text size="sm">
					<Trans>New results can appear on the public presentation.</Trans>
				</Text>
			)}
			<AiBudgetNotice
				projectId={projectId}
				workspaceId={workspaceId}
				status={budget}
			/>
			<Group>
				<LiveButton
					defaultAction="analyse-once"
					live={active}
					booking={booking}
					analysisDisabled={!!budget?.exhausted}
					pending={refresh.isPending || live.isPending || stop.isPending}
					onAnalyseNow={() => refresh.mutate(undefined, options)}
					onGoLive={(hours) => live.mutate({ hours }, options)}
					onReadyBy={(hours, readyBy) =>
						live.mutate({ hours, readyBy }, options)
					}
					onStop={() => stop.mutate(undefined, options)}
				/>
			</Group>
			<AiBudgetWall
				{...wall.props}
				action="popcorn"
				projectId={projectId}
				workspaceId={workspaceId}
			/>
		</>
	);
}

/** Only mounted on explicit request in the private workspace. Opening the
 * drawer is read-only, even for an unconfigured project. */
export default function LiveAnalysis({ projectId }: { projectId: string }) {
	const session = usePresentation(projectId);
	if (session.isPending) return <Loader size="sm" />;
	if (session.isError)
		return (
			<ErrorNotice
				error={session.error}
				onRetry={() => void session.refetch()}
			/>
		);
	const { can_edit, presentation } = session.data;
	return (
		<Stack align="start" gap="md">
			{presentation && can_edit ? (
				<AnalysisActions projectId={projectId} presentation={presentation} />
			) : can_edit ? (
				<PresentationSetup projectId={projectId} />
			) : (
				<Text size="sm">
					<Trans>
						Open the presentation editor to check this session’s settings.
					</Trans>
				</Text>
			)}
		</Stack>
	);
}
