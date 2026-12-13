import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Box,
	Button,
	Group,
	Modal,
	NativeSelect,
	NumberInput,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useEffect, useMemo, useState } from "react";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { useCrmOrganisations } from "@/features/staff/sales-crm/api";
import {
	type CommissionStatus,
	formatEurCents,
	handoffStatusBadgeColor,
	handoffStatusLabel,
	isPendingHandoffStatus,
	type ManagedWorkspaceRow,
	type PartnerCommissionRow,
	type PartnerDirectoryRow,
	type PartnerStatus,
	type PartnerTier,
	type ReferralKind,
	type ReferralStatus,
	useBulkPayoutCommissions,
	useCreateCommissionEntry,
	useCreatePartnerReferral,
	useUpsertPartnerProfile,
	useWorkspaceHandoff,
} from "./api";

const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;

const TIER_OPTIONS = [
	{ label: "Registered", value: "registered" },
	{ label: "Certified", value: "certified" },
	{ label: "Strategic", value: "strategic" },
];

const STATUS_OPTIONS = [
	{ label: "Active", value: "active" },
	{ label: "Prospect", value: "prospect" },
	{ label: "Paused", value: "paused" },
	{ label: "Churned", value: "churned" },
];

const REFERRAL_KIND_OPTIONS = [
	{ label: "Referral", value: "referral" },
	{ label: "Co-sell", value: "co_sell" },
	{ label: "Managed delivery", value: "managed_delivery" },
];

const REFERRAL_STATUS_OPTIONS = [
	{ label: "Submitted", value: "submitted" },
	{ label: "Accepted", value: "accepted" },
	{ label: "Won", value: "won" },
	{ label: "Lost", value: "lost" },
];

const COMMISSION_STATUS_OPTIONS = [
	{ label: "Accrued", value: "accrued" },
	{ label: "Approved", value: "approved" },
	{ label: "Paid", value: "paid" },
];

function OrganisationPicker({
	description,
	disabled = false,
	enabled,
	label,
	manualLabel,
	onChange,
	onSelectName,
	placeholder,
	required = false,
	value,
}: {
	description?: string;
	disabled?: boolean;
	enabled: boolean;
	label: string;
	manualLabel: string;
	onChange: (nextOrgId: string) => void;
	onSelectName?: (orgName: string) => void;
	placeholder: string;
	required?: boolean;
	value: string;
}) {
	const orgsQuery = useCrmOrganisations(undefined, enabled && !disabled);
	const [manualMode, setManualMode] = useState(false);

	useEffect(() => {
		if (!enabled) setManualMode(false);
	}, [enabled]);

	const orgs = orgsQuery.data ?? [];
	const options = useMemo(() => {
		const mapped = orgs.map((org) => {
			const detail = [org.slug, org.primary_contact_email]
				.filter(Boolean)
				.join(" · ");
			return {
				label: detail ? `${org.name} (${detail})` : org.name,
				value: org.id,
			};
		});
		if (value && !mapped.some((o) => o.value === value)) {
			mapped.unshift({ label: value, value });
		}
		return mapped;
	}, [orgs, value]);

	if (disabled || manualMode || orgs.length === 0) {
		return (
			<Stack gap={4}>
				<TextInput
					label={manualLabel}
					description={description}
					placeholder={placeholder}
					disabled={disabled}
					required={required}
					size="sm"
					value={value}
					onChange={(e) => onChange(e.currentTarget.value)}
				/>
				{!disabled && orgs.length > 0 && (
					<Button
						size="compact-xs"
						variant="subtle"
						color="gray"
						style={{ alignSelf: "flex-start" }}
						onClick={() => setManualMode(false)}
					>
						<Trans>Choose from organisation list</Trans>
					</Button>
				)}
			</Stack>
		);
	}

	return (
		<Stack gap={4}>
			<Select
				label={label}
				description={description}
				placeholder={t`Search organisation by name or domain`}
				searchable
				clearable={!required}
				required={required}
				nothingFoundMessage={t`No organisations found`}
				size="sm"
				value={value || null}
				onChange={(nextVal) => {
					const resolved = nextVal ?? "";
					onChange(resolved);
					if (onSelectName && resolved) {
						const matched = orgs.find((o) => o.id === resolved);
						if (matched) onSelectName(matched.name);
					}
				}}
				data={options}
			/>
			<Button
				size="compact-xs"
				variant="subtle"
				color="gray"
				style={{ alignSelf: "flex-start" }}
				onClick={() => setManualMode(true)}
			>
				<Trans>Enter organisation ID manually</Trans>
			</Button>
		</Stack>
	);
}

