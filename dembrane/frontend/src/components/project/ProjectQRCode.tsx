import { Trans } from "@lingui/react/macro";
import { Button, Paper, Skeleton, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { LockIcon } from "@phosphor-icons/react";
import { lazy, Suspense } from "react";
import { useParams } from "react-router";
import {
	type ShareLinkSource,
	useProjectSharingLink,
} from "@/components/project/useProjectSharingLink";
import { EventPrintoutsItem, QRShare } from "@/components/sharing/Share";
import { type PortalShareMethod, track } from "@/lib/analytics/events";

// eslint-disable-next-line react-refresh/only-export-components
export { type ShareLinkSource, useProjectSharingLink };

// Loaded only when a dashboard host opens the share-gate modal so portal callers
// stay within the first-load bundle budget.
const LazyShareGateModal = lazy(() =>
	import("@/components/project/ShareGateModal").then((m) => ({
		default: m.ShareGateModal,
	})),
);

interface ProjectQRCodeProps {
	project?: Project;
}

export const ProjectQRCode = ({ project }: ProjectQRCodeProps) => {
	const { workspaceId = "" } = useParams();
	const [gateOpened, gateHandlers] = useDisclosure(false);
	// Each surface gets its own utm_source: the code on screen (scanned), Open
	// link (a host clicking through), Copy link, and the downloaded PNG.
	const scanLink = useProjectSharingLink(project, "qr_scan");
	const clickLink = useProjectSharingLink(project, "qr_click");
	const copyLink = useProjectSharingLink(project, "copy_link");
	const downloadLink = useProjectSharingLink(project, "qr_download");

	if (!project) {
		return <Skeleton height={200} />;
	}

	if (!project.is_conversation_allowed) {
		return (
			<Text size="sm">
				<Trans>Please enable participation to enable sharing</Trans>
			</Text>
		);
	}

	// Keep the participant URL and QR code completely out of the DOM while the
	// organiser gate is pending.
	if (project.is_share_gate_pending) {
		return (
			<>
				<Paper withBorder p="lg" data-testid="share-gate-locked">
					<Stack
						align="center"
						gap="sm"
						py="sm"
						style={{ textAlign: "center" }}
					>
						<LockIcon size={20} />
						<Text size="sm" c="dimmed" maw={320}>
							<Trans>
								Confirm who is hosting this project before sharing the
								participant link.
							</Trans>
						</Text>
						<Button
							onClick={gateHandlers.open}
							data-testid="share-gate-unlock-button"
						>
							<Trans>Set host name and unlock link</Trans>
						</Button>
					</Stack>
				</Paper>
				{gateOpened && (
					<Suspense fallback={null}>
						<LazyShareGateModal
							projectId={project.id}
							opened={gateOpened}
							onClose={gateHandlers.close}
						/>
					</Suspense>
				)}
			</>
		);
	}

	if (!scanLink || !copyLink) {
		return <Skeleton height={200} />;
	}

	// The portal link handed on: copied, the QR saved as an image, or printed on the
	// event sheets (the QR people scan). Opening the link is the host testing, not sharing.
	const shared = (method: PortalShareMethod) => {
		if (project?.id)
			track("portal_link_shared", { method, project_id: project.id });
	};

	return (
		<QRShare
			onAction={(action) => {
				if (action === "copy" || action === "download") shared(action);
			}}
			links={{
				download: downloadLink ?? undefined,
				open: clickLink ?? undefined,
				scan: scanLink,
				url: copyLink,
			}}
			fileName={project.name || "code"}
			extras={
				project.id && (
					<EventPrintoutsItem
						workspaceId={workspaceId}
						projectId={project.id}
						onClick={() => shared("qr")}
					/>
				)
			}
		/>
	);
};
