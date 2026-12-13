import { t } from "@lingui/core/macro";
import { Stack, Text } from "@mantine/core";
import { useMemo } from "react";
import { StaffPageHeader } from "@/features/staff/shell";
import {
	type SupportMacro,
	useSupportMacros,
} from "@/features/staff/support-enhancements";
import {
	DateCell,
	EmptyCell,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";

export interface CannedRepliesObjectPageProps {
	readonly embedded?: boolean;
}

export function CannedRepliesObjectPage({
	embedded = false,
}: CannedRepliesObjectPageProps) {
	const macros = useSupportMacros();
	const rows = macros.data ?? [];

	const columns = useMemo<readonly StaffColumnDef<SupportMacro>[]>(
		() => [
			{
				accessor: (m) => m.title,
				id: "title",
				isPrimary: true,
				kind: "text",
				label: t`Title`,
				minWidth: 160,
				sortable: true,
				width: 220,
			},
			{
				accessor: (m) => m.shortcut,
				id: "shortcut",
				kind: "text",
				label: t`Shortcut`,
				render: (m) => (
					<Text size="xs" ff="monospace" style={{ whiteSpace: "nowrap" }}>
						/{m.shortcut}
					</Text>
				),
				sortable: true,
				width: 140,
			},
			{
				accessor: (m) => m.visibility,
				groupable: true,
				id: "visibility",
				kind: "select",
				label: t`Sent as`,
				options: [
					{ color: "primary", label: t`Reply`, value: "public" },
					{ color: "gray", label: t`Internal note`, value: "internal_note" },
				],
				width: 140,
			},
			{
				accessor: (m) => m.body,
				id: "body",
				kind: "text",
				label: t`Text`,
				minWidth: 200,
				render: (m) => (
					<Text size="sm" truncate>
						{m.body}
					</Text>
				),
				width: 320,
			},
			{
				accessor: (m) => m.set_status,
				groupable: true,
				id: "set_status",
				kind: "text",
				label: t`Sets status`,
				render: (m) =>
					m.set_status ? (
						<Text size="sm" truncate>
							{m.set_status}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 130,
			},
			{
				accessor: (m) => m.updated_at ?? null,
				id: "updated_at",
				kind: "date",
				label: t`Updated`,
				render: (m) => <DateCell value={m.updated_at ?? null} />,
				sortable: true,
				width: 130,
			},
		],
		[],
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Canned replies`}
					description={t`Saved replies staff insert into a ticket with a shortcut.`}
				/>
			) : null}
			<StaffDataView
				objectKey="support_macro"
				rows={rows}
				columns={columns}
				getRowId={(m) => m.id}
				enableRemoteViews={false}
				enableCsvExport
				csvFilename="canned-replies"
				searchPlaceholder={t`Search by title, shortcut, or text`}
				isLoading={macros.isLoading}
				emptyTitle={t`No canned replies yet`}
				emptyDescription={t`Type / in a ticket reply to create one.`}
			/>
		</Stack>
	);
}
