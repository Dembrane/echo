import { Trans } from "@lingui/react/macro";
import { Group, SimpleGrid, Stack, Text } from "@mantine/core";
import {
	ArrowDownIcon,
	ArrowLeftIcon,
	ArrowRightIcon,
	ArrowUpIcon,
	type Icon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { testId } from "@/lib/testUtils";

const Tile = ({
	icon: TileIcon,
	heading,
	line,
}: {
	icon: Icon;
	heading: ReactNode;
	line: ReactNode;
}) => (
	<Stack
		gap="xs"
		py="sm"
		className="border-y"
		style={{ borderColor: "var(--app-rule-color)" }}
	>
		<Group gap="xs" wrap="nowrap" align="center">
			<TileIcon size={20} weight="light" aria-hidden />
			<Text size="md">{heading}</Text>
		</Group>
		<Text size="sm" c="dimmed">
			{line}
		</Text>
	</Stack>
);

/**
 * The gesture card, shown once per device on entering Verify while card 1 is written.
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
				<Trans id="participant.receipt.onboarding.title">
					Move a card any of four ways
				</Trans>
			</Text>
			<Text size="md" c="dimmed">
				<Trans id="participant.receipt.onboarding.buttons">
					Or use the matching buttons at the bottom.
				</Trans>
			</Text>
		</Stack>
		<SimpleGrid cols={2} spacing="md" verticalSpacing="md">
			<Tile
				icon={ArrowRightIcon}
				heading={
					<Trans id="participant.receipt.onboarding.right">Swipe right</Trans>
				}
				line={
					<Trans id="participant.receipt.onboarding.right_line">
						Keep it, or say it looks right
					</Trans>
				}
			/>
			<Tile
				icon={ArrowLeftIcon}
				heading={
					<Trans id="participant.receipt.onboarding.left">Swipe left</Trans>
				}
				line={
					<Trans id="participant.receipt.onboarding.left_line">
						Leave it out, or skip it
					</Trans>
				}
			/>
			<Tile
				icon={ArrowUpIcon}
				heading={<Trans id="participant.receipt.onboarding.up">Push up</Trans>}
				line={
					<Trans id="participant.receipt.onboarding.up_line">
						Say what should change, then push up. dembrane rewrites it
					</Trans>
				}
			/>
			<Tile
				icon={ArrowDownIcon}
				heading={
					<Trans id="participant.receipt.onboarding.down">Pull down</Trans>
				}
				line={
					<Trans id="participant.receipt.onboarding.down_line">
						Type the change yourself
					</Trans>
				}
			/>
		</SimpleGrid>
	</Stack>
);
