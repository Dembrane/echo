import { t } from "@lingui/core/macro";
import { Alert, Stack, Text } from "@mantine/core";
import { WarningCircleIcon } from "@phosphor-icons/react";
import posthog from "posthog-js";
import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import useSessionStorageState from "use-session-storage-state";
import DembraneLoadingSpinner from "@/components/common/DembraneLoadingSpinner";
import { Logo } from "@/components/common/Logo";
import { ENABLE_MONITOR } from "@/config";
import { useVisitorBeacon } from "@/hooks/useVisitorBeacon";
import { errorCode } from "@/lib/errors/read";
import { clearAllParticipantTokens } from "@/lib/participantToken";
import { testId } from "@/lib/testUtils";
import { NotTakingRecordings } from "@/portal/components/NotTakingRecordings";
import { resolvePortalMode } from "@/portal/components/recordingCap";
import { InAppBrowserNotice } from "@/portal/components/start/InAppBrowserNotice";
import ParticipantOnboardingCards from "@/portal/components/start/ParticipantOnboardingCards";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";

/** The start route hides the portal header; this draws its logo row, centred the same way. */
const PortalNotice = ({ children }: { children: React.ReactNode }) => (
	<div className="flex h-full flex-col">
		<header
			className="border-b"
			style={{ borderColor: "var(--app-rule-color)" }}
		>
			<div
				className="container relative mx-auto max-w-2xl px-4 py-2"
				{...testId("portal-header")}
			>
				<Logo h="36px" hideEnvBadge />
			</div>
		</header>
		<div className="flex flex-grow flex-col items-center justify-center p-4">
			{children}
		</div>
	</div>
);

type FunnelStageReport = {
	stage: string;
	tags: string[];
	tagsPreselected: boolean;
};

export const ParticipantStartRoute = () => {
	const { projectId } = useParams<{ projectId: string }>();
	const [searchParams] = useSearchParams();

	useEffect(() => {
		clearAllParticipantTokens();
	}, []);

	// One visitor beacon for the whole portal onboarding, owned here so it
	// fires "scanned" the moment the QR link opens — before the project even
	// loads and before the onboarding deck mounts. The deck reports its finer
	// stage (terms / mic / profile) up via onFunnelStage.
	const [funnel, setFunnel] = useState<FunnelStageReport>({
		stage: "scanned",
		tags: [],
		tagsPreselected: false,
	});
	useVisitorBeacon(projectId, {
		enabled: ENABLE_MONITOR,
		stage: funnel.stage,
		tags: funnel.tags,
		tagsPreselected: funnel.tagsPreselected,
	});

	const {
		data: project,
		isLoading: isLoadingProject,
		error: projectError,
	} = useParticipantProjectById(projectId ?? "");

	const [loadingFinished, setLoadingFinished] = useSessionStorageState(
		"loadingFinished",
		{
			defaultValue: false,
		},
	);

	const landedCaptured = useRef(false);
	useEffect(() => {
		if (!isLoadingProject) {
			setLoadingFinished(true);
			// Funnel entry, fired once per mount. Skip when embedded, so a page that
			// frames the portal does not inflate participant landings (the portal
			// editor's preview never gets here: it starts no analytics, main.tsx).
			// utm_source rides along from the URL.
			if (
				!landedCaptured.current &&
				typeof window !== "undefined" &&
				window.self === window.top
			) {
				landedCaptured.current = true;
				posthog.capture("portal_landed", { project_id: projectId });
			}
		}
	}, [isLoadingProject, setLoadingFinished, projectId]);

	// Held until the organiser confirms the host name on the consent card: not an error.
	if (
		loadingFinished &&
		errorCode(projectError) === "share_gate.awaiting_organiser"
	) {
		return (
			<div className="h-full grow">
				<PortalNotice>
					<Stack align="center" p="xl" {...testId("portal-not-open-yet")}>
						<Text size="lg" ta="center">
							{t`This link is not open yet. The organiser is still setting it up. Please try again later.`}
						</Text>
					</Stack>
				</PortalNotice>
			</div>
		);
	}

	if (loadingFinished && projectError) {
		return (
			<div className="p-4" {...testId("portal-loading-error")}>
				<Alert
					color="red"
					icon={<WarningCircleIcon size={20} />}
					{...testId("portal-error-alert")}
				>
					{t`An error occurred while loading the portal. Please contact the support team.`}
				</Alert>
			</div>
		);
	}

	// Typed text records nothing, so only a used-up AI budget closes it.
	const closed =
		resolvePortalMode(searchParams) === "text"
			? project?.is_ai_available === false
			: project?.is_taking_recordings === false;

	return (
		<div className="h-full grow">
			{isLoadingProject ? (
				<div {...testId("portal-loading-spinner")}>
					<DembraneLoadingSpinner isLoading />
				</div>
			) : closed ? (
				<PortalNotice>
					<NotTakingRecordings
						text={resolvePortalMode(searchParams) === "text"}
					/>
				</PortalNotice>
			) : (
				<ParticipantOnboardingCards
					project={project as ParticipantProject}
					onFunnelStage={setFunnel}
					notice={<InAppBrowserNotice projectId={projectId} />}
				/>
			)}
		</div>
	);
};
