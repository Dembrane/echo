import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Drawer, Stack, Text, TextInput, Title } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import {
	ArrowSquareOutIcon,
	CheckIcon,
	CopyIcon,
	DownloadSimpleIcon,
	EnvelopeSimpleIcon,
	ShareNetworkIcon,
} from "@phosphor-icons/react";
import posthog from "posthog-js";
import { useId, useState } from "react";
import { QRCode } from "@/components/common/QRCode";
import { useProjectSharingLink } from "@/components/project/useProjectSharingLink";
import { shareAction } from "@/components/sharing/Share";
import { IS_PORTAL_PREVIEW } from "@/config";
import { testId } from "@/lib/testUtils";
import {
	ReadOnlyBadge,
	saveReceipt,
} from "@/portal/routes/ParticipantSharedReceipt";
import receipt from "./ReceiptSection.module.css";
import classes from "./ReceiptShareTray.module.css";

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
}: {
	opened: boolean;
	onClose: () => void;
	project?: Project;
	shareToken: string;
	markdown?: string;
	/** The approved title, when there is one. */
	title: string | null;
}) => {
	const startLink = useProjectSharingLink(project, "portal");
	const link = startLink ? receiptShareLink(startLink, shareToken) : null;
	const hintId = useId();
	const clipboard = useClipboard({ timeout: 2000 });
	const [nativeFailed, setNativeFailed] = useState(false);
	const native =
		!nativeFailed &&
		typeof navigator !== "undefined" &&
		typeof navigator.share === "function";

	// The link and the token never go to analytics.
	const track = (method: "native" | "copy") =>
		posthog.capture("portal_receipt_share_selected", {
			method,
			project_id: project?.id,
		});

	const share = async () => {
		if (!link) return;
		track("native");
		try {
			await navigator.share({ title: title ?? undefined, url: link });
		} catch (error) {
			if (error instanceof DOMException && error.name === "AbortError") return;
			setNativeFailed(true);
			clipboard.copy(link);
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
			closeButtonProps={{ "aria-label": t`Close`, size: "xl" }}
			classNames={{ body: classes.body, header: classes.header }}
			styles={{
				content: {
					height: "fit-content",
					marginInline: "auto",
					maxHeight: "95dvh",
					maxWidth: "32rem",
				},
			}}
			{...testId("portal-receipt-share-tray")}
		>
			{title && (
				<Title order={4} mb="md" className="[overflow-wrap:anywhere]">
					{title}
				</Title>
			)}
			{link && (
				<>
					<div className={classes.summary}>
						<QRCode
							value={link}
							inverted={false}
							className={classes.qr}
							{...testId("portal-receipt-share-qr")}
						/>
						<Stack gap="sm" className={classes.details}>
							<ReadOnlyBadge />
							<Text size="sm">
								<Trans>
									Anyone with the link can read the approved title, summaries
									and popcorns. The link leaves out the transcript and the “Who
									took part” card.
								</Trans>
							</Text>
						</Stack>
					</div>
					<div className={receipt.tear} aria-hidden />
					<Stack gap="xs" mt="md">
						{native && (
							<Button
								{...shareAction}
								data-wrap
								leftSection={<ShareNetworkIcon size={20} aria-hidden />}
								disabled={IS_PORTAL_PREVIEW}
								onClick={() => void share()}
								{...testId("portal-receipt-share-link-button")}
							>
								<Trans id="participant.receipt.share.share_link">
									Share link
								</Trans>
							</Button>
						)}
						<Button
							{...shareAction}
							data-wrap
							leftSection={
								clipboard.copied ? (
									<CheckIcon size={20} aria-hidden />
								) : (
									<CopyIcon size={20} aria-hidden />
								)
							}
							disabled={IS_PORTAL_PREVIEW}
							onClick={() => {
								track("copy");
								clipboard.copy(link);
							}}
							aria-live="polite"
							{...testId(
								native
									? "portal-receipt-copy-button"
									: "portal-receipt-share-link-button",
							)}
						>
							{clipboard.copied ? (
								<Trans id="participant.receipt.share.copied">Link copied</Trans>
							) : (
								<Trans id="participant.receipt.share.copy_link">
									Copy link
								</Trans>
							)}
						</Button>
						{clipboard.error && (
							<TextInput
								readOnly
								value={link}
								onFocus={(e) => e.currentTarget.select()}
								label={t`Copy this link`}
							/>
						)}
						<Button
							{...shareAction}
							data-wrap
							leftSection={<EnvelopeSimpleIcon size={20} aria-hidden />}
							disabled={IS_PORTAL_PREVIEW}
							onClick={() => {
								window.location.href = `mailto:?body=${encodeURIComponent(link)}`;
							}}
						>
							<Trans>Email link</Trans>
						</Button>
						{markdown && (
							<Button
								{...shareAction}
								data-wrap
								leftSection={<DownloadSimpleIcon size={20} aria-hidden />}
								rightSection={
									<Text component="span" c="dimmed" size="sm">
										.md
									</Text>
								}
								disabled={IS_PORTAL_PREVIEW}
								onClick={() => void saveReceipt(markdown, title)}
								{...testId("portal-finish-save-button")}
							>
								<Trans>Download receipt</Trans>
							</Button>
						)}
						<Button
							{...shareAction}
							data-wrap
							aria-describedby={hintId}
							leftSection={<ArrowSquareOutIcon size={20} aria-hidden />}
							disabled={IS_PORTAL_PREVIEW}
							onClick={() => window.open(link, "_blank", "noopener,noreferrer")}
							{...testId("portal-receipt-bookmark")}
						>
							<Trans>Open read-only copy</Trans>
						</Button>
						<Text id={hintId} size="sm" c="dimmed" mt="xs">
							<Trans>You can bookmark this copy in your browser.</Trans>
						</Text>
					</Stack>
				</>
			)}
		</Drawer>
	);
};
