import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { I18nLink } from "@/components/common/i18nLink";
import { QRCode } from "@/components/common/QRCode";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { ApiRequestError } from "@/lib/errors/read";
import type { useHostSnapshot } from "./api";
import { MapWorkshop } from "./MapWorkshop";
import { projectHref } from "./paths";
import { RoomPreview } from "./room/RoomPreview";
import { initialStory } from "./story";
import { useSavedViews } from "./useSavedViews";
import { SessionTools } from "./workspace/SessionTools";
import classes from "./workspace/workspace.module.css";

export interface SessionProps {
	projectId: string;
	query: ReturnType<typeof useHostSnapshot>;
	ready: boolean;
}

function Opening({
	showInvitation,
	children,
	snapshot,
	open,
}: {
	showInvitation: boolean;
	children?: ReactNode;
	snapshot: PilotSnapshot;
	open: () => void;
}) {
	const { awaiting } = snapshot;
	const joinUrl = showInvitation ? snapshot.joinUrl : undefined;
	return (
		<div className={classes.waiting}>
			<div className={classes.actions}>
				<SessionTools compact />
			</div>
			<div className={classes.invitation}>
				{joinUrl && (
					<QRCode
						value={joinUrl}
						href={joinUrl}
						className={classes.code}
						aria-label={t`Open participant portal`}
					/>
				)}
				<Stack align="start" gap="md">
					<Title order={2}>
						{joinUrl ? (
							<Trans>Scan to join this project</Trans>
						) : (
							<Trans>Waiting for the first contribution.</Trans>
						)}
					</Title>
					<Text role="status">
						{awaiting === "recording" ? (
							<Trans>A conversation is being recorded.</Trans>
						) : awaiting === "reading" ? (
							<Trans>Present is reading the first conversations.</Trans>
						) : (
							<Trans>
								Approved titles, summaries and key points appear here
								automatically.
							</Trans>
						)}
					</Text>
					{awaiting && (
						<Button onClick={open}>
							<Trans>Open live Popcorn</Trans>
						</Button>
					)}
					{children}
				</Stack>
			</div>
		</div>
	);
}

export function PilotSession({ projectId, query, ready }: SessionProps) {
	const { state, search } = useLocation();
	const { workspaceId } = useParams();
	const presenting = new URLSearchParams(search).get("view") === "popcorn";
	const fromAsk =
		state?.mapFrom === "ask" ||
		new URLSearchParams(search).get("from") === "ask";
	const navigate = useNavigate();
	const [opening, setOpening] = useState(false);
	const savedViews = useSavedViews(
		projectId,
		query.isError ? undefined : query.data,
	);
	const back = () =>
		state?.mapFrom === "present" || state?.mapFrom === "ask"
			? navigate(-1)
			: navigate(fromAsk ? "../chats/new" : "../present", { replace: true });
	if (!ready) return <BeautifulLoading />;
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
					!query.data.conversations.length &&
					!savedViews.story.steps.length &&
					(!search || presenting) ? (
					<Opening
						showInvitation={presenting}
						snapshot={query.data}
						open={() => setOpening(true)}
					>
						{!presenting && (
							<Group gap="xs">
								<Button
									component={I18nLink}
									to={`${projectHref(projectId, workspaceId)}/present/map?panel=library`}
									color="gray"
									variant="subtle"
								>
									<Trans>Library</Trans>
								</Button>
								<Button
									component={I18nLink}
									to={`${projectHref(projectId, workspaceId)}/present/map?view=arguments`}
									variant="subtle"
								>
									<Trans>Arguments</Trans>
								</Button>
							</Group>
						)}
					</Opening>
				) : (
					<MapWorkshop
						projectId={projectId}
						snapshot={query.data}
						savedViews={savedViews}
					/>
				)}
			</Stack>
		</div>
	);
}
