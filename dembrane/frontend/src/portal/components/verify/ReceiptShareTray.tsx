import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Drawer, Group, Stack, Text, TextInput } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import {
	CheckIcon,
	CopyIcon,
	DownloadSimpleIcon,
	EnvelopeSimpleIcon,
	QrCodeIcon,
	ShareNetworkIcon,
} from "@phosphor-icons/react";
import posthog from "posthog-js";
import { useState } from "react";
import { QRCode } from "@/components/common/QRCode";
import { useProjectSharingLink } from "@/components/project/useProjectSharingLink";
import { IS_PORTAL_PREVIEW } from "@/config";
import { testId } from "@/lib/testUtils";
import {
	ReadOnlyBadge,
	StartProjectLink,
	saveReceipt,
} from "@/portal/routes/ParticipantSharedReceipt";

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
	markdown,
	title,
	onSessionQr,
}: {
	opened: boolean;
	onClose: () => void;
	project?: Project;
	shareToken: string;
	markdown?: string;
	/** The approved title, when there is one. */
	title: string | null;
	/** Closes the tray and opens the session QR, for a new recording. */
	onSessionQr?: () => void;
}) => {
	const startLink = useProjectSharingLink(project, "portal");
	const link = startLink ? receiptShareLink(startLink, shareToken) : null;
	const clipboard = useClipboard({ timeout: 2000 });
	const native =
		typeof navigator !== "undefined" && typeof navigator.share === "function";
	const [nativeFailed, setNativeFailed] = useState(false);

	// The link and the token never go to analytics.
	const track = (method: "native" | "copy") =>
		posthog.capture("portal_receipt_share_selected", {
			method,
			project_id: project?.id,
		});

	const share = async () => {
		if (!link) return;
		if (!native || nativeFailed) {
			track("copy");
			clipboard.copy(link);
			return;
		}
		track("native");
		try {
			await navigator.share({ title: title ?? undefined, url: link });
		} catch (error) {
			if (error instanceof DOMException && error.name === "AbortError") return;
			setNativeFailed(true);
		}
	};

	return (
		<Drawer
			opened={opened}
			onClose={onClose}
			position="bottom"
			size="auto"
			title={t`Share or save`}
			className="ph-no-capture"
			styles={{ content: { maxHeight: "95dvh", overflowY: "auto" } }}
			{...testId("portal-receipt-share-tray")}
		>
			<Stack gap="sm" align="center" className="mx-auto max-w-md pb-4">
				{title && (
					<Text size="lg" ta="center" className="max-w-full break-words">
						{title}
					</Text>
				)}
				<ReadOnlyBadge />
				{link && (
					<>
						<Text size="sm" ta="center" c="dimmed">
							<Trans>
								Anyone with the link can read the approved title, summaries and
								popcorns. The link leaves out the transcript and the “Who took
								part” card.
							</Trans>
						</Text>
						<QRCode
							value={link}
							className="w-[min(50vw,24dvh)]"
							{...testId("portal-receipt-share-qr")}
						/>
						<Button
							variant="filled"
							disabled={IS_PORTAL_PREVIEW}
							size="md"
							fullWidth
							onClick={() => void share()}
							leftSection={
								native && !nativeFailed ? (
									<ShareNetworkIcon size={18} />
								) : clipboard.copied ? (
									<CheckIcon size={18} />
								) : (
									<CopyIcon size={18} />
								)
							}
							{...testId("portal-receipt-share-link-button")}
						>
							{native && !nativeFailed ? (
								<Trans id="participant.receipt.share.share_link">
									Share link
								</Trans>
							) : clipboard.copied ? (
								<Trans id="participant.receipt.share.copied">Link copied</Trans>
							) : (
								<Trans id="participant.receipt.share.copy_link">
									Copy link
								</Trans>
							)}
						</Button>
						<Group gap="xs" justify="center">
							{native && !nativeFailed && (
								<Button
									variant="light"
									disabled={IS_PORTAL_PREVIEW}
									leftSection={<CopyIcon size={16} />}
									onClick={() => {
										track("copy");
										clipboard.copy(link);
									}}
								>
									{clipboard.copied ? (
										<Trans id="participant.receipt.share.copied">
											Link copied
										</Trans>
									) : (
										<Trans id="participant.receipt.share.copy_link">
											Copy link
										</Trans>
									)}
								</Button>
							)}
							<Button
								variant="light"
								disabled={IS_PORTAL_PREVIEW}
								leftSection={<EnvelopeSimpleIcon size={16} />}
								onClick={() => {
									window.location.href = `mailto:?body=${encodeURIComponent(link)}`;
								}}
							>
								<Trans>Email link</Trans>
							</Button>
							{markdown && (
								<Button
									variant="light"
									disabled={IS_PORTAL_PREVIEW}
									leftSection={<DownloadSimpleIcon size={16} />}
									onClick={() => void saveReceipt(markdown, title)}
									{...testId("portal-finish-save-button")}
								>
									<Trans>Download receipt</Trans>
								</Button>
							)}
						</Group>
						{clipboard.error && (
							<TextInput
								className="w-full"
								readOnly
								value={link}
								onFocus={(e) => e.currentTarget.select()}
								label={t`Copy this link`}
							/>
						)}
						<Stack gap={2} align="center">
							<Button
								variant="subtle"
								disabled={IS_PORTAL_PREVIEW}
								onClick={() =>
									window.open(link, "_blank", "noopener,noreferrer")
								}
								{...testId("portal-receipt-bookmark")}
							>
								<Trans>Open read-only copy</Trans>
							</Button>
							<Text size="sm" ta="center" c="dimmed">
								<Trans>You can bookmark this copy in your browser.</Trans>
							</Text>
						</Stack>
					</>
				)}
				{onSessionQr && (
					<Group gap="xs" justify="center" className="w-full border-t pt-3">
						<Text size="sm" c="dimmed">
							<Trans id="participant.receipt.share.blank_table">
								Need a blank table to record?
							</Trans>
						</Text>
						<Button
							variant="subtle"
							size="sm"
							leftSection={<QrCodeIcon size={16} />}
							onClick={onSessionQr}
							{...testId("portal-receipt-share-session-qr-button")}
						>
							<Trans id="participant.receipt.share.session_qr">
								Session QR
							</Trans>
						</Button>
					</Group>
				)}
				{project?.is_project_invite_enabled && (
					<StartProjectLink projectId={project.id} token={shareToken} own />
				)}
			</Stack>
		</Drawer>
	);
};
