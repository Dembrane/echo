import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Divider,
	Group,
	Modal,
	Stack,
	Text,
} from "@mantine/core";
import { UsersThree } from "@phosphor-icons/react";
import { useMemo } from "react";
import {
	COMMUNITY_SLACK_URL,
	getProductFeedbackUrl,
	getSecurityReportFormUrl,
} from "@/config";
import { useV2Me } from "@/hooks/useV2Me";
import { BookingLinks } from "@/lib/links";
import { QRCode } from "./QRCode";

interface FeedbackPortalModalProps {
	opened: boolean;
	onClose: () => void;
	locale?: string;
	onReportIssue?: () => void;
}

export const FeedbackPortalModal = ({
	opened,
	onClose,
	locale,
	onReportIssue,
}: FeedbackPortalModalProps) => {
	const { data: me } = useV2Me();
	const baseFeedbackUrl = getProductFeedbackUrl(locale);
	const securityFormUrl = getSecurityReportFormUrl(locale);

	const handleReportIssue = () => {
		onClose();
		onReportIssue?.();
	};

	const feedbackUrl = useMemo(() => {
		if (!me?.email) return baseFeedbackUrl;
		try {
			const url = new URL(baseFeedbackUrl);
			url.searchParams.set("participant_email", me.email);
			if (me.display_name) {
				url.searchParams.set("participant_name", me.display_name);
			}
			return url.toString();
		} catch (_e) {
			return baseFeedbackUrl;
		}
	}, [baseFeedbackUrl, me]);

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Feedback portal`}
			centered
		>
			<Stack gap="lg">
				<Stack gap="md">
					<Text size="sm">
						<Trans>
							We'd love to hear from you. Whether you have an idea for something
							new, spotted a translation that feels off, or just want to share
							how things have been going. Hit a bug? Use{" "}
							<Anchor
								data-testid="feedback-portal-modal-report-an-issue-link"
								component="button"
								type="button"
								onClick={handleReportIssue}
							>
								Report an issue
							</Anchor>{" "}
							to send it with screenshots.
						</Trans>
					</Text>
					<Text size="sm">
						<Trans>
							Just talk or type naturally. Your input goes directly to our
							product team and genuinely helps us make dembrane better. We read
							everything.
						</Trans>
					</Text>
					<Text size="sm">
						<Trans>
							If what you've spotted involves data visible to the wrong people,
							someone having access they shouldn't, or a possible security
							vulnerability, please use our{" "}
							<Anchor
								data-testid="feedback-portal-modal-security-reporting-form-link"
								href={securityFormUrl}
								target="_blank"
								rel="noopener noreferrer"
							>
								security reporting form
							</Anchor>{" "}
							instead. It reaches a different team on a faster track. For
							anything urgent, email{" "}
							<Anchor
								data-testid="feedback-portal-modal-privacy-dembrane-com-link"
								href="mailto:privacy@dembrane.com"
							>
								privacy@dembrane.com
							</Anchor>
						</Trans>
					</Text>
				</Stack>

				<Group align="center" gap="lg" wrap="nowrap">
					<QRCode
						value={feedbackUrl}
						href={feedbackUrl}
						className="h-auto w-full min-w-[80px] max-w-[128px]"
					/>
					<Stack gap="xs">
						<Anchor
							data-testid="feedback-portal-modal-scan-or-click-the-qr-link"
							href={feedbackUrl}
							target="_blank"
							rel="noopener noreferrer"
							c="inherit"
							underline="hover"
						>
							<Trans>
								Scan or click the QR code to open the feedback portal
							</Trans>
						</Anchor>
						<Group gap="xs">
							<Text size="xs" c="dimmed">
								<Trans>Or prefer to chat directly?</Trans>
							</Text>
							<Anchor
								data-testid="feedback-portal-modal-book-a-call-with-us-link"
								href={BookingLinks.BOOK_A_CALL}
								target="_blank"
								size="xs"
							>
								<Trans>Book a call with us</Trans>
							</Anchor>
						</Group>
					</Stack>
				</Group>

				<Divider />

				<Anchor
					data-testid="feedback-portal-modal-join-our-slack-community-link"
					href={COMMUNITY_SLACK_URL}
					target="_blank"
					rel="noopener noreferrer"
					size="sm"
				>
					<Group gap="xs" wrap="nowrap">
						<UsersThree size={16} />
						<Trans>Join our Slack community</Trans>
					</Group>
				</Anchor>
				<Group justify="flex-start" gap="sm">
					<Button
						data-testid="feedback-portal-modal-close-button"
						variant="subtle"
						color="gray"
						onClick={onClose}
					>
						<Trans>Close</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
};
