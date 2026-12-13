import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Modal,
	NativeSelect,
	NumberInput,
	Stack,
	Switch,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useEffect, useState } from "react";
import {
	type OfferingDeliveryType,
	type TrainingOffering,
	useCreateTrainingOffering,
	useUpdateTrainingOffering,
} from "./api";

export interface OfferingModalProps {
	opened: boolean;
	offering: TrainingOffering | null;
	onClose: () => void;
}

export function OfferingModal({
	opened,
	offering,
	onClose,
}: OfferingModalProps) {
	const createMutation = useCreateTrainingOffering();
	const updateMutation = useUpdateTrainingOffering();
	const isEdit = offering !== null;

	const [title, setTitle] = useState("");
	const [deliveryType, setDeliveryType] =
		useState<OfferingDeliveryType>("online");
	const [durationHours, setDurationHours] = useState<number>(3);
	const [includedParticipants, setIncludedParticipants] = useState<number>(6);
	const [basePriceEur, setBasePriceEur] = useState<number>(1500);
	const [extraPriceEur, setExtraPriceEur] = useState<number | "">(200);
	const [validityDays, setValidityDays] = useState<number>(365);
	const [syllabusText, setSyllabusText] = useState("");
	const [grantsLicense, setGrantsLicense] = useState(true);
	const [active, setActive] = useState(true);

	useEffect(() => {
		if (!opened) return;
		if (offering) {
			setTitle(offering.title);
			setDeliveryType(offering.delivery_type);
			setDurationHours(offering.duration_hours);
			setIncludedParticipants(offering.included_participants);
			setBasePriceEur(offering.base_price_eur);
			setExtraPriceEur(offering.extra_price_eur ?? "");
			setValidityDays(offering.validity_days);
			setSyllabusText(offering.syllabus.join(String.fromCharCode(10)));
			setGrantsLicense(offering.grants_license);
			setActive(offering.active);
		} else {
			setTitle("");
			setDeliveryType("online");
			setDurationHours(3);
			setIncludedParticipants(6);
			setBasePriceEur(1500);
			setExtraPriceEur(200);
			setValidityDays(365);
			setSyllabusText("");
			setGrantsLicense(true);
			setActive(true);
		}
	}, [opened, offering]);

	const isPending = createMutation.isPending || updateMutation.isPending;

	const handleSubmit = () => {
		const trimmedTitle = title.trim();
		if (!trimmedTitle) return;
		const syllabus = syllabusText
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);

		const payload = {
			active,
			base_price_eur: basePriceEur,
			delivery_type: deliveryType,
			duration_hours: durationHours,
			extra_price_eur: extraPriceEur === "" ? null : extraPriceEur,
			grants_license: grantsLicense,
			included_participants: includedParticipants,
			syllabus,
			title: trimmedTitle,
			validity_days: validityDays,
		};

		if (offering) {
			updateMutation.mutate(
				{ ...payload, id: offering.id },
				{ onSuccess: () => onClose() },
			);
		} else {
			createMutation.mutate(payload, { onSuccess: () => onClose() });
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={isEdit ? t`Edit offering` : t`New offering`}
			size="md"
		>
			<Stack gap="md">
				<TextInput
					label={t`Title`}
					placeholder={t`Facilitator certification`}
					value={title}
					onChange={(e) => setTitle(e.currentTarget.value)}
					required
				/>

				<Group grow gap="md">
					<NativeSelect
						label={t`Delivery type`}
						value={deliveryType}
						onChange={(e) =>
							setDeliveryType(e.currentTarget.value as OfferingDeliveryType)
						}
						data={[
							{ label: t`Online`, value: "online" },
							{ label: t`In person`, value: "in_person" },
							{ label: t`Hybrid`, value: "hybrid" },
							{ label: t`Flex`, value: "flex" },
						]}
					/>

					<NumberInput
						label={t`Duration (hours)`}
						min={0.5}
						max={40}
						step={0.5}
						value={durationHours}
						onChange={(val) =>
							setDurationHours(typeof val === "number" ? val : 3)
						}
					/>
				</Group>

				<Group grow gap="md">
					<NumberInput
						label={t`Included participants`}
						min={1}
						max={500}
						value={includedParticipants}
						onChange={(val) =>
							setIncludedParticipants(typeof val === "number" ? val : 6)
						}
					/>

					<NumberInput
						label={t`Validity (days)`}
						min={30}
						max={3650}
						value={validityDays}
						onChange={(val) =>
							setValidityDays(typeof val === "number" ? val : 365)
						}
					/>
				</Group>

				<Group grow gap="md">
					<NumberInput
						label={t`Base price (EUR)`}
						min={0}
						value={basePriceEur}
						onChange={(val) =>
							setBasePriceEur(typeof val === "number" ? val : 0)
						}
					/>

					<NumberInput
						label={t`Extra participant price (EUR)`}
						placeholder={t`Flat fee (leave blank)`}
						min={0}
						value={extraPriceEur}
						onChange={(val) => {
							if (val === "") {
								setExtraPriceEur("");
							} else if (typeof val === "number" && Number.isFinite(val)) {
								setExtraPriceEur(val);
							} else {
								const parsed = Number(val);
								setExtraPriceEur(Number.isFinite(parsed) ? parsed : "");
							}
						}}
					/>
				</Group>

				<Textarea
					label={t`Syllabus (one module per line)`}
					placeholder={t`Facilitation principles, high-risk protocols, practical assessment`}
					minRows={3}
					value={syllabusText}
					onChange={(e) => setSyllabusText(e.currentTarget.value)}
				/>

				<Switch
					label={t`Grants practitioner licence`}
					checked={grantsLicense}
					onChange={(e) => setGrantsLicense(e.currentTarget.checked)}
				/>

				<Switch
					label={t`Active offering`}
					checked={active}
					onChange={(e) => setActive(e.currentTarget.checked)}
				/>

				<Group justify="flex-start" gap="sm">
					<Button
						variant="filled"
						onClick={handleSubmit}
						loading={isPending}
						disabled={!title.trim()}
					>
						{isEdit ? (
							<Trans>Save offering</Trans>
						) : (
							<Trans>Create offering</Trans>
						)}
					</Button>
					<Button variant="subtle" color="gray" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
