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
import { useEffect, useMemo, useState } from "react";
import {
	type SessionStatus,
	type TrainingOffering,
	type TrainingSession,
	useCreateTrainingSession,
	useUpdateTrainingSession,
} from "./api";

export interface ScheduleSessionModalProps {
	opened: boolean;
	onClose: () => void;
	offerings: readonly TrainingOffering[];
	editingSession?: TrainingSession | null;
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ScheduleSessionModal({
	opened,
	onClose,
	offerings,
	editingSession = null,
}: ScheduleSessionModalProps) {
	const createMutation = useCreateTrainingSession();
	const updateMutation = useUpdateTrainingSession();
	const isEdit = editingSession !== null;

	const [title, setTitle] = useState("");
	const [offeringId, setOfferingId] = useState("");
	const [startsAtLocal, setStartsAtLocal] = useState("");
	const [durationMinutes, setDurationMinutes] = useState<number>(120);
	const [trainerName, setTrainerName] = useState("");
	const [locationOrUrl, setLocationOrUrl] = useState("");
	const [capacity, setCapacity] = useState<number>(12);
	const [status, setStatus] = useState<SessionStatus>("scheduled");
	const [notes, setNotes] = useState("");

	const selectableOfferings = useMemo(
		() =>
			offerings.filter(
				(o) =>
					o.active ||
					(editingSession?.offering_id != null &&
						o.id === editingSession.offering_id),
			),
		[offerings, editingSession?.offering_id],
	);

	useEffect(() => {
		if (!opened) return;
		if (editingSession) {
			setTitle(editingSession.title);
			setOfferingId(editingSession.offering_id ?? "");
			setStartsAtLocal(toDatetimeLocalValue(editingSession.starts_at));
			setDurationMinutes(editingSession.duration_minutes || 120);
			setTrainerName(editingSession.trainer_name ?? "");
			setLocationOrUrl(
				editingSession.meeting_url ?? editingSession.location ?? "",
			);
			setCapacity(editingSession.capacity ?? 12);
			setStatus(editingSession.status);
			setNotes(editingSession.notes ?? "");
		} else {
			setTitle("");
			setOfferingId("");
			setStartsAtLocal("");
			setDurationMinutes(120);
			setTrainerName("");
			setLocationOrUrl("");
			setCapacity(12);
			setStatus("scheduled");
			setNotes("");
		}
	}, [opened, editingSession]);

	const resetAndClose = () => {
		setTitle("");
		setOfferingId("");
		setStartsAtLocal("");
		setDurationMinutes(120);
		setTrainerName("");
		setLocationOrUrl("");
		setCapacity(12);
		setStatus("scheduled");
		setNotes("");
		onClose();
	};

	const handleOfferingChange = (nextId: string) => {
		setOfferingId(nextId);
		const matched = selectableOfferings.find((o) => o.id === nextId);
		if (matched) {
			if (!title.trim()) setTitle(matched.title);
			setDurationMinutes(Math.max(30, Math.round(matched.duration_hours * 60)));
			setCapacity(Math.max(1, matched.included_participants));
		}
	};

	const handleSubmit = () => {
		if (!title.trim() || !startsAtLocal) return;
		const startDate = new Date(startsAtLocal);
		if (Number.isNaN(startDate.getTime())) return;
		const endDate = new Date(startDate.getTime() + durationMinutes * 60_000);

		if (editingSession) {
			updateMutation.mutate(
				{
					capacity: capacity > 0 ? capacity : null,
					duration_minutes: durationMinutes,
					ends_at: endDate.toISOString(),
					location_or_url: locationOrUrl.trim() || null,
					notes: notes.trim() || null,
					sessionId: editingSession.id,
					starts_at: startDate.toISOString(),
					status,
					title: title.trim(),
					trainer_name: trainerName.trim() || null,
				},
				{
					onSuccess: () => resetAndClose(),
				},
			);
			return;
		}

		createMutation.mutate(
			{
				capacity: capacity > 0 ? capacity : null,
				duration_minutes: durationMinutes,
				ends_at: endDate.toISOString(),
				location_or_url: locationOrUrl.trim() || null,
				notes: notes.trim() || null,
				offering_id: offeringId || null,
				starts_at: startDate.toISOString(),
				timezone: "Europe/Amsterdam",
				title: title.trim(),
				trainer_name: trainerName.trim() || null,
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
			title={isEdit ? t`Edit session` : t`Schedule session`}
			size="md"
		>
			<Stack gap="md">
				<Text size="sm" c="dimmed">
					{isEdit ? (
						<Trans>
							Update session details, schedule, capacity, or lifecycle status.
						</Trans>
					) : (
						<Trans>
							Create a cohort session with trainer, capacity, and location or
							video link.
						</Trans>
					)}
				</Text>

				{!isEdit && selectableOfferings.length > 0 && (
					<NativeSelect
						label={t`Offering`}
						value={offeringId}
						onChange={(e) => handleOfferingChange(e.currentTarget.value)}
						data={[
							{ label: t`Custom cohort session`, value: "" },
							...selectableOfferings.map((o) => ({
								label: o.title,
								value: o.id,
							})),
						]}
					/>
				)}

				<TextInput
					label={t`Session title`}
					placeholder={t`Facilitator certification cohort`}
					value={title}
					onChange={(e) => setTitle(e.currentTarget.value)}
					required
				/>

				{isEdit && (
					<NativeSelect
						label={t`Status`}
						value={status}
						onChange={(e) => setStatus(e.currentTarget.value as SessionStatus)}
						data={[
							{ label: t`Scheduled`, value: "scheduled" },
							{ label: t`In progress`, value: "in_progress" },
							{ label: t`Completed`, value: "completed" },
							{ label: t`Cancelled`, value: "cancelled" },
						]}
					/>
				)}

				<Group grow gap="md">
					<TextInput
						label={t`Start date and time`}
						type="datetime-local"
						value={startsAtLocal}
						onChange={(e) => setStartsAtLocal(e.currentTarget.value)}
						required
					/>

					<NumberInput
						label={t`Duration (minutes)`}
						min={15}
						max={1440}
						step={15}
						value={durationMinutes}
						onChange={(val) =>
							setDurationMinutes(typeof val === "number" ? val : 120)
						}
					/>
				</Group>

				<Group grow gap="md">
					<TextInput
						label={t`Trainer`}
						placeholder={t`Lead trainer name`}
						value={trainerName}
						onChange={(e) => setTrainerName(e.currentTarget.value)}
					/>

					<NumberInput
						label={t`Capacity`}
						min={1}
						max={500}
						value={capacity}
						onChange={(val) => setCapacity(typeof val === "number" ? val : 12)}
					/>
				</Group>

				<TextInput
					label={t`Location or video link`}
					placeholder={t`Office, venue address, or https://meet.google.com/...`}
					value={locationOrUrl}
					onChange={(e) => setLocationOrUrl(e.currentTarget.value)}
				/>

				<Textarea
					label={t`Session notes`}
					placeholder={t`Preparation notes or materials`}
					minRows={2}
					value={notes}
					onChange={(e) => setNotes(e.currentTarget.value)}
				/>

				<Group justify="flex-start" gap="sm">
					<Button
						variant="filled"
						onClick={handleSubmit}
						loading={createMutation.isPending || updateMutation.isPending}
						disabled={!title.trim() || !startsAtLocal}
					>
						{isEdit ? (
							<Trans>Save changes</Trans>
						) : (
							<Trans>Schedule session</Trans>
						)}
					</Button>
					<Button variant="subtle" color="gray" onClick={resetAndClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
