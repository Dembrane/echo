import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group, Modal, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useUpdateProjectByIdMutation } from "@/components/project/hooks";
import { parseTalkCards } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import type { PortalFormValues } from "./portalForm";
import { PlaylistStep } from "./sections/PlaylistStep";

/** Preview is read-only. The switch itself never rewrites the host's source text or prompts. */
export function PortalUpgrade({
	id,
	values,
	readOnly,
	saving,
}: {
	id: string;
	values: PortalFormValues;
	readOnly: boolean;
	saving: boolean;
}) {
	const [opened, modal] = useDisclosure(false);
	const update = useUpdateProjectByIdMutation();
	const cards = opened
		? parseTalkCards(values.default_conversation_description)
		: [];
	const close = () => {
		if (!update.isPending) modal.close();
	};
	return (
		<Alert
			title={t`This project uses the original portal`}
			{...testId("portal-upgrade")}
		>
			<Stack gap="sm" align="start">
				<Text size="sm">
					<Trans>
						The preview shows the new portal. Your participant link stays the
						same when you switch.
					</Trans>
				</Text>
				<Button
					onClick={modal.open}
					disabled={saving}
					{...testId("portal-upgrade-review")}
				>
					<Trans>Review upgrade</Trans>
				</Button>
			</Stack>
			<Modal
				opened={opened}
				onClose={close}
				title={t`Review the new portal`}
				size="lg"
			>
				<Stack gap="md">
					<Text>
						<Trans>
							Groups will see recording instructions first, followed by these
							cards in order. Your original text stays saved.
						</Trans>
					</Text>
					{cards.length === 0 && (
						<Text c="dimmed">
							<Trans>No host questions are set.</Trans>
						</Text>
					)}
					{cards.map((card) => (
						<PlaylistStep
							key={card.id}
							kind="question"
							label={t`Host question`}
						>
							<Text
								px="var(--inset)"
								pb="var(--inset)"
								style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}
							>
								{card.body}
							</Text>
						</PlaylistStep>
					))}
					{values.is_get_reply_enabled && (
						<PlaylistStep kind="explore" label={t`Explore`}>
							<Stack gap="xs" px="var(--inset)" pb="var(--inset)">
								<Text>
									<Trans>
										One follow-up comes after your cards. You can move it or add
										more after upgrading.
									</Trans>
								</Text>
								{values.get_reply_prompt.trim() && (
									<>
										<Text size="sm" c="dimmed">
											{values.get_reply_mode === "custom" ? (
												<Trans>Your custom prompt stays active.</Trans>
											) : (
												<Trans>
													Your saved prompt stays available. It is not the
													active mode.
												</Trans>
											)}
										</Text>
										<Text
											style={{
												overflowWrap: "anywhere",
												whiteSpace: "pre-wrap",
											}}
										>
											{values.get_reply_prompt}
										</Text>
									</>
								)}
							</Stack>
						</PlaylistStep>
					)}
					<PlaylistStep kind="verify" label={t`Verify`}>
						<Text px="var(--inset)" pb="var(--inset)">
							{values.is_verify_enabled ? (
								<Trans>
									Verify will use your selected topics in one summary. Groups
									can check and edit their receipt.
								</Trans>
							) : (
								<Trans>
									Verify stays off. Groups can finish after the last card.
								</Trans>
							)}
						</Text>
					</PlaylistStep>
					<Text size="sm" c="dimmed">
						<Trans>
							New conversations will use the new portal. Groups already
							recording in this tab can finish as before.
						</Trans>
					</Text>
					{update.isError && (
						<Text role="alert" c="red">
							<Trans>Could not upgrade this project. Please try again.</Trans>
						</Text>
					)}
					<Group gap="sm">
						{!readOnly && (
							<Button
								variant="filled"
								data-wrap
								loading={update.isPending}
								disabled={saving}
								onClick={() =>
									update.mutate(
										{ id, payload: { is_card_portal_enabled: true } },
										{ onSuccess: modal.close },
									)
								}
								{...testId("portal-upgrade-confirm")}
							>
								<Trans>Upgrade this project</Trans>
							</Button>
						)}

						<Button
							variant="subtle"
							color="gray"
							data-wrap
							disabled={update.isPending}
							onClick={close}
						>
							<Trans>Keep current portal</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</Alert>
	);
}
