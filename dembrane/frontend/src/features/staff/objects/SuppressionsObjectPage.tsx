import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Stack, Text } from "@mantine/core";
import { UploadSimple } from "@phosphor-icons/react";
import { type ReactNode, useMemo, useState } from "react";
import {
	type EmailSuppressionDto,
	useSuppressions,
} from "@/features/staff/communications/api";
import { BrevoImportModal } from "@/features/staff/communications/BrevoImportModal";
import {
	SuppressionReasonBadge,
	truncateHash,
} from "@/features/staff/communications/labels";
import { StaffPageHeader } from "@/features/staff/shell";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	DateCell,
	EmptyCell,
	type SavedViewPreset,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";

export interface SuppressionsObjectPageProps {
	readonly embedded?: boolean;
	readonly onOpenBrevoImport?: () => void;
	readonly primaryAction?: ReactNode;
}

const REASON_OPTIONS: SelectOption[] = [
	{ color: "red", label: "Unsubscribed all", value: "unsubscribe_all" },
	{ color: "red", label: "Hard bounce", value: "hard_bounce" },
	{ color: "red", label: "Complaint", value: "complaint" },
	{ color: "gray", label: "Erasure", value: "erasure" },
	{ color: "gray", label: "Staff suppressed", value: "admin" },
];

interface SuppressionRow extends EmailSuppressionDto {
	reference: string;
}

export function SuppressionsObjectPage({
	embedded = false,
	onOpenBrevoImport,
	primaryAction,
}: SuppressionsObjectPageProps) {
	const [brevoModalOpen, setBrevoModalOpen] = useState(false);
	const suppressionsQuery = useSuppressions("");
	const suppressions = useMemo<SuppressionRow[]>(
		() =>
			(suppressionsQuery.data?.suppressions ?? []).map((row, index) => ({
				...row,
				reference: t`Suppressed #${index + 1}`,
			})),
		[suppressionsQuery.data?.suppressions],
	);

	const handleOpenImport = () => {
		if (onOpenBrevoImport) {
			onOpenBrevoImport();
			return;
		}
		setBrevoModalOpen(true);
	};

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [{ field: "reason", operator: "eq", value: "hard_bounce" }],
				id: "hard_bounce",
				name: t`Hard bounce`,
			},
			{
				filters: [
					{ field: "reason", operator: "eq", value: "unsubscribe_all" },
				],
				id: "unsubscribe_all",
				name: t`Unsubscribed all`,
			},
			{
				filters: [{ field: "reason", operator: "eq", value: "complaint" }],
				id: "complaint",
				name: t`Complaint`,
			},
			{
				filters: [{ field: "reason", operator: "eq", value: "erasure" }],
				id: "erasure",
				name: t`Erasure`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<SuppressionRow>[]>(
		() => [
			{
				accessor: (row) => row.reference,
				id: "reference",
				isPrimary: true,
				kind: "text",
				label: t`Reference`,
				minWidth: 140,
				render: (row) => (
					<Text size="sm" truncate>
						{row.reference}
					</Text>
				),
				width: 160,
			},
			{
				accessor: (row) => row.reason,
				groupable: true,
				id: "reason",
				kind: "select",
				label: t`Reason`,
				options: REASON_OPTIONS,
				render: (row) => <SuppressionReasonBadge reason={row.reason} />,
				width: 160,
			},
			{
				accessor: (row) => row.provider,
				groupable: true,
				id: "source",
				kind: "text",
				label: t`Source`,
				render: (row) =>
					row.provider ? (
						<Text size="sm" truncate>
							{row.provider}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 150,
			},
			{
				accessor: (row) => row.createdAt,
				id: "createdAt",
				kind: "date",
				label: t`Created`,
				render: (row) => <DateCell value={row.createdAt} />,
				width: 140,
			},
			{
				accessor: (row) => row.emailHash,
				defaultHidden: true,
				id: "emailHash",
				kind: "text",
				label: t`Email hash`,
				minWidth: 200,
				render: (row) => (
					<Text size="xs" ff="monospace" truncate>
						{truncateHash(row.emailHash)}
					</Text>
				),
				width: 240,
			},
			{
				accessor: (row) => row.diagnostic,
				defaultHidden: true,
				id: "diagnostic",
				kind: "text",
				label: t`Diagnostic`,
				render: (row) =>
					row.diagnostic ? (
						<Text size="xs" c="dimmed" truncate>
							{row.diagnostic}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 220,
			},
		],
		[],
	);

	const { write: canImport } = useStaffGrant("staff:communications_send");
	const importCta = !canImport ? undefined : primaryAction !== undefined ? (
		primaryAction
	) : (
		<Button
			size="sm"
			variant="filled"
			leftSection={<UploadSimple size={16} weight="light" />}
			onClick={handleOpenImport}
		>
			<Trans>Import Brevo CSV</Trans>
		</Button>
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Suppressions`}
					description={t`Privacy-preserving email suppression records for bounces, complaints, erasures, and unsubscribes.`}
					primaryAction={importCta}
				/>
			) : null}

			{suppressionsQuery.isError ? (
				<Alert color="red" variant="outline">
					<Trans>Could not load email suppressions.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="email_suppression"
				urlNamespace={embedded ? "email_suppressions" : undefined}
				rows={suppressions}
				columns={columns}
				getRowId={(row) => row.emailHash}
				presets={presets}
				enableRemoteViews
				enableCustomFields
				isLoading={suppressionsQuery.isLoading}
				primaryAction={embedded ? (importCta ?? undefined) : undefined}
				searchPlaceholder={t`Search suppressions by reference, reason, or source`}
				csvFilename="email-suppressions.csv"
				emptyTitle={t`No suppressions recorded`}
				emptyDescription={t`Suppressed addresses appear here automatically or after importing a Brevo CSV.`}
			/>

			{canImport && !onOpenBrevoImport ? (
				<BrevoImportModal
					opened={brevoModalOpen}
					onClose={() => setBrevoModalOpen(false)}
				/>
			) : null}
		</Stack>
	);
}
