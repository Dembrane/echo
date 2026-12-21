import { Plural, Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useReportV2Catalog } from "@/features/report-v2/i18n";
import { ApiRequestError } from "@/lib/errors/read";
import { useHostSnapshot } from "./api";
import { usePilotCatalog } from "./i18n";
import { MapWorkshop } from "./MapWorkshop";
import { projectHref } from "./paths";
import { RoomPreview } from "./room/RoomPreview";
import { initialStory } from "./story";
import { useRehearsal } from "./useRehearsal";
import { SessionTools } from "./workspace/SessionTools";
import classes from "./workspace/workspace.module.css";

function PilotSession({ projectId }: { projectId: string }) {
	const { state, search } = useLocation();
	const { workspaceId } = useParams();
	const fromAsk =
		state?.mapFrom === "ask" ||
		new URLSearchParams(search).get("from") === "ask";
	const navigate = useNavigate();
	const query = useHostSnapshot(projectId);
	const [opening, setOpening] = useState(false);
	const rehearsal = useRehearsal(
		projectId,
		query.isError ? undefined : query.data,
	);
	const ready = useReportV2Catalog();
	const pilotReady = usePilotCatalog();
	const back = () =>
		state?.mapFrom === "present" || state?.mapFrom === "ask"
			? navigate(-1)
			: navigate(fromAsk ? "../chats/new" : "../present", { replace: true });
	if (!ready || !pilotReady) return <BeautifulLoading />;
	const unavailable =
		query.error instanceof ApiRequestError &&
		[401, 403, 404].includes(query.error.status);
	return (
		<div className={classes.container}>
			<Stack gap={0} h="100%" className="ph-no-capture">
				<Group
					align="center"
					gap="sm"
					justify="space-between"
					className={
						fromAsk || state?.mapFrom === "present" ? classes.back : "sr-only"
					}
				>
					<Title order={2}>
						<Trans>Private Map</Trans>
					</Title>
					{(fromAsk || state?.mapFrom === "present") && (
						<Button
							className="app-flush"
							size="sm"
							variant="subtle"
							leftSection={<ArrowLeftIcon aria-hidden size={18} />}
							onClick={back}
						>
							{fromAsk ? (
								<Trans>Back to Ask</Trans>
							) : (
								<Trans>Back to Present</Trans>
							)}
						</Button>
					)}
				</Group>
				{!query.isError && !!query.data?.staleConversations && (
					<Text c="dimmed" size="sm" role="status">
						<Plural
							value={query.data.staleConversations}
							one="A conversation changed. Its earlier Present phrases are hidden until the next analysis."
							other="# conversations changed. Their earlier Present phrases are hidden until the next analysis."
						/>
					</Text>
				)}
				{query.isPending ? (
					<BeautifulLoading />
				) : unavailable ? (
					<Text role="status">
						<Trans>
							This private preview is unavailable for this project or account.
						</Trans>
					</Text>
				) : query.isError ? (
					<ErrorNotice
						error={query.error}
						onRetry={() => void query.refetch()}
					/>
				) : opening ? (
					<RoomPreview
						opening
						snapshot={query.data}
						projectId={projectId}
						story={initialStory}
						onStep={() => {}}
						onExit={() => setOpening(false)}
					/>
				) : query.data.points.length === 0 &&
					!rehearsal.story.steps.length &&
					(!search || new URLSearchParams(search).get("view") === "popcorn") ? (
					<Stack p="md" align="start">
						{query.data.awaiting ? (
							<>
								<Text role="status">
									{query.data.awaiting === "recording" ? (
										<Trans>A conversation is being recorded.</Trans>
									) : query.data.awaiting === "reading" ? (
										<Trans>Present is reading the first conversations.</Trans>
									) : (
										<Trans>Waiting for the first key point.</Trans>
									)}
								</Text>
								<Button onClick={() => setOpening(true)}>
									<Trans>Open live Popcorn</Trans>
								</Button>
							</>
						) : (
							<Text role="status">
								<Trans>
									Key points appear here when someone approves one or Present
									has a result.
								</Trans>
							</Text>
						)}
						<SessionTools />
						<Button
							component={I18nLink}
							to={`${projectHref(projectId, workspaceId)}/map`}
							variant="subtle"
						>
							<Trans>Open argument map</Trans>
						</Button>
					</Stack>
				) : (
					<MapWorkshop
						projectId={projectId}
						snapshot={query.data}
						rehearsal={rehearsal}
					/>
				)}
			</Stack>
		</div>
	);
}

export function PilotRoute() {
	const { projectId = "" } = useParams();
	return <PilotSession key={projectId} projectId={projectId} />;
}
