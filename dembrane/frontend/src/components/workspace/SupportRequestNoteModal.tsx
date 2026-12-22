import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Modal, Stack, Text, Textarea } from "@mantine/core";
import { useState } from "react";
import type { SupportVisitActions } from "./supportVisit";

/**
 * Staff ask a workspace's admins for access, with an optional note the admins read in their
 * inbox, their email and the consent dialog. It names the workspace, since the account page
 * opens it from a list.
 */
export function SupportRequestNoteModal({
	opened,
	onClose,
	visit,
	workspaceName,
}: {
	opened: boolean;
	onClose: () => void;
	visit: Pick<SupportVisitActions, "sendRequest">;
	workspaceName: string;
}) {
	const [note, setNote] = useState("");
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Request support access`}
			data-testid="support-access-request-modal"
		>
			<Stack gap="lg">
				<Stack gap="sm">
					<Text size="sm">
						<Trans>
							Tell the admins of {workspaceName} what you need access for. This
							note is optional.
						</Trans>
					</Text>
					<Textarea
						value={note}
						onChange={(e) => setNote(e.currentTarget.value)}
						placeholder={t`e.g. investigating the report issue you emailed about`}
						autosize
						minRows={3}
						data-testid="support-access-request-note"
					/>
				</Stack>
				<Group justify="flex-start" gap="sm">
					<Button
						data-testid="support-request-note-modal-send-request-button"
						variant="filled"
						loading={visit.sendRequest.isPending}
						onClick={() =>
							visit.sendRequest.mutate(note, {
								onSuccess: () => {
									onClose();
									setNote("");
								},
							})
						}
					>
						<Trans>Send request</Trans>
					</Button>
					<Button
						data-testid="support-request-note-modal-cancel-button"
						variant="subtle"
						color="gray"
						onClick={onClose}
					>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
