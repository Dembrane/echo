import { Trans } from "@lingui/react/macro";
import { Box, Group, Stack, Text } from "@mantine/core";
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	type Icon,
	MicrophoneIcon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { testId } from "@/lib/testUtils";

const RULE = { borderColor: "var(--app-rule-color)" };

const Row = ({
	icon: RowIcon,
	children,
}: {
	icon: Icon;
	children: ReactNode;
}) => (
	<Group
		gap="sm"
		wrap="nowrap"
		align="center"
		py="sm"
		className="border-b"
		style={RULE}
	>
		<RowIcon size={20} weight="light" aria-hidden className="flex-none" />
		<Text size="md">{children}</Text>
	</Group>
);

/**
 * The how-to card, shown once per device on entering Verify while card 1 is written.
 * Its button ("Start checking") is in the Dock (ReceiptDock.tsx).
 */
export const ReceiptOnboarding = () => (
	<Stack
		gap="lg"
		className="flex-1"
		justify="center"
		{...testId("portal-receipt-instructions")}
	>
		<Stack gap="xs">
			<Text size="sm" c="dimmed">
				<Trans id="participant.receipt.onboarding.kicker">
					How checking works
				</Trans>
			</Text>
			<Text size="xl">
				<Trans id="participant.receipt.onboarding.title_two_way">
					Swipe a card right or left
				</Trans>
			</Text>
			<Text size="md" c="dimmed">
				<Trans id="participant.receipt.onboarding.buttons">
					Or use the matching buttons at the bottom.
				</Trans>
			</Text>
		</Stack>
		<Box className="border-t" style={RULE}>
			<Row icon={ArrowRightIcon}>
				<Trans id="participant.receipt.onboarding.right_two_way">
					Swipe right if it looks right (or tap Looks right or Keep).
				</Trans>
			</Row>
			<Row icon={ArrowLeftIcon}>
				<Trans id="participant.receipt.onboarding.left_two_way">
					Swipe left to skip or leave it out.
				</Trans>
			</Row>
			<Row icon={MicrophoneIcon}>
				<Trans id="participant.receipt.onboarding.rewrite">
					Want something changed? Say it out loud and tap Rewrite this.
				</Trans>
			</Row>
		</Box>
		<Text size="sm" c="dimmed">
			<Trans>
				Your host can see earlier versions, your feedback and cards you skip or
				leave out.
			</Trans>
		</Text>
	</Stack>
);
