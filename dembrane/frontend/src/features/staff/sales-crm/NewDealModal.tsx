import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	Modal,
	NativeSelect,
	Stack,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import {
	CRM_DEAL_KIND_LABELS,
	CRM_DEAL_KIND_VALUES,
	CRM_DEAL_STAGES,
	type CrmDeal,
	type CrmDealKind,
	type CrmDealStage,
	type CrmOrganisation,
	eurToCents,
	useCreateCrmDeal,
	useCrmOrganisations,
} from "./api";
import {
	EMPTY_PLAN,
	PlanRevenueFields,
	planPayload,
} from "./PlanRevenueFields";

const EMPTY_ORGANISATIONS: readonly CrmOrganisation[] = [];

export interface NewDealModalProps {
	opened: boolean;
	onClose: () => void;
	organisations?: readonly CrmOrganisation[];
	defaultOrgId?: string;
	defaultStage?: CrmDealStage;
	onCreated?: (deal: CrmDeal) => void;
}

export function NewDealModal({
	opened,
	onClose,
	organisations: providedOrgs,
	defaultOrgId,
	defaultStage = "prospect",
	onCreated,
}: NewDealModalProps) {
	const orgsQuery = useCrmOrganisations(
		undefined,
		opened && providedOrgs === undefined,
	);
	const organisations = providedOrgs ?? orgsQuery.data ?? EMPTY_ORGANISATIONS;
	const createDeal = useCreateCrmDeal();

	const [orgId, setOrgId] = useState(defaultOrgId ?? "");
	const [name, setName] = useState("");
	const [kind, setKind] = useState<CrmDealKind>("plan");
	const [stage, setStage] = useState<CrmDealStage>(defaultStage);
	const [valueEur, setValueEur] = useState("");
	const [plan, setPlan] = useState(EMPTY_PLAN);
	const [closeDate, setCloseDate] = useState("");
	const [notes, setNotes] = useState("");
	const [errorText, setErrorText] = useState<string | null>(null);
	const wasOpenedRef = useRef(false);

	useEffect(() => {
		if (!opened) {
			wasOpenedRef.current = false;
			return;
		}
		if (!wasOpenedRef.current) {
			wasOpenedRef.current = true;
			setOrgId(defaultOrgId ?? organisations[0]?.id ?? "");
			setName("");
			setKind("plan");
			setStage(defaultStage);
			setValueEur("");
			setPlan(EMPTY_PLAN);
			setCloseDate("");
			setNotes("");
			setErrorText(null);
			return;
		}
		setOrgId((curr) =>
			curr === "" ? (defaultOrgId ?? organisations[0]?.id ?? "") : curr,
		);
	}, [opened, defaultOrgId, defaultStage, organisations]);

	const resolvedOrgId = orgId || organisations[0]?.id || "";
	const canSubmit =
		resolvedOrgId.length > 0 && name.trim().length > 0 && !createDeal.isPending;

	const resetForm = () => {
		setName("");
		setKind("plan");
		setStage(defaultStage);
		setValueEur("");
		setPlan(EMPTY_PLAN);
		setCloseDate("");
		setNotes("");
		setErrorText(null);
	};

	const handleSubmit = async () => {
		if (!canSubmit) return;
		setErrorText(null);
		try {
			const created = await createDeal.mutateAsync({
				expected_close_date: closeDate.trim() || null,
				expected_value_cents: eurToCents(valueEur),
				...planPayload(kind, plan),
				kind,
				name: name.trim(),
				notes: notes.trim() || null,
				org_id: resolvedOrgId,
				stage,
			});
			resetForm();
			onClose();
			onCreated?.(created);
		} catch (err) {
			setErrorText(
				err instanceof Error ? err.message : t`Could not create deal.`,
			);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={() => {
				setErrorText(null);
				onClose();
			}}
			title={t`New deal`}
		>
			<Stack gap="md">
				{errorText && <Alert color="red">{errorText}</Alert>}

				<NativeSelect
					label={t`Organisation`}
					required
					size="sm"
					value={resolvedOrgId}
					onChange={(e) => setOrgId(e.currentTarget.value)}
					data={
						organisations.length > 0
							? organisations.map((org) => ({
									label: org.name,
									value: org.id,
								}))
							: [{ label: t`No organisations available`, value: "" }]
					}
				/>

				<TextInput
					label={t`Deal name`}
					placeholder={t`e.g. Annual licence 2027`}
					required
					size="sm"
					value={name}
					onChange={(e) => setName(e.currentTarget.value)}
				/>

				<Group gap="md" grow>
					<NativeSelect
						label={t`Kind`}
						size="sm"
						value={kind}
						onChange={(e) => setKind(e.currentTarget.value as CrmDealKind)}
						data={CRM_DEAL_KIND_VALUES.map((k) => ({
							label: CRM_DEAL_KIND_LABELS[k],
							value: k,
						}))}
					/>
					<NativeSelect
						label={t`Stage`}
						size="sm"
						value={stage}
						onChange={(e) => setStage(e.currentTarget.value as CrmDealStage)}
						data={CRM_DEAL_STAGES.map((s) => ({
							label: s.label,
							value: s.id,
						}))}
					/>
				</Group>

				{kind === "plan" && (
					<PlanRevenueFields value={plan} onChange={setPlan} />
				)}
				<Group gap="md" grow>
					<TextInput
						label={t`Expected value (EUR)`}
						placeholder="12000"
						size="sm"
						type="number"
						min={0}
						step="100"
						value={valueEur}
						onChange={(e) => setValueEur(e.currentTarget.value)}
					/>
					<TextInput
						label={t`Expected close date`}
						size="sm"
						type="date"
						value={closeDate}
						onChange={(e) => setCloseDate(e.currentTarget.value)}
					/>
				</Group>

				<Textarea
					label={t`Notes`}
					placeholder={t`Context, champion, next steps`}
					minRows={3}
					size="sm"
					value={notes}
					onChange={(e) => setNotes(e.currentTarget.value)}
				/>

				<Group gap="sm">
					<Button
						variant="filled"
						size="sm"
						disabled={!canSubmit}
						loading={createDeal.isPending}
						onClick={() => void handleSubmit()}
					>
						<Trans>Create deal</Trans>
					</Button>
					<Button color="gray" size="sm" variant="subtle" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
