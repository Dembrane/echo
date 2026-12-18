import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Drawer, TextInput } from "@mantine/core";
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
import { useState } from "react";
import { QRCode } from "@/components/common/QRCode";
import { useProjectSharingLink } from "@/components/project/useProjectSharingLink";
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
			closeButtonProps={{ "aria-label": t`Close` }}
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
			{title && <div className={classes.title}>{title}</div>}
			{link && (
				<>
					<div className={classes.summary}>
						<QRCode
							value={link}
							inverted={false}
							className={classes.qr}
							{...testId("portal-receipt-share-qr")}
						/>
						<div className={classes.details}>
							<ReadOnlyBadge />
							<p>
								<Trans>
									Anyone with the link can read the approved title, summaries
									and popcorns. The link leaves out the transcript and the “Who
									took part” card.
								</Trans>
							</p>
						</div>
					</div>
					<div className={receipt.tear} aria-hidden />
					<div className={classes.actions}>
						{native && (
							<button
								type="button"
								disabled={IS_PORTAL_PREVIEW}
								onClick={() => void share()}
								{...testId("portal-receipt-share-link-button")}
							>
								<ShareNetworkIcon size={20} aria-hidden />
								<Trans id="participant.receipt.share.share_link">
									Share link
								</Trans>
							</button>
						)}
						<button
							type="button"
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
								<>
									<CheckIcon size={20} aria-hidden />
									<Trans id="participant.receipt.share.copied">
										Link copied
									</Trans>
								</>
							) : (
								<>
									<CopyIcon size={20} aria-hidden />
									<Trans id="participant.receipt.share.copy_link">
										Copy link
									</Trans>
								</>
							)}
						</button>
						{clipboard.error && (
							<TextInput
								readOnly
								value={link}
								onFocus={(e) => e.currentTarget.select()}
								label={t`Copy this link`}
							/>
						)}
						<button
							type="button"
							disabled={IS_PORTAL_PREVIEW}
							onClick={() => {
								window.location.href = `mailto:?body=${encodeURIComponent(link)}`;
							}}
						>
							<EnvelopeSimpleIcon size={20} aria-hidden />
							<Trans>Email link</Trans>
						</button>
						{markdown && (
							<button
								type="button"
								disabled={IS_PORTAL_PREVIEW}
								onClick={() => void saveReceipt(markdown, title)}
								{...testId("portal-finish-save-button")}
							>
								<DownloadSimpleIcon size={20} aria-hidden />
								<Trans>Download receipt</Trans>
								<span className={classes.format}>.md</span>
							</button>
						)}
						<button
							type="button"
							disabled={IS_PORTAL_PREVIEW}
							onClick={() => window.open(link, "_blank", "noopener,noreferrer")}
							{...testId("portal-receipt-bookmark")}
						>
							<ArrowSquareOutIcon size={20} aria-hidden />
							<span>
								<Trans>Open read-only copy</Trans>
								<span className={classes.hint}>
									<Trans>You can bookmark this copy in your browser.</Trans>
								</span>
							</span>
						</button>
					</div>
				</>
			)}
		</Drawer>
	);
};
