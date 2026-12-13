import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Badge, Button, Group, Stack, Text } from "@mantine/core";
import {
	ArrowSquareOut,
	Plus,
	SlidersHorizontal,
	Sparkle,
} from "@phosphor-icons/react";
import { type CSSProperties, useCallback, useMemo, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { SplitDrawer, StaffPageHeader } from "@/features/staff/shell";
import { LoadFailure } from "@/features/staff/shell/LoadFailure";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	type CustomFieldDef,
	CustomFieldsSection,
	type CustomFieldValueRecord,
	type QuickFilterDef,
	type SavedViewPreset,
	SelectPill,
	type StaffBadgeColor,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	type CrmOrganisation,
	centsToEur,
	formatEurCents,
	formatShortDate,
	isOrgDpaSigned,
	type OrgSegment,
	resolveOrgSegment,
	useCrmOrganisations,
} from "./api";
import { NewDealModal } from "./NewDealModal";

export interface OrganisationsDirectoryProps {
	organisations?: readonly CrmOrganisation[];
	customFields?: readonly CustomFieldDef[];
	customFieldValues?: readonly CustomFieldValueRecord[];
	enableRemoteViews?: boolean;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

const SEGMENT_META: Record<
	OrgSegment,
	{ label: string; color: StaffBadgeColor }
> = {
	churned: { color: "red", label: "Churned" },
	customer: { color: "green", label: "Customer" },
	partner: { color: "limeYellow", label: "Partner" },
	pipeline: { color: "primary", label: "Pipeline" },
	signup: { color: "gray", label: "Sign-up" },
};

export function OrganisationsDirectory({
	organisations: providedOrgs,
	customFields,
	customFieldValues,
	enableRemoteViews = true,
}: OrganisationsDirectoryProps = {}) {
	const navigate = useI18nNavigate();
	const { write: canEdit } = useStaffGrant("staff:accounts");
	const orgsQuery = useCrmOrganisations(undefined, providedOrgs === undefined);
	const rows = providedOrgs ?? orgsQuery.data ?? [];

	const [newDealOpen, setNewDealOpen] = useState(false);
	const [drawerOrgId, setDrawerOrgId] = useState<string | null>(null);

	const drawerIndex = useMemo(
		() => rows.findIndex((item) => item.id === drawerOrgId),
		[rows, drawerOrgId],
	);
	const drawerOrg = drawerIndex >= 0 ? rows[drawerIndex] : null;

	const openOrgPeek = useCallback((org: CrmOrganisation) => {
		setDrawerOrgId(org.id);
	}, []);

	const openOrgFull = useCallback(
		(org: CrmOrganisation) => {
			navigate(`/staff/accounts/${org.id}`);
		},
		[navigate],
	);

	const stats = useMemo<StatStripItem[]>(() => {
		const total = rows.length;
		let activeCustomers = 0;
		let openPipelineCents = 0;
		let openPipelineOrgs = 0;
		let missingDpa = 0;
		let sharedWorkspaces = 0;

		for (const org of rows) {
			if (resolveOrgSegment(org) === "customer") activeCustomers += 1;
			const pipeline = org.open_pipeline_cents ?? 0;
			openPipelineCents += pipeline;
			if (org.has_open_deal || (org.open_deals_count ?? 0) > 0) {
				openPipelineOrgs += 1;
			}
			if (!isOrgDpaSigned(org)) missingDpa += 1;
			if (org.has_shared_workspace) sharedWorkspaces += 1;
		}

		return [
			{
				id: "total-organisations",
				label: t`Total organisations`,
				value: total.toLocaleString("en-GB"),
			},
			{
				id: "active-customers",
				label: t`Active customers`,
				tone: "positive",
				value: activeCustomers.toLocaleString("en-GB"),
			},
			{
				hint: t`${openPipelineOrgs} with open deals`,
				id: "open-pipeline",
				label: t`Open pipeline`,
				tone: "primary",
				value: formatEurCents(openPipelineCents),
			},
			{
				id: "missing-dpa",
				label: t`Missing DPA`,
				tone: missingDpa > 0 ? "danger" : "default",
				value: missingDpa.toLocaleString("en-GB"),
			},
			{
				id: "shared-workspaces",
				label: t`Shared workspaces`,
				value: sharedWorkspaces.toLocaleString("en-GB"),
			},
		];
	}, [rows]);

	const presets = useMemo<readonly SavedViewPreset[]>(() => {
		const customerCount = rows.filter(
			(org) => resolveOrgSegment(org) === "customer",
		).length;
		const pipelineCount = rows.filter(
			(org) => org.has_open_deal || (org.open_deals_count ?? 0) > 0,
		).length;
		const signupCount = rows.filter(
			(org) => resolveOrgSegment(org) === "signup",
		).length;
		const partnerCount = rows.filter((org) => Boolean(org.is_partner)).length;
		const missingDpaCount = rows.filter((org) => !isOrgDpaSigned(org)).length;

		return [
			{ badgeCount: rows.length, id: "all", name: t`All` },
			{
				badgeCount: customerCount,
				filters: [{ field: "segment", operator: "eq", value: "customer" }],
				id: "customers",
				name: t`Customers`,
			},
			{
				badgeCount: pipelineCount,
				filters: [{ field: "has_open_deal", operator: "eq", value: true }],
				id: "active-pipeline",
				name: t`Active pipeline`,
			},
			{
				badgeCount: signupCount,
				filters: [{ field: "segment", operator: "eq", value: "signup" }],
				id: "sign-ups",
				name: t`Sign-ups`,
			},
			{
				badgeCount: partnerCount,
				filters: [{ field: "is_partner", operator: "eq", value: true }],
				id: "partners",
				name: t`Partners`,
			},
			{
				badgeCount: missingDpaCount,
				filters: [{ field: "dpa_signed", operator: "eq", value: false }],
				id: "missing-dpa",
				name: t`Missing DPA`,
			},
		];
	}, [rows]);

	const quickFilters = useMemo<readonly QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{ field: "has_shared_workspace", operator: "eq", value: true },
				],
				id: "shared-workspace",
				label: t`Shared workspace`,
			},
			{
				clauses: [{ field: "dpa_signed", operator: "eq", value: false }],
				id: "no-dpa",
				label: t`No DPA`,
			},
			{
				clauses: [{ field: "created_at", operator: "in_last_days", value: 30 }],
				id: "created-30d",
				label: t`Created in last 30 days`,
			},
		],
		[],
	);

	const columns = useMemo<readonly StaffColumnDef<CrmOrganisation>[]>(
		() => [
			{
				accessor: (org) => org.name,
				aggregation: { kind: "count" },
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`Organisation`,
				minWidth: 200,
				width: 260,
			},
			{
				accessor: (org) => org.primary_contact_email ?? "",
				id: "primary_contact_email",
				kind: "email",
				label: t`Primary contact`,
				minWidth: 160,
				width: 220,
			},
			{
				accessor: (org) => resolveOrgSegment(org),
				groupable: true,
				id: "segment",
				kind: "select",
				label: t`Status`,
				minWidth: 100,
				options: Object.entries(SEGMENT_META).map(([value, meta]) => ({
					color: meta.color,
					label: meta.label,
					value,
				})),
				width: 120,
			},
			{
				accessor: (org) =>
					org.open_pipeline_cents ? centsToEur(org.open_pipeline_cents) : null,
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				id: "open_pipeline_eur",
				kind: "currency_eur",
				label: t`Open pipeline`,
				minWidth: 110,
				width: 136,
			},
			{
				accessor: (org) => org.open_deals_count ?? 0,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				id: "open_deals_count",
				kind: "number",
				label: t`Open deals`,
				minWidth: 92,
				width: 110,
			},
			{
				accessor: (org) => isOrgDpaSigned(org),
				groupable: true,
				id: "dpa_signed",
				kind: "boolean",
				label: t`DPA`,
				minWidth: 88,
				render: (org) => {
					const signed = isOrgDpaSigned(org);
					return (
						<SelectPill
							color={signed ? "green" : "red"}
							label={signed ? t`Signed` : t`Missing`}
						/>
					);
				},
				width: 104,
			},
			{
				accessor: (org) => Boolean(org.has_shared_workspace),
				groupable: true,
				id: "has_shared_workspace",
				kind: "boolean",
				label: t`Shared workspace`,
				minWidth: 116,
				width: 140,
			},
			{
				accessor: (org) => org.members_count ?? 0,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				id: "members_count",
				kind: "number",
				label: t`Members`,
				minWidth: 88,
				width: 100,
			},
			{
				accessor: (org) => org.created_at ?? null,
				id: "created_at",
				kind: "date",
				label: t`Created`,
				minWidth: 104,
				render: (org) => (
					<Text size="xs" c="dimmed" style={TABULAR}>
						{formatShortDate(org.created_at)}
					</Text>
				),
				width: 120,
			},
			{
				accessor: (org) => Boolean(org.is_partner),
				defaultHidden: true,
				groupable: true,
				id: "is_partner",
				kind: "boolean",
				label: t`Partner`,
			},
			{
				accessor: (org) =>
					Boolean(org.has_open_deal || (org.open_deals_count ?? 0) > 0),
				defaultHidden: true,
				groupable: true,
				id: "has_open_deal",
				kind: "boolean",
				label: t`Has open deal`,
			},
			{
				accessor: () => "",
				filterable: false,
				hideable: false,
				id: "quick_fields",
				kind: "text",
				label: t`Fields`,
				minWidth: 64,
				render: (org) => (
					<ActionIcon
						aria-label={t`Edit custom fields for ${org.name}`}
						color="gray"
						size="sm"
						variant="subtle"
						onClick={() => setDrawerOrgId(org.id)}
					>
						<SlidersHorizontal size={16} weight="light" />
					</ActionIcon>
				),
				resizable: false,
				sortable: false,
				width: 64,
			},
		],
		[],
	);

	if (providedOrgs === undefined && orgsQuery.isError) {
		return <LoadFailure retry={() => void orgsQuery.refetch()} />;
	}
	return (
		<Stack
			gap="lg"
			data-testid="organisations-directory"
			style={{ maxWidth: "100%", minWidth: 0 }}
		>
			<StaffPageHeader
				navId="organisations"
				actions={
					canEdit && (
						<>
							<Button
								component={I18nLink}
								to="/staff/accounts/new-demo"
								size="xs"
								variant="outline"
								leftSection={<Sparkle size={16} weight="light" />}
							>
								<Trans>New demo</Trans>
							</Button>
							<Button
								size="xs"
								variant="filled"
								leftSection={<Plus size={16} weight="light" />}
								onClick={() => setNewDealOpen(true)}
							>
								<Trans>New deal</Trans>
							</Button>
						</>
					)
				}
			/>

			<StatStrip items={stats} ariaLabel={t`Organisation summary metrics`} />

			<StaffDataView
				objectKey="organisation"
				urlNamespace="organisations"
				rows={rows}
				columns={columns}
				getRowId={(org) => org.id}
				presets={presets}
				quickFilters={quickFilters}
				enableRemoteViews={enableRemoteViews}
				enableCustomFields
				customFields={customFields}
				customFieldValues={customFieldValues}
				enableCsvExport
				csvFilename="organisations"
				searchPlaceholder={t`Search organisations...`}
				isLoading={orgsQuery.isLoading && providedOrgs === undefined}
				emptyTitle={t`No organisations found`}
				emptyDescription={t`Organisations will appear here once accounts or demos are created.`}
				onOpenPeek={openOrgPeek}
				onOpenFull={openOrgFull}
			/>

			<NewDealModal
				opened={canEdit && newDealOpen}
				onClose={() => setNewDealOpen(false)}
				organisations={rows}
				onCreated={(deal) => navigate(`/staff/deals/${deal.id}`)}
			/>

			<SplitDrawer
				opened={drawerOrg !== null}
				onClose={() => setDrawerOrgId(null)}
				title={drawerOrg?.name ?? t`Organisation`}
				subtitle={
					drawerOrg
						? `${SEGMENT_META[resolveOrgSegment(drawerOrg)].label} · ${isOrgDpaSigned(drawerOrg) ? t`DPA signed` : t`Missing DPA`}`
						: undefined
				}
				hasPrevious={drawerIndex > 0}
				hasNext={drawerIndex >= 0 && drawerIndex < rows.length - 1}
				onPrevious={() => {
					if (drawerIndex > 0) {
						setDrawerOrgId(rows[drawerIndex - 1].id);
					}
				}}
				onNext={() => {
					if (drawerIndex >= 0 && drawerIndex < rows.length - 1) {
						setDrawerOrgId(rows[drawerIndex + 1].id);
					}
				}}
				actions={
					drawerOrg ? (
						<Button
							component={I18nLink}
							to={`/staff/accounts/${drawerOrg.id}`}
							size="xs"
							variant="outline"
							rightSection={<ArrowSquareOut size={16} weight="light" />}
						>
							<Trans>Open account</Trans>
						</Button>
					) : undefined
				}
			>
				{drawerOrg && (
					<Stack gap="lg">
						<Group gap="xs" wrap="wrap">
							<Badge
								color={SEGMENT_META[resolveOrgSegment(drawerOrg)].color}
								size="xs"
							>
								{SEGMENT_META[resolveOrgSegment(drawerOrg)].label}
							</Badge>
							<Badge
								color={isOrgDpaSigned(drawerOrg) ? "green" : "red"}
								size="xs"
							>
								{isOrgDpaSigned(drawerOrg) ? t`DPA signed` : t`Missing DPA`}
							</Badge>
							{drawerOrg.open_pipeline_cents ? (
								<Badge color="primary" size="xs">
									{t`${formatEurCents(drawerOrg.open_pipeline_cents)} pipeline`}
								</Badge>
							) : null}
						</Group>

						<CustomFieldsSection
							objectKey="organisation"
							entityId={drawerOrg.id}
							fields={customFields}
							values={
								customFieldValues
									? customFieldValues.filter(
											(val) => val.entity_id === drawerOrg.id,
										)
									: undefined
							}
						/>
					</Stack>
				)}
			</SplitDrawer>
		</Stack>
	);
}
