import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	Modal,
	NumberInput,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import { ArrowRight, Kanban, Plus } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import {
	CRM_DEAL_KIND_LABELS,
	CRM_DEAL_KIND_VALUES,
	CRM_DEAL_STAGES,
} from "@/features/staff/sales-crm/api";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	type StaffBadgeColor,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { type OrgDealRecord, useCreateOrgDeal, useOrgDeals } from "./api";

export interface OrgDealsSummarySectionProps {
	orgId: string;
	orgName?: string;
}

// The backend's kinds and stages (account_deal), shared with the Sales CRM.
const DEAL_KIND_OPTIONS = CRM_DEAL_KIND_VALUES.map((value) => ({
	label: CRM_DEAL_KIND_LABELS[value],
	value,
}));

const DEAL_KIND_LABELS: Record<string, string> = CRM_DEAL_KIND_LABELS;

const OPEN_STAGES = new Set<string>(
	CRM_DEAL_STAGES.filter((s) => s.isOpen).map((s) => s.id),
);

const DEAL_STAGE_OPTIONS = CRM_DEAL_STAGES.map((s) => ({
	label: s.label,
	value: s.id,
}));

const DEAL_STAGE_META: Record<
	string,
	{ label: string; color: StaffBadgeColor }
> = Object.fromEntries(
	CRM_DEAL_STAGES.map((s) => [s.id, { color: s.color, label: s.label }]),
);

function formatEurFromCents(cents: number | null | undefined): string {
	if (cents == null) return "None";
	return new Intl.NumberFormat("en-IE", {
		currency: "EUR",
		maximumFractionDigits: 0,
		style: "currency",
	}).format(cents / 100);
}

