import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Modal,
	NativeSelect,
	NumberInput,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useEffect, useState } from "react";
import { type CreateTrainingInput, useCreateTraining } from "./api";

export interface OrgOption {
	id: string;
	name: string;
}

export interface CreateTrainingModalProps {
	opened: boolean;
	onClose: () => void;
	orgOptions?: readonly OrgOption[];
}

export function CreateTrainingModal({
	opened,
	onClose,
	orgOptions = [],
}: CreateTrainingModalProps) {
	const createMutation = useCreateTraining();

	const [orgId, setOrgId] = useState("");
	const [type, setType] = useState<CreateTrainingInput["type"]>("online");
	const [extraParticipants, setExtraParticipants] = useState<number>(0);
	const [scheduledDate, setScheduledDate] = useState("");
	const [basePriceEur, setBasePriceEur] = useState<string>("");
	const [notes, setNotes] = useState("");

	useEffect(() => {
		if (!opened) return;
		setOrgId((prev) => prev || orgOptions[0]?.id || "");
	}, [opened, orgOptions]);

	const resetAndClose = () => {
		setOrgId(orgOptions[0]?.id ?? "");
		setType("online");
		setExtraParticipants(0);
		setScheduledDate("");
		setBasePriceEur("");
		setNotes("");
		onClose();
	};

	const handleSubmit = () => {
		const trimmedOrgId = orgId.trim();
		if (!trimmedOrgId) return;

		const parsedBasePrice =
			basePriceEur.trim().length > 0 ? Number(basePriceEur) : undefined;

		createMutation.mutate(
			{
				base_price_eur:
					parsedBasePrice !== undefined && Number.isFinite(parsedBasePrice)
						? parsedBasePrice
						: undefined,
				extra_participants: extraParticipants,
				notes: notes.trim() || undefined,
				org_id: trimmedOrgId,
				scheduled_at: scheduledDate
					? new Date(scheduledDate).toISOString()
					: undefined,
				type,
			},
			{
				onSuccess: () => resetAndClose(),
			},
		);
	};

	return (
		<Modal
			opened={opened}
			onClose={resetAndClose}
			title={t`Create training`}
			size="md"
		>
			<Stack gap="md">
				<Text size="sm" c="dimmed">
					<Trans>
						Provision a training engagement directly for an organisation.
					</Trans>
				</Text>

				{orgOptions.length > 0 && (
					<NativeSelect
						label={t`Known organisations`}
						aria-label={t`Known organisations`}
						value={orgOptions.some((o) => o.id === orgId) ? orgId : ""}
						onChange={(e) => {
							if (e.currentTarget.value) setOrgId(e.currentTarget.value);
						}}
						data={[
							{ label: t`Select an organisation...`, value: "" },
							...orgOptions.map((o) => ({ label: o.name, value: o.id })),
						]}
					/>
				)}

				<TextInput
					label={t`Organisation ID`}
					placeholder="00000000-0000-0000-0000-000000000000"
					value={orgId}
					onChange={(e) => setOrgId(e.currentTarget.value)}
					required
				/>

				<Group grow gap="md">
					<NativeSelect
						label={t`Delivery type`}
						value={type}
						onChange={(e) =>
							setType(e.currentTarget.value as CreateTrainingInput["type"])
						}
						data={[
							{ label: t`Online`, value: "online" },
							{ label: t`In person`, value: "in_person" },
							{ label: t`Flex`, value: "flex" },
						]}
					/>

					<NumberInput
						label={t`Extra participants`}
						min={0}
						max={500}
						value={extraParticipants}
						onChange={(val) =>
							setExtraParticipants(typeof val === "number" ? val : 0)
						}
					/>
				</Group>

				<Group grow gap="md">
					<TextInput
						label={t`Scheduled date`}
						type="datetime-local"
						value={scheduledDate}
						onChange={(e) => setScheduledDate(e.currentTarget.value)}
					/>

					<TextInput
						label={t`Base price (EUR)`}
						placeholder={t`Default catalog price`}
						type="number"
						min={0}
						value={basePriceEur}
						onChange={(e) => setBasePriceEur(e.currentTarget.value)}
					/>
				</Group>

				<Textarea
					label={t`Notes`}
					placeholder={t`Context, location preferences, or cohort details`}
					minRows={2}
					value={notes}
					onChange={(e) => setNotes(e.currentTarget.value)}
				/>

				<Group justify="flex-start" gap="sm">
					<Button
						variant="filled"
						onClick={handleSubmit}
						loading={createMutation.isPending}
						disabled={!orgId.trim()}
					>
						<Trans>Create training</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={resetAndClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
