import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Stack } from "@mantine/core";
import { useMemo } from "react";
import {
	type AccessMatrixGrant,
	useAccessMatrix,
} from "@/features/staff/access-matrix/api";
import { StaffPageHeader } from "@/features/staff/shell";
import { STAFF_JUNCTIONS } from "@/features/staff/shell/workflowTables";
import {
	DateCell,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";

interface GrantRow extends AccessMatrixGrant {
	id: string;
	holder: string;
	email: string;
	policy: string;
}

export function PolicyGrantsObjectPage() {
	const matrix = useAccessMatrix();
	const rows = useMemo<GrantRow[]>(() => {
		const { policies = [], principals = [] } = matrix.data ?? {};
		return principals.flatMap((person) =>
			policies.flatMap(({ policy }) => {
				const grant = person.grants[policy];
				if (!grant?.granted || !grant.access) return [];
				return [
					{
						...grant,
						email: person.email,
						holder: person.display_name || person.email,
						id: `${person.app_user_id}:${policy}`,
						policy,
					},
				];
			}),
		);
	}, [matrix.data]);

	const columns = useMemo<StaffColumnDef<GrantRow>[]>(
		() => [
			{
				accessor: (row) => row.holder,
				groupable: true,
				id: "holder",
				isPrimary: true,
				kind: "text",
				label: t`Staff member`,
				width: 180,
			},
			{
				accessor: (row) => row.policy,
				groupable: true,
				id: "policy",
				kind: "text",
				label: t`Policy`,
				width: 235,
			},
			{
				accessor: (row) => row.access,
				groupable: true,
				id: "access",
				kind: "select",
				label: t`Access`,
				options: [
					{ color: "gray", label: t`Read`, value: "read" },
					{ color: "primary", label: t`Write`, value: "write" },
				],
				width: 110,
			},
			{
				accessor: (row) => row.granted_by_email,
				id: "granted_by_email",
				kind: "text",
				label: t`Granted by`,
				width: 220,
			},
			{
				accessor: (row) => row.granted_at,
				id: "granted_at",
				kind: "date",
				label: t`Granted`,
				render: (row) => <DateCell value={row.granted_at} />,
				width: 145,
			},
			{
				accessor: (row) => row.expires_at,
				deadline: true,
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
				render: (row) =>
					row.expires_at ? (
						<DateCell value={row.expires_at} deadline />
					) : (
						t`No expiry`
					),
				width: 145,
			},
			{
				accessor: (row) => row.reason,
				id: "reason",
				kind: "text",
				label: t`Reason`,
				width: 240,
			},
			{
				accessor: (row) => row.email,
				id: "email",
				kind: "text",
				label: t`Staff email`,
				width: 220,
			},
		],
		[],
	);
	return (
		<Stack gap="lg">
			<StaffPageHeader
				title={t`Grants`}
				description={t`Each row links a staff member to a policy they currently hold. Change permissions in Access.`}
			/>
			{matrix.isError ? (
				<Alert color="red">
					<Trans>Could not load active grants.</Trans>
				</Alert>
			) : (
				<StaffDataView
					objectKey={STAFF_JUNCTIONS["policy-grants"].key}
					rows={rows}
					columns={columns}
					getRowId={(row) => row.id}
					enableRemoteViews={false}
					enableCustomFields={false}
					enableCsvExport={false}
					isLoading={matrix.isLoading}
					searchPlaceholder={t`Search by staff member or policy`}
					emptyTitle={t`No active grants`}
				/>
			)}
		</Stack>
	);
}
