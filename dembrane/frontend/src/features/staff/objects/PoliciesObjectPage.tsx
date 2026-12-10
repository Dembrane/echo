import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Badge, Stack, Text } from "@mantine/core";
import { useMemo } from "react";
import { useStaffRoster } from "@/features/staff/governance/api";
import { StaffPageHeader } from "@/features/staff/shell";
import {
	type SavedViewPreset,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { getPolicyDescription, getPolicyDomain } from "./policyMeta";

export interface PoliciesObjectPageProps {
	readonly embedded?: boolean;
}

interface PolicyObjectRow {
	id: string;
	policy: string;
	domain: string;
	description: string;
	principalsCount: number;
	grantMode: string;
}

const DOMAIN_OPTIONS: SelectOption[] = [
	{ color: "primary", label: "Accounts & CRM", value: "Accounts & CRM" },
	{ color: "primary", label: "Automations", value: "Automations" },
	{ color: "limeYellow", label: "Billing", value: "Billing" },
	{ color: "green", label: "Communications", value: "Communications" },
	{ color: "gray", label: "Content", value: "Content" },
	{ color: "red", label: "Governance & trust", value: "Governance & trust" },
	{ color: "primary", label: "Support", value: "Support" },
	{ color: "gray", label: "General", value: "General" },
];

export function PoliciesObjectPage({
	embedded = false,
}: PoliciesObjectPageProps) {
	const rosterQuery = useStaffRoster();

	const rows = useMemo<PolicyObjectRow[]>(() => {
		const principals = rosterQuery.data?.staff_principals ?? [];
		const policySet = new Set<string>(
			rosterQuery.data?.available_policies ?? [],
		);
		for (const principal of principals) {
			for (const p of principal.policies) {
				policySet.add(p);
			}
		}

		return Array.from(policySet)
			.sort()
			.map((policy) => {
				const count = principals.filter((p) =>
					p.policies.includes(policy),
				).length;
				return {
					description: getPolicyDescription(policy),
					domain: getPolicyDomain(policy),
					grantMode: "CLI / Access",
					id: policy,
					policy,
					principalsCount: count,
				};
			});
	}, [rosterQuery.data]);

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [{ field: "principalsCount", operator: "gt", value: 0 }],
				id: "assigned",
				name: t`Assigned`,
			},
			{
				filters: [
					{ field: "domain", operator: "eq", value: "Governance & trust" },
				],
				id: "governance",
				name: t`Governance & trust`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<PolicyObjectRow>[]>(
		() => [
			{
				accessor: (row) => row.policy,
				id: "policy",
				isPrimary: true,
				kind: "text",
				label: t`Policy token`,
				minWidth: 200,
				render: (row) => (
					<Badge
						size="sm"
						color="gray"
						variant="outline"
						style={{
							flexShrink: 0,
							fontFamily: "var(--mantine-font-family-monospace)",
							whiteSpace: "nowrap",
						}}
					>
						{row.policy}
					</Badge>
				),
				width: 220,
			},
			{
				accessor: (row) => row.domain,
				groupable: true,
				id: "domain",
				kind: "select",
				label: t`Domain`,
				options: DOMAIN_OPTIONS,
				render: (row) => (
					<Text size="sm" truncate>
						{row.domain}
					</Text>
				),
				width: 170,
			},
			{
				accessor: (row) => row.description,
				id: "description",
				kind: "text",
				label: t`Description`,
				minWidth: 260,
				render: (row) => (
					<Text size="sm" c="dimmed" truncate>
						{row.description}
					</Text>
				),
				width: 380,
			},
			{
				accessor: (row) => row.principalsCount,
				align: "right",
				id: "principalsCount",
				kind: "number",
				label: t`Principals`,
				render: (row) => (
					<Text size="sm" style={{ fontVariantNumeric: "tabular-nums" }}>
						{row.principalsCount}
					</Text>
				),
				width: 110,
			},
			{
				accessor: (row) => row.grantMode,
				groupable: true,
				id: "grantMode",
				kind: "select",
				label: t`Grant mode`,
				options: [
					{ color: "gray", label: "CLI / Access", value: "CLI / Access" },
				],
				render: (row) => (
					<Badge
						size="sm"
						color="gray"
						variant="outline"
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
					>
						{row.grantMode}
					</Badge>
				),
				width: 130,
			},
		],
		[],
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Policies`}
					description={t`Named staff permission tokens enforced across the dembrane API and staff console.`}
				/>
			) : null}

			{rosterQuery.isError ? (
				<Alert color="red" variant="outline">
					<Trans>Could not load staff policies.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="staff_policy"
				urlNamespace={embedded ? "staff_policies" : undefined}
				rows={rows}
				columns={columns}
				getRowId={(row) => row.id}
				presets={presets}
				enableRemoteViews
				enableCustomFields
				isLoading={rosterQuery.isLoading}
				searchPlaceholder={t`Search policies by token, domain, or description`}
				csvFilename="staff-policies.csv"
				emptyTitle={t`No policies found`}
				emptyDescription={t`Named staff permission policies will appear here once configured.`}
			/>
		</Stack>
	);
}
