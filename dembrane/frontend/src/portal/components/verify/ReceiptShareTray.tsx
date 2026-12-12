import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Drawer, Group, Stack, Text } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import {
	CheckIcon,
	CopyIcon,
	QrCodeIcon,
	ShareNetworkIcon,
} from "@phosphor-icons/react";
import posthog from "posthog-js";
import { QRCode } from "@/components/common/QRCode";
import { useProjectSharingLink } from "@/components/project/useProjectSharingLink";
import { testId } from "@/lib/testUtils";
import { ReadOnlyBadge } from "@/portal/routes/ParticipantSharedReceipt";

/** The read-only link: the portal's start link with its path set to `receipt?k=<token>`. */
export const receiptShareLink = (startLink: string, shareToken: string) => {
	const url = new URL(startLink);
	url.pathname = url.pathname.replace(/\/start$/, "/receipt");
	url.search = new URLSearchParams({ k: shareToken }).toString();
	return url.toString();
};

/** The bottom tray of the finish page's Share: the receipt's QR code and link. */
export const ReceiptShareTray = ({
	opened,
	onClose,
	project,
	shareToken,
	title,
	onSessionQr,
}: {
	opened: boolean;
	onClose: () => void;
	project?: Project;
	shareToken: string;
	/** The approved title, when there is one. */
	title: string | null;
	/** Closes the tray and opens the session QR, for a new recording. */
	onSessionQr: () => void;
}) => {
	const startLink = useProjectSharingLink(project, "portal");
	const link = startLink ? receiptShareLink(startLink, shareToken) : null;
	const clipboard = useClipboard({ timeout: 2000 });
	const native = typeof navigator !== "undefined" && "share" in navigator;

	// The link and the token never go to analytics.
	const track = (method: "native" | "copy") =>
		posthog.capture("portal_receipt_share_selected", {
			method,
			project_id: project?.id,
		});

	const share = async () => {
		if (!link) return;
		if (!native) {
			track("copy");
			clipboard.copy(link);
			return;
		}
		track("native");
		try {
			await navigator.share({ title: title ?? undefined, url: link });
		} catch (error) {
			if (error instanceof DOMException && error.name === "AbortError") return;
			console.error("Could not open the share menu", error);
		}
	};

	return (
		<Drawer
			opened={opened}
			onClose={onClose}
			position="bottom"
			size="auto"
			title={t({
				id: "participant.receipt.share.title",
				message: "Share this receipt",
			})}
			{...testId("portal-receipt-share-tray")}
		>
			<Stack gap="md" align="center">
				{link && (
					<QRCode
						value={link}
						className="w-[min(70vw,40dvh)]"
						{...testId("portal-receipt-share-qr")}
					/>
				)}
				{title && (
					<Text size="lg" ta="center">
						{title}
					</Text>
				)}
				<ReadOnlyBadge />
				{link && (
					<Button
						variant="filled"
						size="md"
						fullWidth
						onClick={() => void share()}
						leftSection={
							native ? (
								<ShareNetworkIcon size={16} weight="light" />
							) : clipboard.copied ? (
								<CheckIcon size={16} weight="light" />
							) : (
								<CopyIcon size={16} weight="light" />
							)
						}
						{...testId("portal-receipt-share-link-button")}
					>
						{native ? (
							<Trans id="participant.receipt.share.share_link">
								Share link
							</Trans>
						) : clipboard.copied ? (
							<Trans id="participant.receipt.share.copied">Link copied</Trans>
						) : (
							<Trans id="participant.receipt.share.copy_link">Copy link</Trans>
						)}
					</Button>
				)}
				<Group gap="xs" wrap="nowrap" align="center" className="w-full">
					<Text size="sm" c="dimmed">
						<Trans id="participant.receipt.share.blank_table">
							Need a blank table to record?
						</Trans>
					</Text>
					<Button
						variant="subtle"
						size="compact-sm"
						leftSection={<QrCodeIcon size={16} weight="light" />}
						onClick={onSessionQr}
						{...testId("portal-receipt-share-session-qr-button")}
					>
						<Trans id="participant.receipt.share.session_qr">Session QR</Trans>
					</Button>
				</Group>
			</Stack>
		</Drawer>
	);
};
