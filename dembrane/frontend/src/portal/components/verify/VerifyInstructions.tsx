import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Stack, Text } from "@mantine/core";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";

const RECEIPT_STEPS = [
	{
		key: "cards",
		text: () => (
			<Trans id="participant.receipt.instructions.cards">
				You will see what we heard, one card at a time.
			</Trans>
		),
	},
	{
		key: "read",
		text: () => (
			<Trans id="participant.receipt.instructions.read">
				Read each card aloud together.
			</Trans>
		),
	},
	{
		key: "revise",
		text: () => (
			<Trans id="participant.receipt.instructions.revise">
				If something should change, say it out loud, then tap Revise. You can
				also edit it by typing.
			</Trans>
		),
	},
	{
		key: "approve",
		text: () => (
			<Trans id="participant.receipt.instructions.approve">
				If it is right, tap Looks right. Once you have checked enough, you can
				finish the recording.
			</Trans>
		),
	},
];

/**
 * The deck's first phase: four steps and "Start checking", which opens as soon as the
 * first card is ready while the other cards are still being written.
 */
export const ReceiptInstructions = ({
	canStart,
	onStart,
}: {
	canStart: boolean;
	onStart: () => void;
}) => (
	<Stack
		gap="lg"
		pt="xl"
		className="h-full"
		{...testId("portal-receipt-instructions")}
	>
		<Stack gap="lg" className="flex-grow">
			{RECEIPT_STEPS.map((step, index) => (
				<Group key={step.key} gap="md" align="flex-start" wrap="nowrap">
					<Box className="flex h-10 w-10 flex-shrink-0 items-center justify-center bg-[var(--app-rule-color)]">
						<Text size="md" c="inherit">
							{index + 1}
						</Text>
					</Box>
					<Text size="md" className="flex-1">
						{step.text()}
					</Text>
				</Group>
			))}
		</Stack>
		<Button
			size="lg"
			variant="filled"
			onClick={onStart}
			className="sticky bottom-[var(--portal-footer-height,0px)] w-full"
			loading={!canStart}
			disabled={!canStart}
			rightSection={<ArrowRightIcon size={20} weight="light" />}
			{...testId("portal-receipt-start-button")}
		>
			<Trans id="participant.receipt.instructions.start">Start checking</Trans>
		</Button>
	</Stack>
);
