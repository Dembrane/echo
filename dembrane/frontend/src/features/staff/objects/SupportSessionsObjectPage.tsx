import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text } from "@mantine/core";
import { useMemo } from "react";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import {
	type ActiveSupportSession,
	useRevokeSupportSession,
	useStaffRoster,
} from "@/features/staff/governance/api";
import { StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	DateCell,
	EmptyCell,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";

export interface SupportSessionsObjectPageProps {
	readonly embedded?: boolean;
}

type SessionStatus = "active" | "expired";

// The roster only returns open sessions; one past its expiry is waiting to be closed.
const sessionStatus = (s: ActiveSupportSession): SessionStatus =>
	s.expires_at && Date.parse(s.expires_at) <= Date.now() ? "expired" : "active";

export function SupportSessionsObjectPage({
	embedded = false,
}: SupportSessionsObjectPageProps) {
	const canRevoke = useStaffPermissions().write("staff:grant", "staff:audit");
	const roster = useStaffRoster();
	const revoke = useRevokeSupportSession();
	const rows = roster.data?.active_support_sessions ?? [];

	const columns = useMemo<readonly StaffColumnDef<ActiveSupportSession>[]>(
		() => [
			{
				accessor: (s) => s.staff_name ?? s.staff_email ?? "",
				groupable: true,
				id: "staff",
				isPrimary: true,
				kind: "text",
				label: t`Staff member`,
				minWidth: 140,
				sortable: true,
				width: 180,
			},
			{
				accessor: (s) => s.workspace_name,
				id: "workspace",
				kind: "text",
				label: t`Workspace`,
				minWidth: 160,
				sortable: true,
				width: 200,
			},
			{
				accessor: (s) => s.org_name ?? "",
				groupable: true,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				minWidth: 140,
				render: (s) =>
					s.org_name ? (
						<Text size="sm" truncate>
							{s.org_name}
						</Text>
					) : (
						<EmptyCell />
					),
				sortable: true,
				width: 180,
			},
			{
				accessor: (s) => s.mode,
				groupable: true,
				id: "mode",
				kind: "select",
				label: t`Mode`,
				options: [
					{ color: "gray", label: t`Read only`, value: "read_only" },
					{ color: "red", label: t`Read & write`, value: "read_write" },
				],
				width: 140,
			},
			{
				accessor: sessionStatus,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "green", label: t`Active`, value: "active" },
					{ color: "gray", label: t`Expired`, value: "expired" },
				],
				width: 120,
			},
			{
				accessor: (s) => s.expires_at,
				deadline: true,
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
				render: (s) => <DateCell value={s.expires_at} deadline />,
				sortable: true,
				width: 140,
			},
			{
				accessor: () => null,
				csvValue: () => null,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				render: (s) => (
					<Button
						variant="subtle"
						color="red"
						size="compact-sm"
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						loading={revoke.isPending && revoke.variables === s.id}
						onClick={(event) => {
							event.stopPropagation();
							revoke.mutate(s.id, {
								onError: (error) => notifyError(error),
								onSuccess: () =>
									toast.success(t`Ended the visit to ${s.workspace_name}.`),
							});
						}}
					>
						<Trans>End visit</Trans>
					</Button>
				),
				resizable: false,
				sortable: false,
				width: 130,
			},
		],
		[revoke],
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Support sessions`}
					description={t`Staff visits to customer workspaces that are open now.`}
				/>
			) : null}
			<StaffDataView
				objectKey="support_session"
				rows={rows}
				columns={
					canRevoke
						? columns
						: columns.filter((column) => column.id !== "actions")
				}
				getRowId={(s) => s.id}
				enableRemoteViews={false}
				enableCsvExport={false}
				searchPlaceholder={t`Search by staff member, workspace, or organisation`}
				isLoading={roster.isLoading}
				emptyTitle={t`No open support sessions`}
				emptyDescription={t`Staff visits to customer workspaces appear here while they last.`}
			/>
		</Stack>
	);
}
