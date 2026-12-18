import { t } from "@lingui/core/macro";
import { ActionIcon, Box, Group } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { GearSixIcon, QrCodeIcon } from "@phosphor-icons/react";
import { useLocation, useParams } from "react-router";
import useSessionStorageState from "use-session-storage-state";
import { testId } from "@/lib/testUtils";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { Logo } from "../../components/common/Logo";
import { ParticipantShareModal } from "../components/ParticipantShareModal";
import { ParticipantSettingsModal } from "../components/settings/ParticipantSettingsModal";

/** The audio conversation, its lenses, and the screens under them. */
const RECORDING_SCREEN =
	/\/conversation\/[^/]+(\/(explore|verify|refine)(\/.*)?)?\/?$/;

export const ParticipantHeader = () => {
	const [loadingFinished] = useSessionStorageState("loadingFinished", {
		defaultValue: true,
	});
	const { pathname } = useLocation();
	const { projectId } = useParams();
	const [settingsOpened, { open: openSettings, close: closeSettings }] =
		useDisclosure(false);
	const [shareOpened, { open: openShare, close: closeShare }] =
		useDisclosure(false);
	const projectQuery = useParticipantProjectById(projectId ?? "");

	// A reader of a shared receipt has no microphone to set up and no session to share.
	const hideHeaderActions =
		pathname.includes("start") ||
		pathname.includes("finish") ||
		/\/receipt\/?$/.test(pathname);
	// The audio conversation and its lenses draw their own frame.
	const hideHeader =
		pathname.includes("start") || RECORDING_SCREEN.test(pathname);

	if (!loadingFinished || hideHeader) {
		return null;
	}

	return (
		<>
			<ParticipantSettingsModal
				opened={settingsOpened}
				onClose={closeSettings}
			/>
			<ParticipantShareModal
				opened={shareOpened}
				onClose={closeShare}
				project={projectQuery.data}
			/>
			{/* The rule runs edge to edge; the contents keep to the same column
			    as the page below, so on a wide screen the logo and the actions
			    line up with the text rather than the window. */}
			<Box
				component="header"
				className="border-b"
				style={{ borderColor: "var(--app-rule-color)" }}
			>
				<Group
					justify="space-between"
					wrap="nowrap"
					className="container relative mx-auto max-w-2xl px-4 py-2"
					{...testId("portal-header")}
				>
					<Box className="min-w-0">
						<Logo h="36px" hideEnvBadge />
					</Box>
					{!hideHeaderActions && (
						<Group gap="lg" wrap="nowrap">
							<ActionIcon
								onClick={openShare}
								title={t`Share portal`}
								aria-label={t`Share portal`}
								{...testId("portal-header-share-button")}
							>
								<QrCodeIcon size={20} />
							</ActionIcon>
							<ActionIcon
								onClick={openSettings}
								title={t`Settings`}
								aria-label={t`Settings`}
								{...testId("portal-header-settings-button")}
							>
								<GearSixIcon size={20} />
							</ActionIcon>
						</Group>
					)}
				</Group>
			</Box>
		</>
	);
};
