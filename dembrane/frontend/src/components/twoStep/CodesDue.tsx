import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Modal, Text } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { recoveryCodesSeen, twoStepKey } from "./api";
import { useTwoStepCatalog } from "./i18n";
import { NewCodes } from "./NewCodes";

const Ask = ({ hasPassword }: { hasPassword: boolean }) => {
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(true);

	// However it closes, the question has been asked: it does not come back.
	const close = () => {
		setOpen(false);
		void recoveryCodesSeen()
			.then((next) => queryClient.setQueryData(twoStepKey, next))
			.catch(() => {});
	};

	return (
		<Modal
			opened={open}
			onClose={close}
			title={t`Get your recovery codes`}
			centered
			// A stray click must not count as an answer.
			closeOnClickOutside={false}
			data-testid="recovery-codes-due"
		>
			<Text size="sm" mb="md">
				<Trans>
					If you lose your phone, a recovery code gets you in. You haven't been
					shown any yet.
				</Trans>
			</Text>
			<NewCodes
				hasPassword={hasPassword}
				onDone={close}
				later={
					<Button
						variant="subtle"
						onClick={close}
						data-testid="recovery-codes-later"
					>
						<Trans>Not now</Trans>
					</Button>
				}
			/>
		</Modal>
	);
};

/** Asked once of someone who turned two-step on without ever being shown codes. */
export const CodesDue = ({ hasPassword }: { hasPassword: boolean }) =>
	useTwoStepCatalog() ? <Ask hasPassword={hasPassword} /> : null;
