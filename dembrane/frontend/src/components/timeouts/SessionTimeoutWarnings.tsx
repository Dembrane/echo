import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Modal, Stack, Text } from "@mantine/core";

/** Shown shortly before the inactivity limit; closing it any way keeps the person in. */
export const IdleWarning = ({
	left,
	onStay,
}: {
	left: string;
	onStay: () => void;
}) => (
	<Modal
		opened
		onClose={onStay}
		withCloseButton={false}
		title={t`Still there?`}
		zIndex={1000}
		data-testid="session-idle-warning"
	>
		<Stack gap="md">
			<Text size="sm">
				<Trans>You will be signed out in {left} without activity.</Trans>
			</Text>
			<Group>
				<Button variant="filled" onClick={onStay}>
					<Trans>Stay signed in</Trans>
				</Button>
			</Group>
		</Stack>
	</Modal>
);

/** Shown shortly before the longest time signed in, which nothing can move. */
export const AbsoluteWarning = ({
	left,
	onClose,
}: {
	left: string;
	onClose: () => void;
}) => (
	<Modal
		opened
		onClose={onClose}
		withCloseButton={false}
		title={t`You will be signed out soon`}
		zIndex={1000}
		data-testid="session-absolute-warning"
	>
		<Stack gap="md">
			<Text size="sm">
				<Trans>Your session ends in {left}. Save your work.</Trans>
			</Text>
			<Group>
				<Button variant="filled" onClick={onClose}>
					<Trans>OK</Trans>
				</Button>
			</Group>
		</Stack>
	</Modal>
);
