import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Badge, Group, Stack, Text } from "@mantine/core";
import { Certificate, Ticket, Users } from "@phosphor-icons/react";
import { type CSSProperties, useCallback, useMemo } from "react";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { StaffPageHeader } from "@/features/staff/shell";
import {
	type CustomFieldDef,
	type CustomFieldValueRecord,
	type QuickFilterDef,
	type SavedViewPreset,
	SelectPill,
	type StaffColumnDef,
	StaffDataView,
	useCustomFields,
	useCustomFieldValues,
} from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	formatRoleLabel,
	formatShortDate,
	type PersonDirectoryItem,
	resolvePersonCustomFieldEntityId,
	roleBadgeColor,
	useCrmPeople,
} from "./api";

export interface PeopleDirectoryProps {
	readonly people?: readonly PersonDirectoryItem[];
	readonly customFields?: readonly CustomFieldDef[];
	readonly customFieldValues?: readonly CustomFieldValueRecord[];
	readonly enableRemoteViews?: boolean;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

const DEFAULT_PEOPLE_VIEW_STATE = {
	wrappedColumns: ["organisations"],
};

export function PeopleDirectory({
	people: providedPeople,
	customFields: externalCustomFields,
	customFieldValues: externalCustomFieldValues,
	enableRemoteViews = true,
}: PeopleDirectoryProps = {}) {
	const navigate = useI18nNavigate();
	const peopleQuery = useCrmPeople(undefined, providedPeople === undefined);
	const rows = providedPeople ?? peopleQuery.data?.people ?? [];

	const openPerson = useCallback(
		(row: PersonDirectoryItem) =>
			navigate(`/staff/people/${encodeURIComponent(row.person_id)}`),
		[navigate],
	);

	const fieldsQuery = useCustomFields("person", {
		enabled: externalCustomFields === undefined,
	});
	const resolvedCustomFields = externalCustomFields ?? fieldsQuery.data ?? [];

	const entityIdToRowId = useMemo(() => {
		const map = new Map<string, string>();
		for (const row of rows) {
			const entityId = resolvePersonCustomFieldEntityId(row);
			if (entityId) {
				map.set(entityId, row.person_id);
			}
		}
		return map;
	}, [rows]);

	const uuidEntityIds = useMemo(
		() => [...entityIdToRowId.keys()],
		[entityIdToRowId],
	);

	const valuesQuery = useCustomFieldValues(
		"person",
		uuidEntityIds,
		externalCustomFieldValues === undefined &&
			resolvedCustomFields.length > 0 &&
			uuidEntityIds.length > 0,
	);

	const resolvedCustomFieldValues = useMemo<
		readonly CustomFieldValueRecord[]
	>(() => {
		const source = externalCustomFieldValues ?? valuesQuery.data ?? [];
		return source.map((record) => {
			const mappedRowId = entityIdToRowId.get(record.entity_id);
			if (mappedRowId && mappedRowId !== record.entity_id) {
				return { ...record, entity_id: mappedRowId };
			}
			return record;
		});
	}, [externalCustomFieldValues, valuesQuery.data, entityIdToRowId]);

	const stats = useMemo<StatStripItem[]>(() => {
		let appUsersCount = 0;
		let crmContactsCount = 0;
		let certifiedCount = 0;
		let openTicketsCount = 0;

		for (const person of rows) {
			if (person.kind === "crm_contact") {
				crmContactsCount += 1;
			} else {
				appUsersCount += 1;
			}
			if (person.active_certifications_count > 0) {
				certifiedCount += 1;
			}
			if (person.open_tickets_count > 0) {
				openTicketsCount += 1;
			}
		}

		return [
			{
				id: "total-people",
				label: t`Total people`,
				value: rows.length.toLocaleString("en-GB"),
			},
			{
				id: "registered-app-users",
				label: t`Registered app users`,
				tone: "primary",
				value: appUsersCount.toLocaleString("en-GB"),
			},
			{
				id: "crm-only-contacts",
				label: t`CRM-only contacts`,
				value: crmContactsCount.toLocaleString("en-GB"),
			},
			{
				id: "certified-practitioners",
				label: t`Certified hosts`,
				tone: certifiedCount > 0 ? "positive" : "default",
				value: certifiedCount.toLocaleString("en-GB"),
			},
			{
				id: "with-open-tickets",
				label: t`With open tickets`,
				tone: openTicketsCount > 0 ? "danger" : "default",
				value: openTicketsCount.toLocaleString("en-GB"),
			},
		];
	}, [rows]);

	const presets = useMemo<readonly SavedViewPreset[]>(() => {
		const appUsers = rows.filter((row) => row.kind === "app_user").length;
		const crmContacts = rows.filter((row) => row.kind === "crm_contact").length;
		const certified = rows.filter(
			(row) => row.active_certifications_count > 0,
		).length;
		const multiOrg = rows.filter((row) => row.organisations.length > 1).length;
		const openTickets = rows.filter((row) => row.open_tickets_count > 0).length;

		return [
			{
				badgeCount: rows.length,
				id: "all",
				name: t`All people`,
			},
			{
				badgeCount: appUsers,
				filters: [{ field: "kind", operator: "eq", value: "app_user" }],
				id: "app-users",
				name: t`App users`,
			},
			{
				badgeCount: crmContacts,
				filters: [{ field: "kind", operator: "eq", value: "crm_contact" }],
				id: "crm-contacts",
				name: t`CRM contacts`,
			},
			{
				badgeCount: certified,
				filters: [
					{
						field: "active_certifications_count",
						operator: "gt",
						value: 0,
					},
				],
				id: "certified-practitioners",
				name: t`Certified hosts`,
			},
			{
				badgeCount: multiOrg,
				filters: [{ field: "organisations_count", operator: "gt", value: 1 }],
				id: "multi-org",
				name: t`Multi-org stakeholders`,
			},
			{
				badgeCount: openTickets,
				filters: [{ field: "open_tickets_count", operator: "gt", value: 0 }],
				id: "open-tickets",
				name: t`Open tickets`,
			},
		];
	}, [rows]);

	const quickFilters = useMemo<readonly QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{
						field: "signed_documents_count",
						operator: "gt",
						value: 0,
					},
				],
				id: "has-signed-docs",
				label: t`Has signed docs`,
			},
			{
				clauses: [
					{
						field: "organisations_count",
						operator: "eq",
						value: 0,
					},
				],
				id: "no-organisation",
				label: t`No organisation`,
			},
			{
				clauses: [
					{
						field: "created_at",
						operator: "in_last_days",
						value: 30,
					},
				],
				id: "recent-30d",
				label: t`Seen in last 30 days`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<PersonDirectoryItem>[]>(
		() => [
			{
				accessor: (row) => row.display_name || row.email,
				aggregation: { kind: "count" },
				id: "display_name",
				isPrimary: true,
				kind: "text",
				label: t`Person`,
				minWidth: 200,
				width: 240,
			},
			{
				accessor: (row) => row.email,
				id: "email",
				kind: "email",
				label: t`Email`,
				minWidth: 160,
				width: 200,
			},
			{
				accessor: (row) => row.kind,
				groupable: true,
				id: "kind",
				kind: "select",
				label: t`Type`,
				minWidth: 118,
				options: [
					{ color: "primary", label: t`App user`, value: "app_user" },
					{ color: "gray", label: t`CRM contact`, value: "crm_contact" },
				],
				width: 132,
			},
			{
				accessor: (row) =>
					row.organisations
						.map((org) => `${org.org_name} (${formatRoleLabel(org.role)})`)
						.join(", "),
				id: "organisations",
				kind: "text",
				label: t`Organisations & roles`,
				minWidth: 220,
				render: (row) => {
					if (row.organisations.length === 0) {
						return (
							<Text size="xs" c="dimmed">
								<Trans>Unplaced</Trans>
							</Text>
						);
					}
					return (
						<Group gap={4} wrap="nowrap" style={{ overflow: "hidden" }}>
							{row.organisations.map((org) => (
								<SelectPill
									key={`${org.org_id}-${org.role}`}
									color={roleBadgeColor(org.role)}
									label={`${org.org_name} · ${formatRoleLabel(org.role)}`}
								/>
							))}
						</Group>
					);
				},
				width: 310,
			},
			{
				accessor: (row) => row.organisations.length,
				align: "right",
				defaultHidden: true,
				id: "organisations_count",
				kind: "number",
				label: t`Organisations count`,
				minWidth: 92,
				width: 110,
			},
			{
				accessor: (row) => row.active_certifications_count,
				aggregation: { kind: "sum" },
				align: "right",
				id: "active_certifications_count",
				kind: "number",
				label: t`Certificates`,
				minWidth: 120,
				render: (row) =>
					row.active_certifications_count > 0 ? (
						<Group gap="xs" justify="flex-end" wrap="nowrap">
							<Badge color="green" size="xs">
								<Group gap="xs" wrap="nowrap">
									<Certificate size={16} weight="light" aria-hidden="true" />
									<span>
										<Trans>Certified ({row.active_certifications_count})</Trans>
									</span>
								</Group>
							</Badge>
						</Group>
					) : (
						<Text size="xs" c="dimmed" style={TABULAR}>
							<Trans>None</Trans>
						</Text>
					),
				width: 140,
			},
			{
				accessor: (row) => row.signed_documents_count,
				aggregation: { kind: "sum" },
				align: "right",
				id: "signed_documents_count",
				kind: "number",
				label: t`Signed docs`,
				minWidth: 108,
				width: 120,
			},
			{
				accessor: (row) => row.open_tickets_count,
				aggregation: { kind: "sum" },
				align: "right",
				id: "open_tickets_count",
				kind: "number",
				label: t`Open tickets`,
				minWidth: 116,
				render: (row) =>
					row.open_tickets_count > 0 ? (
						<Group gap="xs" justify="flex-end" wrap="nowrap">
							<Badge color="red" size="xs">
								<Group gap="xs" wrap="nowrap">
									<Ticket size={16} weight="light" aria-hidden="true" />
									<span>
										<Trans>{row.open_tickets_count} open</Trans>
									</span>
								</Group>
							</Badge>
						</Group>
					) : (
						<Text size="xs" c="dimmed" style={TABULAR}>
							0
						</Text>
					),
				width: 132,
			},
			{
				accessor: (row) => row.created_at ?? "",
				id: "created_at",
				kind: "date",
				label: t`First seen`,
				minWidth: 104,
				render: (row) => (
					<Text size="xs" c="dimmed" style={TABULAR}>
						{formatShortDate(row.created_at)}
					</Text>
				),
				width: 120,
			},
		],
		[],
	);

	const recordsFormatted = rows.length.toLocaleString("en-GB");

	return (
		<Stack gap="lg" data-testid="people-directory">
			<StaffPageHeader
				title={t`People`}
				badge={
					<Badge color="gray" size="xs" variant="outline">
						<Group gap="xs" wrap="nowrap">
							<Users size={16} weight="light" aria-hidden="true" />
							<span>
								<Trans>{recordsFormatted} records</Trans>
							</span>
						</Group>
					</Badge>
				}
				description={t`Unified directory of registered dembrane users, data room stakeholders, certified hosts, and support requesters.`}
			/>

			<StatStrip items={stats} ariaLabel={t`People directory metrics`} />

			{peopleQuery.isError && providedPeople === undefined ? (
				<Alert color="red">
					<Trans>Could not load people directory.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="person"
				rows={rows}
				columns={columns}
				getRowId={(row) => row.person_id}
				presets={presets}
				quickFilters={quickFilters}
				defaultState={DEFAULT_PEOPLE_VIEW_STATE}
				enableRemoteViews={enableRemoteViews}
				enableCustomFields
				customFields={resolvedCustomFields}
				customFieldValues={resolvedCustomFieldValues}
				enableCsvExport
				csvFilename="people"
				searchPlaceholder={t`Search name, email, organisation, or role...`}
				isLoading={peopleQuery.isLoading && providedPeople === undefined}
				emptyTitle={t`No people found`}
				emptyDescription={t`People appear here as users register or are added to organisation data rooms.`}
				onOpenPeek={openPerson}
				onOpenFull={openPerson}
			/>
		</Stack>
	);
}
