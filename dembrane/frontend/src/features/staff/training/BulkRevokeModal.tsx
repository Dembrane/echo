import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Box,
	Button,
	Group,
	Modal,
	Stack,
	Text,
	Textarea,
} from "@mantine/core";
import { useState } from "react";
import type { PractitionerCertificate } from "./api";

export interface BulkRevokeModalProps {
	opened: boolean;
	count?: number;
	targets?: readonly PractitionerCertificate[];
	loading?: boolean;
	onClose: () => void;
	onConfirm: (reason: string) => void;
}

export function BulkRevokeModal({
	opened,
	count,
	targets = [],
	loading = false,
	onClose,
	onConfirm,
}: BulkRevokeModalProps) {
	const [reason, setReason] = useState("");
	const resolvedCount = targets.length > 0 ? targets.length : (count ?? 0);

	const handleClose = () => {
		setReason("");
		onClose();
	};

	const handleConfirm = () => {
		const trimmed = reason.trim();
		if (!trimmed) return;
		onConfirm(trimmed);
		setReason("");
	};

	return (
		<Modal
			opened={opened}
			onClose={handleClose}
			title={t`Revoke practitioner certificates`}
			size="md"
		>
			<Stack gap="md">
				<Text size="sm">
					<Trans>
						You are revoking {resolvedCount} practitioner certificate(s).
						Revoked practitioners lose high-risk facilitation access across
						their organisations.
					</Trans>
				</Text>

				{targets.length > 0 && (
					<Box
						p="xs"
						data-testid="bulk-revoke-target-list"
						style={{
							backgroundColor: "var(--app-quiet)",
							border: "1px solid var(--mantine-color-default-border)",
							maxHeight: 180,
							overflowY: "auto",
						}}
					>
						<Stack gap="sm">
							{targets.map((target) => (
								<Group
									key={target.id}
									justify="space-between"
									align="center"
									gap="xs"
									wrap="nowrap"
								>
									<Stack gap={0} style={{ minWidth: 0 }}>
										<Text size="xs" lineClamp={1}>
											<b>{target.user_name}</b>
										</Text>
										{target.user_email && (
											<Text size="xs" c="dimmed" lineClamp={1}>
												{target.user_email}
											</Text>
										)}
									</Stack>
									{target.certificate_code && (
										<Text
											size="xs"
											c="dimmed"
											style={{
												flexShrink: 0,
												fontFamily: "var(--mantine-font-family-monospace)",
											}}
										>
											{target.certificate_code}
										</Text>
									)}
								</Group>
							))}
						</Stack>
					</Box>
				)}

				<Textarea
					label={t`Revocation reason`}
					placeholder={t`State why these certificates are being revoked`}
					minRows={2}
					value={reason}
					onChange={(e) => setReason(e.currentTarget.value)}
					required
				/>

				<Group justify="flex-start" gap="sm">
					<Button
						variant="filled"
						color="red"
						onClick={handleConfirm}
						loading={loading}
						disabled={!reason.trim()}
					>
						<Trans>Revoke certificates</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={handleClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
