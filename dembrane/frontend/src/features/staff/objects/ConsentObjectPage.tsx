import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Modal,
	Stack,
	Text,
	Title,
	Tooltip,
} from "@mantine/core";
import { FileText } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import {
	type ContactConsentSummary,
	type EmailConsentEventDto,
	useConsentEvents,
	useContacts,
} from "@/features/staff/communications/api";
import {
	ConsentActionBadge,
	legalBasisLabel,
	NO_TRUNCATE_BADGE_STYLES,
	SuppressionReasonBadge,
	TopicBadge,
	truncateHash,
	wordingVersionCopy,
} from "@/features/staff/communications/labels";
import { StaffPageHeader } from "@/features/staff/shell";
import {
	DateCell,
	EmailCell,
	EmptyCell,
	type SavedViewPreset,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";

export interface ConsentObjectPageProps {
	readonly embedded?: boolean;
	readonly includeEventsLedger?: boolean;
}

type TopicSubscriptionStatus = "subscribed" | "unsubscribed" | "unset";

interface ConsentContactRow extends ContactConsentSummary {
	suppression_status: string;
	updated_at: string | null;
}

const TOPIC_STATUS_OPTIONS: SelectOption[] = [
	{ color: "green", label: "Subscribed", value: "subscribed" },
	{ color: "red", label: "Unsubscribed", value: "unsubscribed" },
	{ color: "gray", label: "Unset", value: "unset" },
];

const SUPPRESSION_STATUS_OPTIONS: SelectOption[] = [
	{ color: "green", label: "Deliverable", value: "deliverable" },
	{ color: "red", label: "Unsubscribed all", value: "unsubscribe_all" },
	{ color: "red", label: "Hard bounce", value: "hard_bounce" },
	{ color: "red", label: "Complaint", value: "complaint" },
	{ color: "gray", label: "Erasure", value: "erasure" },
	{ color: "gray", label: "Staff suppressed", value: "admin" },
];

const CONSENT_ACTION_OPTIONS: SelectOption[] = [
	{ color: "green", label: "Opted in", value: "opt_in" },
	{ color: "red", label: "Opted out", value: "opt_out" },
	{ color: "primary", label: "Soft opt-in", value: "soft_opt_in" },
	{ color: "red", label: "Bounced", value: "bounce" },
	{ color: "red", label: "Complaint", value: "complaint" },
	{ color: "gray", label: "Staff suppressed", value: "admin_suppress" },
];

function latestTopicUpdatedAt(contact: ContactConsentSummary): string | null {
	let latestIso: string | null = null;
	let latestMs = -1;
	for (const topic of Object.values(contact.topics)) {
		if (!topic.updatedAt) continue;
		const ms = new Date(topic.updatedAt).getTime();
		if (!Number.isNaN(ms) && ms > latestMs) {
			latestMs = ms;
			latestIso = topic.updatedAt;
		}
	}
	return latestIso;
}

function TopicStatusBadge({ status }: { status: TopicSubscriptionStatus }) {
	if (status === "subscribed") {
		return (
			<Badge
				size="sm"
				color="green"
				variant="outline"
				styles={NO_TRUNCATE_BADGE_STYLES}
			>
				<Trans>Subscribed</Trans>
			</Badge>
		);
	}
	if (status === "unsubscribed") {
		return (
			<Badge
				size="sm"
				color="red"
				variant="outline"
				styles={NO_TRUNCATE_BADGE_STYLES}
			>
				<Trans>Unsubscribed</Trans>
			</Badge>
		);
	}
	return (
		<Text size="xs" c="dimmed">
			<Trans>Unset</Trans>
		</Text>
	);
}

export function ConsentObjectPage({
	embedded = false,
	includeEventsLedger = true,
}: ConsentObjectPageProps) {
	const [wordingModalVersion, setWordingModalVersion] = useState<string | null>(
		null,
	);

	const contactsQuery = useContacts({});
	const eventsQuery = useConsentEvents({});

	const contactRows = useMemo<ConsentContactRow[]>(() => {
		const list = contactsQuery.data?.contacts ?? [];
		return list.map((contact) => ({
			...contact,
			suppression_status:
				contact.suppressed && contact.suppressionReason
					? contact.suppressionReason
					: "deliverable",
			updated_at: latestTopicUpdatedAt(contact),
		}));
	}, [contactsQuery.data?.contacts]);

	const events = eventsQuery.data?.events ?? [];

	const contactPresets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [
					{ field: "suppression", operator: "eq", value: "deliverable" },
				],
				id: "deliverable",
				name: t`Deliverable`,
			},
			{
				filters: [
					{ field: "suppression", operator: "neq", value: "deliverable" },
				],
				id: "suppressed",
				name: t`Suppressed`,
			},
		],
		[],
	);

	const contactColumns = useMemo<StaffColumnDef<ConsentContactRow>[]>(
		() => [
			{
				accessor: (row) => row.email,
				id: "email",
				isPrimary: true,
				kind: "email",
				label: t`Email`,
				minWidth: 220,
				render: (row) => <EmailCell value={row.email} />,
				width: 240,
			},
			{
				accessor: (row) => row.suppression_status,
				groupable: true,
				id: "suppression",
				kind: "select",
				label: t`Suppression`,
				options: SUPPRESSION_STATUS_OPTIONS,
				render: (row) =>
					row.suppressed && row.suppressionReason ? (
						<SuppressionReasonBadge reason={row.suppressionReason} />
					) : (
						<Badge
							size="sm"
							color="green"
							variant="outline"
							styles={NO_TRUNCATE_BADGE_STYLES}
						>
							<Trans>Deliverable</Trans>
						</Badge>
					),
				width: 150,
			},
			{
				accessor: (row) => row.topics.product_updates.status,
				groupable: true,
				id: "product_updates",
				kind: "select",
				label: t`Product updates`,
				options: TOPIC_STATUS_OPTIONS,
				render: (row) => (
					<TopicStatusBadge status={row.topics.product_updates.status} />
				),
				width: 140,
			},
			{
				accessor: (row) => row.topics.onboarding_tips.status,
				groupable: true,
				id: "onboarding_tips",
				kind: "select",
				label: t`Onboarding tips`,
				options: TOPIC_STATUS_OPTIONS,
				render: (row) => (
					<TopicStatusBadge status={row.topics.onboarding_tips.status} />
				),
				width: 140,
			},
			{
				accessor: (row) => row.topics.usage_reviews.status,
				groupable: true,
				id: "usage_reviews",
				kind: "select",
				label: t`Usage reviews`,
				options: TOPIC_STATUS_OPTIONS,
				render: (row) => (
					<TopicStatusBadge status={row.topics.usage_reviews.status} />
				),
				width: 140,
			},
			{
				accessor: (row) => row.topics.events_and_community.status,
				groupable: true,
				id: "events",
				kind: "select",
				label: t`Events`,
				options: TOPIC_STATUS_OPTIONS,
				render: (row) => (
					<TopicStatusBadge status={row.topics.events_and_community.status} />
				),
				width: 130,
			},
			{
				accessor: (row) => row.updated_at,
				id: "updated",
				kind: "date",
				label: t`Updated`,
				render: (row) => <DateCell value={row.updated_at} />,
				width: 130,
			},
		],
		[],
	);

	const eventColumns = useMemo<StaffColumnDef<EmailConsentEventDto>[]>(
		() => [
			{
				accessor: (row) => row.createdAt,
				id: "createdAt",
				kind: "date",
				label: t`Timestamp`,
				render: (row) => <DateCell value={row.createdAt} />,
				width: 140,
			},
			{
				accessor: (row) => row.email ?? row.emailHash,
				id: "recipient",
				isPrimary: true,
				kind: "text",
				label: t`Recipient`,
				render: (row) => (
					<Text size="xs" ff={row.email ? undefined : "monospace"} truncate>
						{row.email ?? truncateHash(row.emailHash)}
					</Text>
				),
				width: 220,
			},
			{
				accessor: (row) => row.topic,
				groupable: true,
				id: "topic",
				kind: "select",
				label: t`Topic`,
				render: (row) =>
					row.topic === "*" ? (
						<Badge
							size="sm"
							color="gray"
							variant="outline"
							styles={NO_TRUNCATE_BADGE_STYLES}
						>
							<Trans>All topics</Trans>
						</Badge>
					) : (
						<TopicBadge topic={row.topic} />
					),
				width: 160,
			},
			{
				accessor: (row) => row.action,
				groupable: true,
				id: "action",
				kind: "select",
				label: t`Action`,
				options: CONSENT_ACTION_OPTIONS,
				render: (row) => <ConsentActionBadge action={row.action} />,
				width: 140,
			},
			{
				accessor: (row) => row.legalBasis,
				groupable: true,
				id: "legalBasis",
				kind: "text",
				label: t`Legal basis`,
				render: (row) => (
					<Text size="xs" truncate>
						{legalBasisLabel(row.legalBasis)}
					</Text>
				),
				width: 150,
			},
			{
				accessor: (row) => row.source,
				id: "source",
				kind: "text",
				label: t`Source`,
				render: (row) => (
					<Text size="xs" c="dimmed" truncate>
						{row.source}
					</Text>
				),
				width: 140,
			},
			{
				accessor: (row) => row.wordingVersion,
				id: "wordingVersion",
				kind: "text",
				label: t`Wording`,
				minWidth: 220,
				render: (row) =>
					row.wordingVersion ? (
						<Tooltip label={row.wordingVersion} withArrow>
							<Button
								size="compact-xs"
								variant="subtle"
								maw="100%"
								leftSection={<FileText size={16} weight="light" />}
								styles={{
									inner: { maxWidth: "100%", overflow: "hidden" },
									label: {
										overflow: "hidden",
										textOverflow: "ellipsis",
										whiteSpace: "nowrap",
									},
									section: { flexShrink: 0 },
								}}
								onClick={(event) => {
									event.stopPropagation();
									setWordingModalVersion(row.wordingVersion);
								}}
							>
								{row.wordingVersion}
							</Button>
						</Tooltip>
					) : (
						<EmptyCell />
					),
				width: 240,
			},
		],
		[],
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Subscriptions & consent`}
					description={t`Per-topic email subscription state and append-only GDPR Art. 7(1) consent ledger.`}
				/>
			) : null}

			{contactsQuery.isError ? (
				<Alert color="red" variant="outline">
					<Trans>Could not load contact subscriptions.</Trans>
				</Alert>
			) : null}

			<Stack gap="sm">
				{embedded ? (
					<Title order={4}>
						<Trans>Contact subscriptions</Trans>
					</Title>
				) : null}
				<StaffDataView
					objectKey="email_consent"
					urlNamespace={embedded ? "email_consent" : undefined}
					rows={contactRows}
					columns={contactColumns}
					getRowId={(row) => row.email}
					presets={contactPresets}
					enableRemoteViews
					enableCustomFields
					isLoading={contactsQuery.isLoading}
					searchPlaceholder={t`Search contacts by email address`}
					csvFilename="email-consent.csv"
					emptyTitle={t`No contact subscription records`}
					emptyDescription={t`Email topic subscriptions appear here once contacts opt in or out.`}
				/>
			</Stack>

			{includeEventsLedger ? (
				<Stack gap="sm">
					<Stack gap={0}>
						<Title order={4}>
							<Trans>Consent ledger (GDPR Art. 7(1))</Trans>
						</Title>
						<Text size="xs" c="dimmed">
							<Trans>
								Append-only record of every opt-in, soft opt-in, unsubscribe,
								bounce, and complaint.
							</Trans>
						</Text>
					</Stack>
					<StaffDataView
						objectKey="email_consent_event"
						urlNamespace="consent_events"
						rows={events}
						columns={eventColumns}
						getRowId={(row) => row.id}
						enableRemoteViews={false}
						isLoading={eventsQuery.isLoading}
						searchPlaceholder={t`Search consent events by recipient, source, or wording`}
						csvFilename="consent-events.csv"
						emptyTitle={t`No consent events recorded`}
						emptyDescription={t`Consent events will be appended here automatically as users subscribe or unsubscribe.`}
					/>
				</Stack>
			) : null}

			<Modal
				opened={wordingModalVersion !== null}
				onClose={() => setWordingModalVersion(null)}
				title={
					wordingModalVersion
						? t`Consent wording version: ${wordingModalVersion}`
						: t`Consent wording`
				}
				size="md"
			>
				{wordingModalVersion ? (
					<Stack gap="md">
						<Box>
							<Text size="xs" c="dimmed">
								<b>
									<Trans>English (en-US)</Trans>
								</b>
							</Text>
							<Text size="sm">
								{wordingVersionCopy(wordingModalVersion).en}
							</Text>
						</Box>
						<Box>
							<Text size="xs" c="dimmed">
								<b>
									<Trans>Dutch (nl-NL)</Trans>
								</b>
							</Text>
							<Text size="sm">
								{wordingVersionCopy(wordingModalVersion).nl}
							</Text>
						</Box>
					</Stack>
				) : null}
			</Modal>
		</Stack>
	);
}
