import { i18n } from "@lingui/core";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Group,
	SimpleGrid,
	Skeleton,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { useParams } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { AiBudgetNotice } from "@/components/popcorn/AiBudgetNotice";
import {
	liveBooking,
	type PopcornDetail,
	useInvalidatePopcorn,
	useProjectPopcorn,
} from "@/components/popcorn/hooks";
import { PopcornActions } from "@/components/popcorn/PopcornActions";
import { PopcornHistory } from "@/components/popcorn/PopcornHistory";
import { PopcornIntroModal } from "@/components/popcorn/PopcornIntroModal";
import { PopcornLanguageSettings } from "@/components/popcorn/PopcornLanguageSettings";
import { PopcornOpeningSettings } from "@/components/popcorn/PopcornOpeningSettings";
import { PopcornScreenSettings } from "@/components/popcorn/PopcornScreenSettings";
import { PopcornShare } from "@/components/popcorn/PopcornShare";
import { PopcornStart } from "@/components/popcorn/PopcornStart";
import { PopcornStatus } from "@/components/popcorn/PopcornStatus";
import { PopcornVoiceSection } from "@/components/popcorn/PopcornVoiceSection";
import { useProjectById } from "@/components/project/hooks";
import { bookingParts } from "@/components/sharing/StatusLine";
import { API_BASE_URL, ENABLE_CANVAS } from "@/config";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useServerEvents } from "@/hooks/useServerEvents";
import { useWorkspace } from "@/hooks/useWorkspace";
import { maySee } from "@/lib/roles";
import { testId } from "@/lib/testUtils";

function statusLine(popcorn: PopcornDetail): string {
	const loop = popcorn.loop;
	const counts = popcorn.counts;
	const booking = bookingParts(liveBooking(loop), i18n.locale);
	if (counts.conversations === 0)
		return [t`Waiting for the first conversation`, ...booking].join(" · ");
	const parts = [
		plural(counts.conversations, {
			one: "# conversation",
			other: "# conversations",
		}),
		plural(counts.phrases, { one: "# phrase", other: "# phrases" }),
		t`${counts.validated ?? 0} validated`,
	];
	if (counts.held_back) parts.push(t`${counts.held_back} held back`);
	if (loop?.mode === "live") {
		const expiry = loop.expires_at ? new Date(loop.expires_at) : null;
		const every = loop.cadence_minutes ?? 2;
		parts.push(
			expiry && !Number.isNaN(expiry.getTime())
				? t`live until ${format(expiry, "EEE d MMM, HH:mm")}, reads every ${every} min`
				: t`live, reads every ${every} min`,
		);
	}
	parts.push(...booking);
	return parts.join(" · ");
}

// The dashboard is the control surface: what the session did, what a host
// can do with it, and every switch the room's screen answers to. The screen
// itself opens in its own tab, the presenter view.
function PopcornSession({
	projectId,
	workspaceId,
	popcorn,
}: {
	projectId: string;
	workspaceId: string;
	popcorn: PopcornDetail;
}) {
	const { workspace } = useWorkspace();
	const canEdit = maySee(workspace, "project:update");
	const invalidate = useInvalidatePopcorn(projectId);
	const queryClient = useQueryClient();
	useDocumentTitle(`${popcorn.name} | dembrane`);

	// The deck follows the same events on its own. This stream keeps the
	// counts, the status line and the saved runs in step with the tick; nothing
	// on this page polls. `connected` lands here too, also after a reconnect,
	// so whatever an event lost while the stream was down is refetched then.
	useServerEvents(
		`${API_BASE_URL}/v2/bff/popcorn/${encodeURIComponent(popcorn.id)}/events`,
		["update"],
		() => {
			invalidate();
			queryClient.invalidateQueries({
				queryKey: ["popcorn", popcorn.id, "versions"],
			});
		},
	);

	return (
		<PageContainer width="full" density="tight">
			<Stack gap="lg">
				<Stack gap={2} className="min-w-0">
					<Group gap="sm" align="center" wrap="nowrap">
						<Title order={2} className="truncate">
							{popcorn.name}
						</Title>
						<Badge size="sm" color="mauve" c="graphite">
							<Trans>Beta</Trans>
						</Badge>
					</Group>
					<Text size="sm" c="dimmed" {...testId("popcorn-status-line")}>
						{statusLine(popcorn)}
					</Text>
				</Stack>
				<PopcornActions projectId={projectId} popcorn={popcorn} />
				<AiBudgetNotice
					status={popcorn.ai_budget}
					workspaceId={workspaceId}
					projectId={projectId}
				/>
				<SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
					<PopcornStatus popcorn={popcorn} />
					{canEdit && (
						<>
							<PopcornScreenSettings projectId={projectId} popcorn={popcorn} />
							<PopcornLanguageSettings
								projectId={projectId}
								popcorn={popcorn}
							/>
							<PopcornOpeningSettings projectId={projectId} popcorn={popcorn} />
							<PopcornVoiceSection projectId={projectId} popcorn={popcorn} />
							<PopcornShare projectId={projectId} popcorn={popcorn} />
						</>
					)}
					<PopcornHistory popcorn={popcorn} />
				</SimpleGrid>
			</Stack>
		</PageContainer>
	);
}

