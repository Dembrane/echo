import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Anchor,
	Button,
	Group,
	Stack,
	Text,
} from "@mantine/core";
import { ArrowSquareOut, Phone } from "@phosphor-icons/react";
import { type CSSProperties, useCallback, useMemo, useState } from "react";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	EmptyCell,
	type SavedViewPreset,
	SelectPill,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import {
	isValidHttpsUrl,
	type StaffMemberRecord,
	toTelHref,
	useStaffMembers,
} from "./api";
import { StaffMemberDrawer } from "./StaffMemberDrawer";

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

export interface StaffMembersPageProps {
	readonly staffMembers?: readonly StaffMemberRecord[];
	readonly enableRemoteViews?: boolean;
}

export function StaffMembersPage({
	staffMembers: providedMembers,
	enableRemoteViews = true,
}: StaffMembersPageProps = {}) {
	const permissions = useStaffPermissions();
	const canEditAll = permissions.write("staff:accounts", "staff:grant");
	const ownProfile = permissions.canEditOwnProfile
		? permissions.viewerId
		: undefined;
	const query = useStaffMembers(providedMembers === undefined);
	const rows = providedMembers ?? query.data?.staff_members ?? [];

	const [selectedId, setSelectedId] = useState<string | null>(null);

	const openMember = useCallback((member: StaffMemberRecord) => {
		setSelectedId(member.app_user_id);
	}, []);

	const stats = useMemo<StatStripItem[]>(() => {
		const total = rows.length;
		let withCal = 0;
		let withPhone = 0;
		let activeManagers = 0;

		for (const member of rows) {
			if (isValidHttpsUrl(member.cal_booking_url)) withCal += 1;
			if (member.phone_number?.trim()) withPhone += 1;
			if (member.active_account_manager) activeManagers += 1;
		}

		return [
			{
				id: "total-staff",
				label: t`Total staff`,
				value: total,
			},
			{
				id: "with-cal",
				label: t`With cal.com link`,
				tone: withCal > 0 ? "positive" : "default",
				value: withCal,
			},
			{
				id: "with-phone",
				label: t`With phone number`,
				value: withPhone,
			},
			{
				id: "active-managers",
				label: t`Active account managers`,
				tone: activeManagers > 0 ? "primary" : "default",
				value: activeManagers,
			},
		];
	}, [rows]);

	const presets = useMemo<readonly SavedViewPreset[]>(() => {
		const accountManagersCount = rows.filter(
			(member) => member.active_account_manager,
		).length;
		const missingBookingCount = rows.filter(
			(member) => !isValidHttpsUrl(member.cal_booking_url),
		).length;

		return [
			{
				badgeCount: rows.length,
				id: "all",
				name: t`All`,
			},
			{
				badgeCount: accountManagersCount,
				filters: [
					{
						field: "active_account_manager",
						operator: "eq",
						value: true,
					},
				],
				id: "account_managers",
				name: t`Account managers`,
			},
			{
				badgeCount: missingBookingCount,
				filters: [
					{
						field: "cal_status",
						operator: "eq",
						value: "missing",
					},
				],
				id: "missing_booking",
				name: t`Missing booking link`,
			},
		];
	}, [rows]);

	const columns = useMemo<readonly StaffColumnDef<StaffMemberRecord>[]>(
		() => [
			{
				accessor: (member) => member.display_name,
				aggregation: { kind: "count" },
				id: "display_name",
				isPrimary: true,
				kind: "text",
				label: t`Name`,
				minWidth: 140,
				sortable: true,
				width: 172,
			},
			{
				accessor: (member) => member.email,
				id: "email",
				kind: "email",
				label: t`Email`,
				minWidth: 160,
				width: 196,
			},
			{
				accessor: (member) => member.job_title ?? "",
				id: "job_title",
				kind: "text",
				label: t`Role`,
				minWidth: 130,
				width: 172,
			},
			{
				accessor: (member) => member.phone_number?.trim() ?? "",
				id: "phone_number",
				kind: "text",
				label: t`Phone`,
				minWidth: 148,
				render: (member) => {
					const phone = member.phone_number?.trim() ?? "";
					if (!phone) return <EmptyCell />;
					return (
						<Anchor href={toTelHref(phone)} size="sm" style={TABULAR}>
							<Group gap={4} wrap="nowrap">
								<Phone size={16} weight="light" aria-hidden="true" />
								<span>{phone}</span>
							</Group>
						</Anchor>
					);
				},
				width: 158,
			},
			{
				accessor: (member) =>
					isValidHttpsUrl(member.cal_booking_url) ? "connected" : "missing",
				groupable: true,
				id: "cal_status",
				kind: "select",
				label: t`Cal.com`,
				minWidth: 128,
				options: [
					{ color: "green", label: t`Connected`, value: "connected" },
					{ color: "gray", label: t`Not set`, value: "missing" },
				],
				render: (member) => {
					const hasValidCal = isValidHttpsUrl(member.cal_booking_url);
					if (!hasValidCal || !member.cal_booking_url) {
						return (
							<Text size="xs" c="dimmed">
								<Trans>Not set</Trans>
							</Text>
						);
					}
					return (
						<Group gap="xs" wrap="nowrap">
							<SelectPill color="green" label={t`Connected`} />
							<ActionIcon
								component="a"
								href={member.cal_booking_url}
								target="_blank"
								rel="noopener noreferrer"
								size="sm"
								variant="subtle"
								color="gray"
								aria-label={t`Open cal.com link for ${member.display_name}`}
							>
								<ArrowSquareOut size={16} weight="light" />
							</ActionIcon>
						</Group>
					);
				},
				width: 136,
			},
			{
				accessor: (member) =>
					isValidHttpsUrl(member.cal_booking_url)
						? (member.cal_booking_url ?? "")
						: "",
				defaultHidden: true,
				id: "cal_booking_url",
				kind: "url",
				label: t`Booking URL`,
				minWidth: 180,
				width: 220,
			},
			{
				accessor: (member) => member.active_account_manager,
				defaultHidden: true,
				groupable: true,
				id: "active_account_manager",
				kind: "boolean",
				label: t`Account manager`,
				minWidth: 140,
				width: 152,
			},
			{
				accessor: (member) => member.managed_orgs.length,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				id: "managed_orgs_count",
				kind: "number",
				label: t`Managed orgs`,
				minWidth: 120,
				width: 152,
			},
			{
				accessor: () => "",
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 112,
				render: (member) => (
					<Button
						size="xs"
						variant="subtle"
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						onClick={() => openMember(member)}
					>
						{canEditAll ||
						(ownProfile && ownProfile === member.directus_user_id) ? (
							<Trans>Edit</Trans>
						) : (
							<Trans>View</Trans>
						)}
					</Button>
				),
				resizable: false,
				sortable: false,
				width: 112,
			},
		],
		[openMember, canEditAll, ownProfile],
	);

	const selectedIndex = useMemo(
		() => rows.findIndex((member) => member.app_user_id === selectedId),
		[rows, selectedId],
	);
	const selectedMember = selectedIndex >= 0 ? rows[selectedIndex] : null;

	return (
		<Stack gap="lg" style={{ maxWidth: "100%", minWidth: 0 }}>
			<StaffPageHeader
				navId="staff-members"
				title={t`Staff`}
				description={t`Staff directory with direct phone numbers and cal.com booking links used in customer sales data rooms.`}
			/>

			<StatStrip items={stats} ariaLabel={t`Staff directory summary`} />

			{providedMembers === undefined && query.isError && (
				<Alert color="red">
					<Trans>Could not load staff directory. Try again.</Trans>
				</Alert>
			)}

			<StaffDataView
				objectKey="staff_member"
				rows={rows}
				columns={
					permissions.read("staff:accounts")
						? columns
						: columns.filter((column) => column.id !== "managed_orgs_count")
				}
				getRowId={(member) => member.app_user_id}
				presets={presets}
				enableRemoteViews={enableRemoteViews}
				enableCsvExport
				csvFilename="staff-members"
				searchPlaceholder={t`Search by name, email, or job title`}
				isLoading={providedMembers === undefined && query.isLoading}
				emptyTitle={t`No staff members found`}
				emptyDescription={t`Staff members with access to dembrane will appear here.`}
				onRowClick={openMember}
				onOpenPeek={openMember}
			/>

			<StaffMemberDrawer
				member={selectedMember}
				opened={selectedMember !== null}
				onClose={() => setSelectedId(null)}
				hasPrevious={selectedIndex > 0}
				hasNext={selectedIndex >= 0 && selectedIndex < rows.length - 1}
				onPrevious={
					selectedIndex > 0
						? () => setSelectedId(rows[selectedIndex - 1].app_user_id)
						: undefined
				}
				onNext={
					selectedIndex >= 0 && selectedIndex < rows.length - 1
						? () => setSelectedId(rows[selectedIndex + 1].app_user_id)
						: undefined
				}
			/>
		</Stack>
	);
}
