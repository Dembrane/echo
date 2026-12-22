import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Badge, Button, Group, List, Modal, Stack, Text } from "@mantine/core";
import { AgenticMark } from "@/components/chat/AgenticMark";
import { testId } from "@/lib/testUtils";

export const AgenticIntroModal = ({
	onClose,
	onConfirm,
	opened,
}: {
	onClose: () => void;
	onConfirm: () => void;
	opened: boolean;
}) => (
	<Modal
		opened={opened}
		onClose={onClose}
		title={
			<Group gap="xs" align="center">
				<Text size="lg">
					<Trans>Agentic chat</Trans>
				</Text>
				<Badge size="sm" color="mauve" c="graphite">
					<Trans>Beta</Trans>
				</Badge>
			</Group>
		}
		size="md"
		padding="lg"
		{...testId("agentic-intro-modal")}
	>
		<Stack gap="md">
			<List
				spacing="md"
				size="sm"
				icon={<AgenticMark size={16} />}
				styles={{ itemWrapper: { alignItems: "baseline" } }}
			>
				<List.Item>
					<Stack gap="xs">
						<Text size="sm">
							<Trans>Multi-step analysis.</Trans>
						</Text>
						<Text size="xs">
							<Trans>
								Plans, gathers, and checks its work across many conversations.
							</Trans>
						</Text>
					</Stack>
				</List.Item>
				<List.Item>
					<Stack gap="xs">
						<Text size="sm">
							<Trans>Help setting up your project.</Trans>
						</Text>
						<Text size="xs">
							<Trans>Walks you through setup and suggests next steps.</Trans>
						</Text>
					</Stack>
				</List.Item>
				<List.Item>
					<Stack gap="xs">
						<Text size="sm">
							<Trans>Ask about the app.</Trans>
						</Text>
						<Text size="xs">
							<Trans>
								Questions about how dembrane works, not only about your data.
							</Trans>
						</Text>
					</Stack>
				</List.Item>
			</List>
			<Group justify="flex-start" gap="sm">
				<Button
					variant="filled"
					onClick={onConfirm}
					aria-label={t`Start a new chat`}
					{...testId("agentic-intro-modal-confirm")}
				>
					<Trans>Start a new chat</Trans>
				</Button>
				<Button
					data-testid="agentic-intro-modal-not-now-button"
					variant="subtle"
					color="gray"
					onClick={onClose}
				>
					<Trans>Not now</Trans>
				</Button>
			</Group>
		</Stack>
	</Modal>
);
