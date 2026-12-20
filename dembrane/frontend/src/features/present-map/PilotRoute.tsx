import { Plural, Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { useReportV2Catalog } from "@/features/report-v2/i18n";
import { ApiRequestError } from "@/lib/errors/read";
import { useHostSnapshot } from "./api";
import { usePilotCatalog } from "./i18n";
import { initialPilotView, PilotViewer } from "./viewer";

function PrivateMap({ snapshot }: { snapshot: PilotSnapshot }) {
	const [view, setView] = useState(initialPilotView);
	return (
		<Stack gap="sm">
			{snapshot.truncated && (
				<Text size="sm" role="status">
					<Trans>
						Only part of this project fits on the Map. Counts cover the points
						shown here.
					</Trans>
				</Text>
			)}
			<PilotViewer snapshot={snapshot} view={view} onChange={setView} />
		</Stack>
	);
}

function PilotSession({ projectId }: { projectId: string }) {
	const { state } = useLocation();
	const navigate = useNavigate();
	const query = useHostSnapshot(projectId);
	const ready = useReportV2Catalog();
	const pilotReady = usePilotCatalog();
	const back = () =>
		state?.mapFrom === "present"
			? navigate(-1)
			: navigate("../present", { replace: true });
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
						size="sm"
						variant="subtle"
						leftSection={<ArrowLeftIcon aria-hidden size={18} />}
						onClick={back}
					>
						<Trans>Back to Present</Trans>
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
				) : query.data.points.length === 0 ? (
					<Text role="status">
						<Trans>
							There are no points to preview yet. Return after a Present result
							or approved key point is available.
						</Trans>
					</Text>
				) : (
					<PrivateMap snapshot={query.data} />
				)}
			</Stack>
		</PageContainer>
	);
}

export function PilotRoute() {
	const { projectId = "" } = useParams();
	return <PilotSession key={projectId} projectId={projectId} />;
}
