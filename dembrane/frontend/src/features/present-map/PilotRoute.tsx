import { Plural, Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useLocation, useNavigate, useParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { useReportV2Catalog } from "@/features/report-v2/i18n";
import { ApiRequestError } from "@/lib/errors/read";
import { useHostSnapshot } from "./api";
import { usePilotCatalog } from "./i18n";
import { MapWorkshop } from "./MapWorkshop";
import { useRehearsal } from "./useRehearsal";

function PilotSession({ projectId }: { projectId: string }) {
	const { state, search } = useLocation();
	const fromAsk =
		state?.mapFrom === "ask" ||
		new URLSearchParams(search).get("from") === "ask";
	const navigate = useNavigate();
	const query = useHostSnapshot(projectId);
	const rehearsal = useRehearsal();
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
		<PageContainer density="tight" width="full">
			<Stack gap="lg">
				<Group align="center" gap="sm" justify="space-between">
					<Title order={2}>
						<Trans>Private Map</Trans>
					</Title>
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
				) : query.data.points.length === 0 && !rehearsal.story.steps.length ? (
					<Text role="status">
						<Trans>
							There are no points to preview yet. Return after a Present result
							or approved key point is available.
						</Trans>
					</Text>
				) : (
					<MapWorkshop
						projectId={projectId}
						snapshot={query.data}
						rehearsal={rehearsal}
					/>
				)}
			</Stack>
		</PageContainer>
	);
}

export function PilotRoute() {
	const { projectId = "" } = useParams();
	return <PilotSession key={projectId} projectId={projectId} />;
}