export interface PartnerProfileModalProps {
	opened: boolean;
	onClose: () => void;
	initialPartner?: PartnerDirectoryRow | null;
}

export function PartnerProfileModal({
	opened,
	onClose,
	initialPartner = null,
}: PartnerProfileModalProps) {
	const upsertProfile = useUpsertPartnerProfile();
	const isEdit = Boolean(initialPartner);

	const [orgId, setOrgId] = useState("");
	const [tier, setTier] = useState<string>("registered");
	const [status, setStatus] = useState<string>("active");
	const [commissionPct, setCommissionPct] = useState<number | string>(15);
	const [referralCode, setReferralCode] = useState("");
	const [agreementSignedAt, setAgreementSignedAt] = useState("");
	const [notes, setNotes] = useState("");

	useEffect(() => {
		if (!opened) return;
		if (initialPartner) {
			setOrgId(initialPartner.org_id);
			setTier(initialPartner.tier || "registered");
			setStatus(initialPartner.status || "active");
			setCommissionPct(initialPartner.default_commission_bps / 100);
			setReferralCode(initialPartner.referral_code ?? "");
			setAgreementSignedAt(
				initialPartner.agreement_signed_at
					? initialPartner.agreement_signed_at.slice(0, 10)
					: "",
			);
			setNotes(initialPartner.notes ?? "");
		} else {
			setOrgId("");
			setTier("registered");
			setStatus("active");
			setCommissionPct(15);
			setReferralCode("");
			setAgreementSignedAt("");
			setNotes("");
		}
	}, [opened, initialPartner]);

	const trimmedOrgId = orgId.trim();
	const numericPct =
		typeof commissionPct === "number"
			? commissionPct
			: Number(commissionPct || 0);
	const canSubmit =
		trimmedOrgId.length > 0 &&
		Number.isFinite(numericPct) &&
		numericPct >= 0 &&
		numericPct <= 100 &&
		!upsertProfile.isPending;

	const handleSubmit = async () => {
		if (!canSubmit) return;
		try {
			await upsertProfile.mutateAsync({
				agreement_signed_at: agreementSignedAt.trim()
					? new Date(agreementSignedAt.trim()).toISOString()
					: null,
				default_commission_bps: Math.round(numericPct * 100),
				notes: notes.trim() || null,
				org_id: trimmedOrgId,
				referral_code: referralCode.trim() || null,
				status: status as PartnerStatus,
				tier: tier as PartnerTier,
			});
			toast.success(
				isEdit
					? t`Partner profile updated.`
					: t`Partner organisation enrolled.`,
			);
			onClose();
		} catch (error) {
			await notifyError(error);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={isEdit ? t`Edit partner profile` : t`Enroll partner`}
		>
			<Stack gap="md">
				<Text size="xs" c="dimmed">
					{isEdit
						? t`Update partner tier, agreement dates, referral code, and default commission rate.`
						: t`Enroll an existing organisation in the dembrane partner programme.`}
				</Text>

				<OrganisationPicker
					enabled={opened}
					disabled={isEdit}
					required
					label={t`Organisation`}
					manualLabel={t`Organisation ID`}
					description={
						isEdit
							? initialPartner?.org_name
							: t`Select the organisation to enroll in the partner programme.`
					}
					placeholder={t`e.g. 018f0000-0000-7000-8000-000000000001`}
					value={orgId}
					onChange={setOrgId}
				/>

				<Group grow gap="md">
					<NativeSelect
						label={t`Tier`}
						data={TIER_OPTIONS}
						size="sm"
						value={tier}
						onChange={(e) => setTier(e.currentTarget.value)}
					/>
					<NativeSelect
						label={t`Status`}
						data={STATUS_OPTIONS}
						size="sm"
						value={status}
						onChange={(e) => setStatus(e.currentTarget.value)}
					/>
				</Group>

				<Group grow gap="md">
					<NumberInput
						label={t`Default commission rate (%)`}
						min={0}
						max={100}
						decimalScale={2}
						size="sm"
						value={commissionPct}
						onChange={setCommissionPct}
					/>
					<TextInput
						label={t`Referral code`}
						placeholder={t`e.g. BERENSCHOT26`}
						size="sm"
						value={referralCode}
						onChange={(e) => setReferralCode(e.currentTarget.value)}
					/>
				</Group>

				<TextInput
					label={t`Agreement signed date`}
					type="date"
					size="sm"
					value={agreementSignedAt}
					onChange={(e) => setAgreementSignedAt(e.currentTarget.value)}
				/>

				<Textarea
					label={t`Notes`}
					placeholder={t`Partner programme terms, territory, or onboarding notes`}
					minRows={2}
					size="sm"
					value={notes}
					onChange={(e) => setNotes(e.currentTarget.value)}
				/>

				<Group gap="sm" justify="flex-start">
					<Button
						variant="filled"
						size="sm"
						disabled={!canSubmit}
						loading={upsertProfile.isPending}
						onClick={() => void handleSubmit()}
					>
						{isEdit ? t`Save changes` : t`Enroll partner`}
					</Button>
					<Button variant="subtle" color="gray" size="sm" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}

export interface WorkspaceHandoffModalProps {
	workspace: ManagedWorkspaceRow | null;
	opened: boolean;
	onClose: () => void;
}

export function WorkspaceHandoffModal({
	workspace,
	opened,
	onClose,
}: WorkspaceHandoffModalProps) {
	const handoffMutation = useWorkspaceHandoff();

	const [action, setAction] = useState<"initiate" | "complete" | "cancel">(
		"initiate",
	);
	const [targetOrgId, setTargetOrgId] = useState("");
	const [clientOwnerEmail, setClientOwnerEmail] = useState("");
	const [notes, setNotes] = useState("");

	useEffect(() => {
		if (!opened || !workspace) return;
		setAction(
			isPendingHandoffStatus(workspace.handoff_status)
				? "complete"
				: "initiate",
		);
		setTargetOrgId(
			workspace.handoff_target_org_id ?? workspace.client_org_id ?? "",
		);
		setClientOwnerEmail(workspace.client_owner_email ?? "");
		setNotes("");
	}, [opened, workspace]);

	const handleSubmit = async () => {
		if (!workspace) return;
		try {
			await handoffMutation.mutateAsync({
				action,
				client_owner_email: clientOwnerEmail.trim() || null,
				notes: notes.trim() || null,
				target_org_id: targetOrgId.trim() || null,
				workspace_id: workspace.workspace_id,
			});
			const message =
				action === "complete"
					? t`Workspace handoff completed.`
					: action === "cancel"
						? t`Workspace handoff cancelled.`
						: t`Workspace handoff initiated.`;
			toast.success(message);
			onClose();
		} catch (error) {
			await notifyError(error);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Initiate / complete handoff`}
		>
			{workspace ? (
				<Stack gap="md">
					<Box
						py="sm"
						style={{
							borderBottom: "1px solid var(--border-subtle)",
							borderTop: "1px solid var(--border-subtle)",
						}}
					>
						<Group justify="space-between" gap="sm">
							<Stack gap={0}>
								<Text size="sm">
									<b>{workspace.workspace_name}</b>
								</Text>
								<Text size="xs" c="dimmed">
									<Trans>
										Partner:{" "}
										{workspace.partner_org_name || workspace.partner_org_id}
									</Trans>
								</Text>
							</Stack>
							<Badge
								variant="light"
								color={handoffStatusBadgeColor(workspace.handoff_status)}
								size="xs"
							>
								{handoffStatusLabel(workspace.handoff_status)}
							</Badge>
						</Group>
					</Box>

					<NativeSelect
						label={t`Handoff action`}
						data={[
							{ label: t`Initiate handoff`, value: "initiate" },
							{ label: t`Complete handoff`, value: "complete" },
							{ label: t`Cancel handoff`, value: "cancel" },
						]}
						size="sm"
						value={action}
						onChange={(e) =>
							setAction(
								e.currentTarget.value as "initiate" | "complete" | "cancel",
							)
						}
					/>

					<OrganisationPicker
						enabled={opened}
						label={t`Target client organisation`}
						manualLabel={t`Target client organisation ID`}
						placeholder={t`Optional destination organisation UUID`}
						value={targetOrgId}
						onChange={setTargetOrgId}
					/>

					<TextInput
						label={t`Client owner email`}
						placeholder={t`e.g. projectlead@gemeente.nl`}
						size="sm"
						value={clientOwnerEmail}
						onChange={(e) => setClientOwnerEmail(e.currentTarget.value)}
					/>

					<Textarea
						label={t`Handoff notes`}
						placeholder={t`Transfer context, billing cutover date, or sign-off reference`}
						minRows={2}
						size="sm"
						value={notes}
						onChange={(e) => setNotes(e.currentTarget.value)}
					/>

					<Group gap="sm" justify="flex-start">
						<Button
							variant="filled"
							size="sm"
							loading={handoffMutation.isPending}
							onClick={() => void handleSubmit()}
						>
							{action === "complete"
								? t`Complete handoff`
								: action === "cancel"
									? t`Cancel handoff`
									: t`Initiate handoff`}
						</Button>
						<Button variant="subtle" color="gray" size="sm" onClick={onClose}>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			) : null}
		</Modal>
	);
}

export interface LogReferralModalProps {
	opened: boolean;
	onClose: () => void;
	partners?: readonly PartnerDirectoryRow[];
	fixedPartnerOrgId?: string;
	fixedPartnerOrgName?: string;
}

export function LogReferralModal({
	opened,
	onClose,
	partners = [],
	fixedPartnerOrgId,
	fixedPartnerOrgName,
}: LogReferralModalProps) {
	const createReferral = useCreatePartnerReferral();

	const [partnerOrgId, setPartnerOrgId] = useState("");
	const [clientOrgName, setClientOrgName] = useState("");
	const [clientOrgId, setClientOrgId] = useState("");
	const [kind, setKind] = useState<ReferralKind>("referral");
	const [status, setStatus] = useState<ReferralStatus>("submitted");
	const [notes, setNotes] = useState("");

	useEffect(() => {
		if (!opened) return;
		setPartnerOrgId(fixedPartnerOrgId ?? partners[0]?.org_id ?? "");
		setClientOrgName("");
		setClientOrgId("");
		setKind("referral");
		setStatus("submitted");
		setNotes("");
	}, [opened, fixedPartnerOrgId, partners]);

	const resolvedPartnerId = (fixedPartnerOrgId ?? partnerOrgId).trim();
	const canSubmit =
		resolvedPartnerId.length > 0 &&
		clientOrgName.trim().length > 0 &&
		!createReferral.isPending;

	const handleSubmit = async () => {
		if (!canSubmit) return;
		try {
			await createReferral.mutateAsync({
				client_org_id: clientOrgId.trim() || null,
				client_org_name: clientOrgName.trim(),
				kind,
				notes: notes.trim() || null,
				partner_org_id: resolvedPartnerId,
				status,
			});
			toast.success(t`Partner referral logged.`);
			onClose();
		} catch (error) {
			await notifyError(error);
		}
	};

	return (
		<Modal opened={opened} onClose={onClose} title={t`Log referral`}>
			<Stack gap="md">
				<Text size="xs" c="dimmed">
					<Trans>
						Record an incoming partner referral, co-sell opportunity, or managed
						delivery engagement.
					</Trans>
				</Text>

				{fixedPartnerOrgId ? (
					<TextInput
						label={t`Partner organisation`}
						disabled
						size="sm"
						value={fixedPartnerOrgName ?? fixedPartnerOrgId}
					/>
				) : partners.length > 0 ? (
					<NativeSelect
						label={t`Partner organisation`}
						data={partners.map((p) => ({
							label: p.org_name,
							value: p.org_id,
						}))}
						size="sm"
						value={partnerOrgId}
						onChange={(e) => setPartnerOrgId(e.currentTarget.value)}
					/>
				) : (
					<TextInput
						label={t`Partner organisation ID`}
						required
						size="sm"
						value={partnerOrgId}
						onChange={(e) => setPartnerOrgId(e.currentTarget.value)}
					/>
				)}

				<Group grow gap="md">
					<NativeSelect
						label={t`Engagement kind`}
						data={REFERRAL_KIND_OPTIONS}
						size="sm"
						value={kind}
						onChange={(e) => setKind(e.currentTarget.value as ReferralKind)}
					/>
					<NativeSelect
						label={t`Status`}
						data={REFERRAL_STATUS_OPTIONS}
						size="sm"
						value={status}
						onChange={(e) => setStatus(e.currentTarget.value as ReferralStatus)}
					/>
				</Group>

				<TextInput
					label={t`Client organisation name`}
					placeholder={t`e.g. Gemeente Eindhoven`}
					required
					size="sm"
					value={clientOrgName}
					onChange={(e) => setClientOrgName(e.currentTarget.value)}
				/>

				<OrganisationPicker
					enabled={opened}
					label={t`Existing client organisation (optional)`}
					manualLabel={t`Client organisation ID`}
					placeholder={t`Optional existing organisation UUID`}
					value={clientOrgId}
					onChange={setClientOrgId}
					onSelectName={(orgName) => {
						if (!clientOrgName.trim()) setClientOrgName(orgName);
					}}
				/>

				<Textarea
					label={t`Notes`}
					placeholder={t`Scope, expected deal value, or co-sell contact`}
					minRows={2}
					size="sm"
					value={notes}
					onChange={(e) => setNotes(e.currentTarget.value)}
				/>

				<Group gap="sm" justify="flex-start">
					<Button
						variant="filled"
						size="sm"
						disabled={!canSubmit}
						loading={createReferral.isPending}
						onClick={() => void handleSubmit()}
					>
						<Trans>Log referral</Trans>
					</Button>
					<Button variant="subtle" color="gray" size="sm" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}

export interface AddCommissionModalProps {
	opened: boolean;
	onClose: () => void;
	partners?: readonly PartnerDirectoryRow[];
	fixedPartnerOrgId?: string;
	fixedPartnerOrgName?: string;
	defaultRateBps?: number;
}

export function AddCommissionModal({
	opened,
	onClose,
	partners = [],
	fixedPartnerOrgId,
	fixedPartnerOrgName,
	defaultRateBps,
}: AddCommissionModalProps) {
	const createCommission = useCreateCommissionEntry();

	const [partnerOrgId, setPartnerOrgId] = useState("");
	const [description, setDescription] = useState("");
	const [grossEur, setGrossEur] = useState<number | string>(0);
	const [ratePct, setRatePct] = useState<number | string>(15);
	const [status, setStatus] = useState<CommissionStatus>("accrued");
	const [payoutReference, setPayoutReference] = useState("");

	useEffect(() => {
		if (!opened) return;
		const initialPartnerId = fixedPartnerOrgId ?? partners[0]?.org_id ?? "";
		const matchedPartner = partners.find((p) => p.org_id === initialPartnerId);
		const initialBps =
			defaultRateBps ?? matchedPartner?.default_commission_bps ?? 1500;
		setPartnerOrgId(initialPartnerId);
		setDescription("");
		setGrossEur(0);
		setRatePct(initialBps / 100);
		setStatus("accrued");
		setPayoutReference("");
	}, [opened, fixedPartnerOrgId, partners, defaultRateBps]);

	const handlePartnerChange = (nextOrgId: string) => {
		setPartnerOrgId(nextOrgId);
		const matched = partners.find((p) => p.org_id === nextOrgId);
		if (matched) {
			setRatePct(matched.default_commission_bps / 100);
		}
	};

	const resolvedPartnerId = (fixedPartnerOrgId ?? partnerOrgId).trim();
	const grossValue =
		typeof grossEur === "number" ? grossEur : Number(grossEur || 0);
	const rateValue =
		typeof ratePct === "number" ? ratePct : Number(ratePct || 0);
	const grossCents = Math.round(
		(Number.isFinite(grossValue) ? grossValue : 0) * 100,
	);
	const rateBps = Math.round(
		(Number.isFinite(rateValue) ? rateValue : 0) * 100,
	);
	const computedCommissionCents = Math.round((grossCents * rateBps) / 10_000);

	const canSubmit =
		resolvedPartnerId.length > 0 &&
		description.trim().length > 0 &&
		grossCents >= 0 &&
		rateBps >= 0 &&
		!createCommission.isPending;

	const handleSubmit = async () => {
		if (!canSubmit) return;
		try {
			await createCommission.mutateAsync({
				commission_cents: computedCommissionCents,
				currency: "EUR",
				description: description.trim(),
				gross_cents: grossCents,
				partner_org_id: resolvedPartnerId,
				payout_reference: payoutReference.trim() || null,
				rate_bps: rateBps,
				status,
			});
			toast.success(t`Commission entry added.`);
			onClose();
		} catch (error) {
			await notifyError(error);
		}
	};

	return (
		<Modal opened={opened} onClose={onClose} title={t`Add commission entry`}>
			<Stack gap="md">
				<Text size="xs" c="dimmed">
					<Trans>
						Create a manual ledger entry for partner commission accrual or
						payout reconciliation.
					</Trans>
				</Text>

				{fixedPartnerOrgId ? (
					<TextInput
						label={t`Partner organisation`}
						disabled
						size="sm"
						value={fixedPartnerOrgName ?? fixedPartnerOrgId}
					/>
				) : partners.length > 0 ? (
					<NativeSelect
						label={t`Partner organisation`}
						data={partners.map((p) => ({
							label: p.org_name,
							value: p.org_id,
						}))}
						size="sm"
						value={partnerOrgId}
						onChange={(e) => handlePartnerChange(e.currentTarget.value)}
					/>
				) : (
					<TextInput
						label={t`Partner organisation ID`}
						required
						size="sm"
						value={partnerOrgId}
						onChange={(e) => setPartnerOrgId(e.currentTarget.value)}
					/>
				)}

				<TextInput
					label={t`Description`}
					placeholder={t`e.g. Annual licence referral for Gemeente Utrecht`}
					required
					size="sm"
					value={description}
					onChange={(e) => setDescription(e.currentTarget.value)}
				/>

				<Group grow gap="md">
					<NumberInput
						label={t`Gross amount (EUR)`}
						min={0}
						decimalScale={2}
						size="sm"
						value={grossEur}
						onChange={setGrossEur}
					/>
					<NumberInput
						label={t`Commission rate (%)`}
						min={0}
						max={100}
						decimalScale={2}
						size="sm"
						value={ratePct}
						onChange={setRatePct}
					/>
				</Group>

				<Box
					py="sm"
					style={{
						borderBottom: "1px solid var(--border-subtle)",
						borderTop: "1px solid var(--border-subtle)",
					}}
				>
					<Group justify="space-between" gap="sm">
						<Text size="xs" c="dimmed">
							<Trans>Calculated commission</Trans>
						</Text>
						<Text size="sm" style={TABULAR}>
							<b>{formatEurCents(computedCommissionCents)}</b>
						</Text>
					</Group>
				</Box>

				<Group grow gap="md">
					<NativeSelect
						label={t`Status`}
						data={COMMISSION_STATUS_OPTIONS}
						size="sm"
						value={status}
						onChange={(e) =>
							setStatus(e.currentTarget.value as CommissionStatus)
						}
					/>
					<TextInput
						label={t`Payout reference`}
						placeholder={t`Optional transfer reference`}
						size="sm"
						value={payoutReference}
						onChange={(e) => setPayoutReference(e.currentTarget.value)}
					/>
				</Group>

				<Group gap="sm" justify="flex-start">
					<Button
						variant="filled"
						size="sm"
						disabled={!canSubmit}
						loading={createCommission.isPending}
						onClick={() => void handleSubmit()}
					>
						<Trans>Add commission entry</Trans>
					</Button>
					<Button variant="subtle" color="gray" size="sm" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}

export interface BulkPayoutModalProps {
	opened: boolean;
	onClose: () => void;
	selectedRows: readonly PartnerCommissionRow[];
	onCompleted?: () => void;
}

export function BulkPayoutModal({
	opened,
	onClose,
	selectedRows,
	onCompleted,
}: BulkPayoutModalProps) {
	const bulkPayout = useBulkPayoutCommissions();
	const [payoutReference, setPayoutReference] = useState("");
	const [paidAt, setPaidAt] = useState("");

	useEffect(() => {
		if (!opened) return;
		setPayoutReference("");
		setPaidAt(new Date().toISOString().slice(0, 10));
	}, [opened]);

	const totalCommissionCents = selectedRows.reduce(
		(sum, row) => sum + row.commission_cents,
		0,
	);
	const canSubmit =
		selectedRows.length > 0 &&
		payoutReference.trim().length > 0 &&
		!bulkPayout.isPending;

	const handleSubmit = async () => {
		if (!canSubmit) return;
		try {
			await bulkPayout.mutateAsync({
				commission_ids: selectedRows.map((r) => r.id),
				paid_at: paidAt.trim()
					? new Date(paidAt.trim()).toISOString()
					: undefined,
				payout_reference: payoutReference.trim(),
			});
			toast.success(
				t`Marked ${selectedRows.length} commission entries as paid.`,
			);
			onCompleted?.();
			onClose();
		} catch (error) {
			await notifyError(error);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Mark paid with payout reference`}
		>
			<Stack gap="md">
				<Box
					py="sm"
					style={{
						borderBottom: "1px solid var(--border-subtle)",
						borderTop: "1px solid var(--border-subtle)",
					}}
				>
					<Group justify="space-between" gap="sm">
						<Text size="sm">
							<Trans>
								Selected entries: <b>{selectedRows.length}</b>
							</Trans>
						</Text>
						<Text size="sm" style={TABULAR}>
							<Trans>
								Total payout: <b>{formatEurCents(totalCommissionCents)}</b>
							</Trans>
						</Text>
					</Group>
				</Box>

				<TextInput
					label={t`Payout reference`}
					description={t`Recorded on every selected commission entry.`}
					placeholder={t`e.g. SEPA-2026-Q4-014`}
					required
					size="sm"
					value={payoutReference}
					onChange={(e) => setPayoutReference(e.currentTarget.value)}
				/>

				<TextInput
					label={t`Paid date`}
					type="date"
					size="sm"
					value={paidAt}
					onChange={(e) => setPaidAt(e.currentTarget.value)}
				/>

				<Group gap="sm" justify="flex-start">
					<Button
						variant="filled"
						size="sm"
						disabled={!canSubmit}
						loading={bulkPayout.isPending}
						onClick={() => void handleSubmit()}
					>
						<Trans>Mark paid</Trans>
					</Button>
					<Button variant="subtle" color="gray" size="sm" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
