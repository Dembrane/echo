import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Stack, Text } from "@mantine/core";
import { Plus } from "@phosphor-icons/react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import {
	type EmailCampaignDto,
	useCampaigns,
} from "@/features/staff/communications/api";
import { CampaignComposerDrawer } from "@/features/staff/communications/CampaignComposerDrawer";
import {
	CampaignStatusBadge,
	MessageClassBadge,
	TopicBadge,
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

export interface CampaignsObjectPageProps {
	readonly embedded?: boolean;
	readonly onOpenCampaign?: (campaignId: string) => void;
	readonly onNewCampaign?: () => void;
	readonly primaryAction?: ReactNode;
}

const MESSAGE_CLASS_OPTIONS: SelectOption[] = [
	{ color: "primary", label: "Service", value: "service" },
	{ color: "green", label: "Product", value: "product" },
	{ color: "limeYellow", label: "Marketing", value: "marketing" },
];

const TOPIC_OPTIONS: SelectOption[] = [
	{ color: "primary", label: "Product updates", value: "product_updates" },
	{ color: "green", label: "Onboarding tips", value: "onboarding_tips" },
	{ color: "gray", label: "Usage reviews", value: "usage_reviews" },
	{
		color: "limeYellow",
		label: "Events and community",
		value: "events_and_community",
	},
];

const STATUS_OPTIONS: SelectOption[] = [
	{ color: "gray", label: "Draft", value: "draft" },
	{ color: "limeYellow", label: "Pending approval", value: "pending_approval" },
	{ color: "primary", label: "Approved", value: "approved" },
	{ color: "primary", label: "Scheduled", value: "scheduled" },
	{ color: "primary", label: "Sending", value: "sending" },
	{ color: "green", label: "Sent", value: "sent" },
	{ color: "gray", label: "Paused", value: "paused" },
	{ color: "red", label: "Cancelled", value: "cancelled" },
];

function primarySubject(campaign: EmailCampaignDto): string | null {
	return (
		campaign.subjectByLocale["en-US"] ??
		campaign.subjectByLocale["nl-NL"] ??
		null
	);
}

export function CampaignsObjectPage({
	embedded = false,
	onOpenCampaign,
	onNewCampaign,
	primaryAction,
}: CampaignsObjectPageProps) {
	const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);

	const campaignsQuery = useCampaigns({});
	const campaigns = campaignsQuery.data?.campaigns ?? [];

	const handleOpen = useCallback(
		(campaignId: string) => {
			if (onOpenCampaign) {
				onOpenCampaign(campaignId);
				return;
			}
			setActiveCampaignId(campaignId);
		},
		[onOpenCampaign],
	);

	const handleNew = () => {
		if (onNewCampaign) {
			onNewCampaign();
			return;
		}
		setActiveCampaignId("new");
	};

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [{ field: "status", operator: "eq", value: "draft" }],
				id: "drafts",
				name: t`Drafts`,
			},
			{
				filters: [
					{ field: "status", operator: "eq", value: "pending_approval" },
				],
				id: "pending_approval",
				name: t`Pending approval`,
			},
			{
				filters: [{ field: "status", operator: "eq", value: "sent" }],
				id: "sent",
				name: t`Sent`,
			},
		],
		[],
	);

	const { write: canDraft } = useStaffGrant("staff:announcements");
	const columns = useMemo<StaffColumnDef<EmailCampaignDto>[]>(
		() => [
			{
				accessor: (row) => row.title,
				id: "title",
				isPrimary: true,
				kind: "text",
				label: t`Title`,
				minWidth: 200,
				render: (row) => (
					<Text size="sm" truncate>
						{row.title}
					</Text>
				),
				width: 240,
			},
			{
				accessor: (row) => primarySubject(row),
				id: "subject",
				kind: "text",
				label: t`Subject`,
				minWidth: 200,
				render: (row) => {
					const subject = primarySubject(row);
					return subject ? (
						<Text size="sm" c="dimmed" truncate>
							{subject}
						</Text>
					) : (
						<EmptyCell />
					);
				},
				width: 240,
			},
			{
				accessor: (row) => row.messageClass,
				groupable: true,
				id: "messageClass",
				kind: "select",
				label: t`Class`,
				options: MESSAGE_CLASS_OPTIONS,
				render: (row) => <MessageClassBadge messageClass={row.messageClass} />,
				width: 110,
			},
			{
				accessor: (row) => row.topic,
				groupable: true,
				id: "topic",
				kind: "select",
				label: t`Topic`,
				options: TOPIC_OPTIONS,
				render: (row) => <TopicBadge topic={row.topic} />,
				width: 160,
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: STATUS_OPTIONS,
				render: (row) => <CampaignStatusBadge status={row.status} />,
				width: 150,
			},
			{
				accessor: (row) => row.recipientCount,
				align: "right",
				id: "recipientCount",
				kind: "number",
				label: t`Audience`,
				render: (row) => (
					<Text size="sm" style={{ fontVariantNumeric: "tabular-nums" }}>
						{row.recipientCount.toLocaleString()}
					</Text>
				),
				width: 100,
			},
			{
				accessor: (row) => row.sentCount,
				align: "right",
				id: "sentCount",
				kind: "number",
				label: t`Sent`,
				render: (row) => (
					<Text size="sm" style={{ fontVariantNumeric: "tabular-nums" }}>
						{row.sentCount.toLocaleString()}
					</Text>
				),
				width: 90,
			},
			{
				accessor: (row) => row.scheduledAt ?? row.completedAt,
				id: "scheduledAt",
				kind: "date",
				label: t`Scheduled`,
				render: (row) => (
					<DateCell value={row.scheduledAt ?? row.completedAt} />
				),
				width: 140,
			},
			{
				accessor: (row) => row.id,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 112,
				render: (row) => (
					<Button
						size="compact-xs"
						variant="subtle"
						onClick={(event) => {
							event.stopPropagation();
							handleOpen(row.id);
						}}
					>
						{canDraft &&
						["draft", "pending_approval", "approved"].includes(row.status)
							? t`Edit`
							: t`View`}
					</Button>
				),
				sortable: false,
				width: 112,
			},
		],
		[canDraft, handleOpen],
	);

	const resolvedPrimaryAction = !canDraft ? undefined : primaryAction !==
		undefined ? (
		primaryAction
	) : (
		<Button
			size="sm"
			variant="filled"
			leftSection={<Plus size={16} weight="light" />}
			onClick={handleNew}
		>
			<Trans>New campaign</Trans>
		</Button>
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Campaigns`}
					description={t`Announcement and lifecycle email campaigns with four-eyes approval and compliance guardrails.`}
					primaryAction={resolvedPrimaryAction}
				/>
			) : null}

			{campaignsQuery.isError ? (
				<Alert color="red" variant="outline">
					<Trans>Could not load email campaigns.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="campaign"
				urlNamespace={embedded ? "campaigns" : undefined}
				rows={campaigns}
				columns={columns}
				getRowId={(row) => row.id}
				presets={presets}
				enableRemoteViews
				enableCustomFields
				isLoading={campaignsQuery.isLoading}
				primaryAction={embedded ? resolvedPrimaryAction : undefined}
				onRowClick={(row) => handleOpen(row.id)}
				onOpenPeek={(row) => handleOpen(row.id)}
				openLabel={t`View`}
				searchPlaceholder={t`Search campaigns by title or subject`}
				csvFilename="campaigns.csv"
				emptyTitle={t`No campaigns yet`}
				emptyDescription={t`Create a new email campaign to start drafting an announcement.`}
			/>

			{!onOpenCampaign ? (
				<CampaignComposerDrawer
					campaignId={activeCampaignId}
					onClose={() => setActiveCampaignId(null)}
					onCreated={(created) => setActiveCampaignId(created.id)}
				/>
			) : null}
		</Stack>
	);
}
