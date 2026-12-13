import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Checkbox,
	Group,
	Modal,
	NativeSelect,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { LoadFailure } from "@/features/staff/shell/LoadFailure";
import {
	CRM_DEAL_KIND_LABELS,
	CRM_DEAL_KIND_VALUES,
	CRM_DEAL_STAGE_MAP,
	CRM_DEAL_STAGES,
	type CrmDeal,
	type CrmDealKind,
	type CrmDealStage,
	type CrmOrganisation,
	eurToCents,
	organisationLabel,
	useCreateCrmDeal,
	useCrmDeals,
	useCrmOrganisations,
} from "./api";
import { DealWonReview, needsWonReview } from "./DealWonReview";
import {
	EMPTY_PLAN,
	PlanRevenueFields,
	planPayload,
} from "./PlanRevenueFields";

const EMPTY_ORGANISATIONS: readonly CrmOrganisation[] = [];
const normaliseTitle = (name: string) =>
	name.trim().replace(/\s+/gu, " ").toLowerCase();

export interface NewDealModalProps {
	opened: boolean;
	onClose: () => void;
	organisations?: readonly CrmOrganisation[];
	deals?: readonly CrmDeal[];
	defaultOrgId?: string;
	defaultStage?: CrmDealStage;
	onCreated?: (deal: CrmDeal) => void;
}

export function NewDealModal({
	opened,
	onClose,
	organisations: providedOrgs,
	deals: providedDeals,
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
	const [reviewing, setReviewing] = useState(false);
	const [confirmedMatches, setConfirmedMatches] = useState("");
	const wasOpenedRef = useRef(false);

	useEffect(() => {
		if (!opened) {
			wasOpenedRef.current = false;
			setReviewing(false);
			return;
		}
		if (!wasOpenedRef.current) {
			wasOpenedRef.current = true;
			setOrgId(defaultOrgId ?? "");
			setConfirmedMatches("");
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
	}, [opened, defaultOrgId, defaultStage]);

	// Only an explicit choice or the organisation where the user started the deal can own it.
	const selectedOrg = organisations.find((org) => org.id === orgId);
	const resolvedOrgId = selectedOrg?.id ?? "";
	const orgsFailed = providedOrgs === undefined && orgsQuery.isError;
	const lookup = useCrmDeals(
		{ org_id: resolvedOrgId },
		opened && Boolean(resolvedOrgId) && providedDeals === undefined,
	);
	const checking =
		providedDeals === undefined &&
		Boolean(resolvedOrgId) &&
		(lookup.isFetching || lookup.isPending);
	const lookupFailed =
		providedDeals === undefined && Boolean(resolvedOrgId) && lookup.isError;
	const title = normaliseTitle(name);
	const matches = (providedDeals ?? lookup.data ?? []).filter(
		(deal) =>
			deal.org_id === resolvedOrgId &&
			CRM_DEAL_STAGE_MAP[deal.stage]?.isOpen &&
			normaliseTitle(deal.name) === title,
	);
	const matchKey = JSON.stringify([
		resolvedOrgId,
		title,
		matches.map((deal) => deal.id).sort(),
	]);
	const canSubmit =
		resolvedOrgId.length > 0 &&
		Boolean(title) &&
		!createDeal.isPending &&
		!orgsFailed &&
		!lookupFailed &&
		!checking &&
		(matches.length === 0 || confirmedMatches === matchKey);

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
			setConfirmedMatches("");
			if (providedDeals === undefined) void lookup.refetch();
			setErrorText(
				err instanceof Error ? err.message : t`Could not create deal.`,
			);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={() => {
				if (createDeal.isPending) return;
				setErrorText(null);
				onClose();
			}}
			title={t`New deal`}
		>
			<Stack gap="md">
				{errorText && <Alert color="red">{errorText}</Alert>}
				{orgsFailed && <LoadFailure retry={() => void orgsQuery.refetch()} />}

				<NativeSelect
					label={t`Organisation`}
					required
					size="sm"
					value={resolvedOrgId}
					onChange={(e) => {
						setOrgId(e.currentTarget.value);
						setConfirmedMatches("");
					}}
					data={[
						{
							label:
								providedOrgs === undefined && orgsQuery.isLoading
									? t`Loading organisations…`
									: organisations.length || orgsFailed
										? t`Choose an organisation`
										: t`No organisations available`,
							value: "",
						},
						...organisations.map((org) => ({
							label: organisationLabel(org),
							value: org.id,
						})),
					]}
				/>

				<TextInput
					label={t`Deal name`}
					placeholder={t`e.g. Annual licence 2027`}
					required
					size="sm"
					value={name}
					onChange={(e) => {
						setName(e.currentTarget.value);
						setConfirmedMatches("");
					}}
				/>
				{checking && (
					<Text role="status" size="sm">
						<Trans>Checking existing deals…</Trans>
					</Text>
				)}
				{lookupFailed && <LoadFailure retry={() => void lookup.refetch()} />}
				{!checking && !lookupFailed && matches.length > 0 && (
					<Alert
						color="yellow"
						title={t`This organisation already has an open deal with this name.`}
					>
						<Stack gap="xs">
							{matches.map((deal) => (
								<I18nLink
									key={deal.id}
									to={`/staff/deals/${encodeURIComponent(deal.id)}`}
								>
									<Trans>Open existing deal</Trans> · {deal.name} ·{" "}
									{deal.owner_name ?? deal.id.slice(-8)}
								</I18nLink>
							))}
							<Checkbox
								checked={confirmedMatches === matchKey}
								onChange={(e) =>
									setConfirmedMatches(e.currentTarget.checked ? matchKey : "")
								}
								label={t`This is a separate deal`}
							/>
						</Stack>
					</Alert>
				)}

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
						onClick={() =>
							needsWonReview(null, stage)
								? setReviewing(true)
								: void handleSubmit()
						}
					>
						<Trans>Create deal</Trans>
					</Button>
					<Button
						color="gray"
						size="sm"
						variant="subtle"
						onClick={onClose}
						disabled={createDeal.isPending}
					>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
			{opened && reviewing && selectedOrg && canSubmit && (
				<DealWonReview
					name={name}
					organisation={organisationLabel(selectedOrg)}
					dpaSigned={selectedOrg.dpa_signed}
					billingComplete={selectedOrg.billing_complete}
					offerSigned={false}
					onCancel={() => setReviewing(false)}
					onConfirm={() => {
						setReviewing(false);
						void handleSubmit();
					}}
				/>
			)}
		</Modal>
	);
}