function PopcornLoading() {
	return (
		<PageContainer width="full" density="tight">
			<Stack gap="md">
				<Stack gap="xs">
					<Skeleton height={32} width={280} />
					<Skeleton height={16} width={320} />
				</Stack>
				<Group gap="xs">
					<Skeleton height={36} width={200} radius="md" />
					<Skeleton height={36} width={96} />
					<Skeleton height={36} width={96} />
					<Skeleton height={36} width={96} />
				</Group>
				<Skeleton height={320} />
			</Stack>
		</PageContainer>
	);
}

export const PopcornRoute = () => {
	const { projectId, workspaceId } = useParams<{
		projectId: string;
		workspaceId: string;
	}>();
	const navigate = useI18nNavigate();
	const { workspace } = useWorkspace();
	const canEdit = maySee(workspace, "project:update");
	const projectQuery = useProjectById({
		projectId: projectId ?? "",
		query: { fields: ["id", "name", "is_canvas_enabled"] },
	});
	const canvasEnabled = !!projectQuery.data?.is_canvas_enabled;
	const popcornQuery = useProjectPopcorn(
		canvasEnabled ? (projectId ?? "") : "",
	);

	if (!ENABLE_CANVAS || !projectId) return null;
	if (projectQuery.isLoading) return <PopcornLoading />;
	if (!canvasEnabled && !canEdit) {
		return (
			<PageContainer width="md">
				<Text size="sm" c="dimmed">
					<Trans>The host hasn’t prepared a presentation yet.</Trans>
				</Text>
			</PageContainer>
		);
	}
	if (!canvasEnabled) {
		return (
			<PopcornIntroModal
				opened
				projectId={projectId}
				onClose={() => navigate(`/w/${workspaceId}/projects/${projectId}/home`)}
			/>
		);
	}
	if (popcornQuery.isLoading) return <PopcornLoading />;
	if (popcornQuery.isError) {
		return (
			<PageContainer width="md">
				<ErrorNotice
					error={popcornQuery.error}
					onRetry={() => popcornQuery.refetch()}
					title={t`Popcorn could not be loaded`}
				/>
			</PageContainer>
		);
	}
	const popcorn = popcornQuery.data?.popcorn;
	if (!popcorn && !canEdit) {
		return (
			<PageContainer width="md">
				<Text size="sm" c="dimmed">
					<Trans>The host hasn’t prepared a presentation yet.</Trans>
				</Text>
			</PageContainer>
		);
	}
	if (!popcorn) {
		return (
			<PopcornStart
				projectId={projectId}
				projectName={projectQuery.data?.name ?? ""}
				readiness={popcornQuery.data?.readiness}
			/>
		);
	}
	return (
		<PopcornSession
			projectId={projectId}
			workspaceId={workspaceId ?? ""}
			popcorn={popcorn}
		/>
	);
};