function formatCloseDate(iso: string | null | undefined): string {
	if (!iso) return "Unset";
	const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
	if (Number.isNaN(d.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(d);
}

export function OrgDealsSummarySection({
	orgId,
	orgName,
}: OrgDealsSummarySectionProps) {
	const { write: canEdit } = useStaffGrant("staff:accounts");
	const dealsQuery = useOrgDeals(orgId);
	const createDealMutation = useCreateOrgDeal();

	const [modalOpen, setModalOpen] = useState(false);
	const [name, setName] = useState("");
	const [kind, setKind] = useState("plan");
	const [stage, setStage] = useState("prospect");
	const [expectedValueEur, setExpectedValueEur] = useState<string | number>("");
	const [expectedCloseDate, setExpectedCloseDate] = useState("");
	const [notes, setNotes] = useState("");

	const deals = dealsQuery.data ?? [];

	const totalPipelineCents = useMemo(
		() =>
			deals
				.filter((d) => OPEN_STAGES.has(d.stage))
				.reduce((acc, d) => acc + (d.expected_value_cents ?? 0), 0),
		[deals],
	);

	const dealColumns = useMemo<StaffColumnDef<OrgDealRecord>[]>(
		() => [
			{
				accessor: (deal) => deal.name,
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`Deal`,
				render: (deal) => (
					<Anchor
						component={I18nLink}
						to={`/staff/deals/${deal.id}`}
						size="sm"
						c="primary"
					>
						<b>{deal.name}</b>
					</Anchor>
				),
				width: 240,
			},
			{
				accessor: (deal) => deal.kind,
				id: "kind",
				kind: "select",
				label: t`Kind`,
				options: DEAL_KIND_OPTIONS.map((opt) => ({
					color: "gray" as StaffBadgeColor,
					label: opt.label,
					value: opt.value,
				})),
				render: (deal) => (
					<Text size="xs" c="dimmed">
						{DEAL_KIND_LABELS[deal.kind] ?? deal.kind}
					</Text>
				),
				width: 120,
			},
			{
				accessor: (deal) => deal.stage,
				id: "stage",
				kind: "select",
				label: t`Stage`,
				options: CRM_DEAL_STAGES.map((s) => ({
					color: s.color,
					label: s.label,
					value: s.id,
				})),
				render: (deal) => {
					const stageMeta = DEAL_STAGE_META[deal.stage] ?? {
						color: "gray" as StaffBadgeColor,
						label: deal.stage,
					};
					return (
						<Badge
							color={stageMeta.color}
							size="xs"
							variant="outline"
							style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						>
							{stageMeta.label}
						</Badge>
					);
				},
				width: 140,
			},
			{
				accessor: (deal) => deal.expected_value_cents ?? 0,
				align: "right",
				id: "expected_value",
				kind: "number",
				label: t`Expected value`,
				render: (deal) => (
					<Text size="sm" style={{ fontVariantNumeric: "tabular-nums" }}>
						{formatEurFromCents(deal.expected_value_cents)}
					</Text>
				),
				width: 140,
			},
			{
				accessor: (deal) => deal.expected_close_date ?? null,
				id: "expected_close",
				kind: "date",
				label: t`Expected close`,
				render: (deal) => (
					<Text
						size="xs"
						c="dimmed"
						style={{ fontVariantNumeric: "tabular-nums" }}
					>
						{formatCloseDate(deal.expected_close_date)}
					</Text>
				),
				width: 140,
			},
			{
				accessor: (deal) => deal.owner_name ?? deal.owner_email ?? "",
				id: "owner",
				kind: "text",
				label: t`Owner`,
				render: (deal) => (
					<Text size="xs" c="dimmed">
						{deal.owner_name ?? deal.owner_email ?? t`Unassigned`}
					</Text>
				),
				width: 170,
			},
			{
				accessor: () => "",
				align: "right",
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Action`,
				minWidth: 120,
				render: (deal) => (
					<Box data-testid={`org-deal-${deal.id}`}>
						<Anchor
							component={I18nLink}
							to={`/staff/deals/${deal.id}`}
							size="xs"
							c="primary"
						>
							<Group gap={4} wrap="nowrap" justify="flex-end">
								<span>
									<Trans>Open deal</Trans>
								</span>
								<ArrowRight size={16} weight="light" />
							</Group>
						</Anchor>
					</Box>
				),
				sortable: false,
				width: 120,
			},
		],
		[],
	);

	const handleCreateDeal = async () => {
		const trimmed = name.trim();
		if (!trimmed) return;
		const numericValue =
			typeof expectedValueEur === "number"
				? expectedValueEur
				: expectedValueEur.trim().length > 0
					? Number(expectedValueEur)
					: null;
		const cents =
			numericValue !== null && Number.isFinite(numericValue)
				? Math.round(numericValue * 100)
				: null;

		await createDealMutation.mutateAsync({
			expected_close_date: expectedCloseDate.trim() || null,
			expected_value_cents: cents,
			kind,
			name: trimmed,
			notes: notes.trim() || null,
			org_id: orgId,
			stage,
		});

		setName("");
		setKind("plan");
		setStage("prospect");
		setExpectedValueEur("");
		setExpectedCloseDate("");
		setNotes("");
		setModalOpen(false);
	};

	if (dealsQuery.isLoading) {
		return (
			<Box p="md" style={{ border: "1px solid var(--border-subtle)" }}>
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Loading organisation deals...</Trans>
					</Text>
				</Group>
			</Box>
		);
	}

	if (dealsQuery.isError) {
		return (
			<Alert color="red">
				<Text size="sm">
					<Trans>Could not load deals for this organisation.</Trans>
				</Text>
			</Alert>
		);
	}

	const resolvedOrgName = orgName ?? t`this organisation`;

	return (
		<Box
			p="md"
			data-testid="org-deals-summary-section"
			style={{ border: "1px solid var(--border-subtle)" }}
		>
			<Stack gap="md">
				<Group justify="space-between" align="flex-start" gap="sm">
					<Group gap="xs" align="center">
						<Kanban size={20} weight="light" />
						<Stack gap={0}>
							<Title order={4}>
								<Trans>Deals</Trans>
							</Title>
							<Text
								size="xs"
								c="dimmed"
								style={{ fontVariantNumeric: "tabular-nums" }}
							>
								{deals.length === 1 ? (
									<Trans>
										{deals.length} deal · Active value{" "}
										{formatEurFromCents(totalPipelineCents)}
									</Trans>
								) : (
									<Trans>
										{deals.length} deals · Active value{" "}
										{formatEurFromCents(totalPipelineCents)}
									</Trans>
								)}
							</Text>
						</Stack>
					</Group>

					{canEdit && (
						<Button
							size="xs"
							variant="filled"
							leftSection={<Plus size={16} weight="light" />}
							onClick={() => setModalOpen(true)}
						>
							<Trans>New deal</Trans>
						</Button>
					)}
				</Group>

				{deals.length === 0 ? (
					<Box py="md" style={{ borderTop: "1px solid var(--border-subtle)" }}>
						<Text size="sm" c="dimmed">
							<Trans>No deals recorded for {resolvedOrgName} yet.</Trans>
						</Text>
					</Box>
				) : (
					<StaffDataView
						objectKey="org_deals"
						urlNamespace="org_deals"
						rows={deals}
						columns={dealColumns}
						getRowId={(deal) => deal.id}
						enableRemoteViews={false}
						enableCsvExport
						searchPlaceholder={t`Search deals, owners, stages...`}
						emptyTitle={t`No deals recorded`}
						emptyDescription={t`Deals for ${resolvedOrgName} will appear here.`}
					/>
				)}
			</Stack>

			<Modal
				opened={modalOpen}
				onClose={() => setModalOpen(false)}
				title={t`New deal`}
			>
				<Stack gap="md">
					<TextInput
						label={t`Deal name`}
						placeholder={t`For example: 2027 Guardian annual plan`}
						required
						size="sm"
						value={name}
						onChange={(e) => setName(e.currentTarget.value)}
					/>
					<Group grow gap="sm">
						<Select
							label={t`Kind`}
							data={DEAL_KIND_OPTIONS}
							size="sm"
							value={kind}
							onChange={(val) => {
								if (val) setKind(val);
							}}
						/>
						<Select
							label={t`Stage`}
							data={DEAL_STAGE_OPTIONS}
							size="sm"
							value={stage}
							onChange={(val) => {
								if (val) setStage(val);
							}}
						/>
					</Group>
					<Group grow gap="sm">
						<NumberInput
							label={t`Expected value (EUR)`}
							placeholder="12000"
							min={0}
							size="sm"
							value={expectedValueEur}
							onChange={setExpectedValueEur}
						/>
						<TextInput
							label={t`Expected close date`}
							type="date"
							size="sm"
							value={expectedCloseDate}
							onChange={(e) => setExpectedCloseDate(e.currentTarget.value)}
						/>
					</Group>
					<Textarea
						label={t`Notes`}
						placeholder={t`Commercial scope, stakeholders, or procurement context`}
						size="sm"
						minRows={2}
						value={notes}
						onChange={(e) => setNotes(e.currentTarget.value)}
					/>
					<Group gap="sm">
						<Button
							size="sm"
							variant="filled"
							disabled={name.trim().length === 0}
							loading={createDealMutation.isPending}
							onClick={() => void handleCreateDeal()}
						>
							<Trans>Create deal</Trans>
						</Button>
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							onClick={() => setModalOpen(false)}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</Box>
	);
}
