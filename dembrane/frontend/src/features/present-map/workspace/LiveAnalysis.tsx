import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader, Stack, Text } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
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
import { invalidateFreeAllowance } from "@/hooks/useFreeAllowance";
import { bff } from "@/lib/bff";
import { pilotPath } from "../api";
import { PresentationSetup } from "./PresentationSetup";

function PrepareStakeholders({
	projectId,
	disabled,
	onRefused,
}: {
	projectId: string;
	disabled: boolean;
	onRefused: (error: unknown) => boolean;
}) {
	const client = useQueryClient();
	const { isPending, isSuccess, error, mutate, reset } = useMutation({
		mutationFn: () => bff.post(`${pilotPath(projectId)}/stakeholders/prepare`),
		onError: onRefused,
		onSettled: () => void invalidateFreeAllowance(client),
		retry: false,
	});
	// The heatmap query already observes the result. If no pairs are found
	// keep a manual retry available after the worker's cooldown.
	useEffect(() => {
		if (!isSuccess) return;
		const timer = window.setTimeout(reset, 30_000);
		return () => window.clearTimeout(timer);
	}, [isSuccess, reset]);
	if (isSuccess)
		return (
			<Text size="sm" role="status">
				<Trans>
					Analysis requested. The heatmap will appear here when the results are
					ready.
				</Trans>
			</Text>
		);
	return (
		<>
			{error && <ErrorNotice error={error} />}
			<Button
				size="sm"
				loading={isPending}
				disabled={disabled}
				onClick={() => mutate()}
			>
				<Trans>Analyse stakeholders</Trans>
			</Button>
		</>
	);
}

function AnalysisActions({
	projectId,
	presentation,
	stakeholdersOnly,
}: {
	projectId: string;
	presentation: Presentation;
	stakeholdersOnly: boolean;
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
			{!stakeholdersOnly && (
				<StatusLine
					live={active}
					liveUntil={loop?.expires_at}
					booking={booking}
					isPublic={!!settings.public}
				/>
			)}
			<Text size="sm" maw="44ch">
				{stakeholdersOnly ? (
					<Trans>
						A language model will look for links between groups across all
						project conversations.
					</Trans>
				) : (
					<Trans>
						Playback uses existing results. A new analysis also reads
						conversations outside your current selection.
					</Trans>
				)}
			</Text>
			{settings.public &&
				(!stakeholdersOnly ||
					(settings.presentation?.blocks.includes("stakeholders") ??
						settings.tabs?.stakeholders)) && (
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
				{stakeholdersOnly ? (
					<PrepareStakeholders
						projectId={projectId}
						disabled={!!budget?.exhausted}
						onRefused={wall.openFor}
					/>
				) : (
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
				)}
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
export default function LiveAnalysis({
	projectId,
	stakeholdersOnly = false,
}: {
	projectId: string;
	stakeholdersOnly?: boolean;
}) {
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
				<AnalysisActions
					projectId={projectId}
					presentation={presentation}
					stakeholdersOnly={stakeholdersOnly}
				/>
			) : can_edit ? (
				<PresentationSetup projectId={projectId} />
			) : (
				<Text size="sm">
					<Trans>Only a project editor can run an analysis.</Trans>
				</Text>
			)}
		</Stack>
	);
}
