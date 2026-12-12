import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	Modal,
	MultiSelect,
	Select,
	SimpleGrid,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import {
	ArrowsClockwise,
	CheckCircle,
	FileText,
	LockSimple,
	Plus,
	Prohibit,
	ShieldCheck,
	UploadSimple,
	Users,
	Warning,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { WorkflowAutomationsSection } from "@/features/staff/automations";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import {
	CampaignsObjectPage,
	ConsentObjectPage,
	SuppressionsObjectPage,
} from "@/features/staff/objects";
import {
	type AdminResourceSummary,
	useAdminResources,
} from "@/features/staff/resources/api";
import { StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	EmailCell,
	EmptyCell,
	type StaffColumnDef,
	StaffDataView,
	useSavedViews,
} from "@/features/staff/views";
import {
	type AudienceBase,
	type AudienceFilterSpec,
	type AudienceOrgRole,
	type AudienceOrgStage,
	type AudiencePreviewResponse,
	type AudienceRoomLabel,
	type AudienceTier,
	EMAIL_MESSAGE_CLASSES,
	EMAIL_TOPICS,
	type EmailCampaignDto,
	type EmailMessageClass,
	type EmailTopic,
	useAddSuppression,
	useCampaigns,
	useDeliverabilityHealth,
	useDraftCampaignFromResource,
	useInAppAnnouncements,
	usePreviewCampaignAudience,
	useSuppressions,
} from "./api";
import { BrevoImportModal } from "./BrevoImportModal";
import { CampaignComposerDrawer } from "./CampaignComposerDrawer";
import tabClasses from "./communicationsTabs.module.css";
import {
	InAppAnnouncementsPanel,
	isAnnouncementActive,
} from "./InAppAnnouncementsPanel";
import {
	formatPercent,
	legalBasisLabel,
	messageClassLabel,
	NO_TRUNCATE_BADGE_STYLES,
	topicLabel,
} from "./labels";

type CommunicationsTab =
	| "campaigns"
	| "banners"
	| "automations"
	| "consent"
	| "deliverability";

const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;
const SURFACE_CARD = {
	background: "var(--app-surface)",
	borderBottom: "1px solid var(--app-quiet)",
} as const;
const HAIRLINE_TOP = { borderTop: "1px solid var(--app-quiet)" } as const;

type SampleRecipientRow = AudiencePreviewResponse["sampleRecipients"][number];

function resolveTab(raw: string | null): CommunicationsTab {
	if (
		raw === "banners" ||
		raw === "automations" ||
		raw === "consent" ||
		raw === "deliverability" ||
		raw === "campaigns"
	) {
		return raw;
	}
	if (raw === "flows") return "automations";
	return "campaigns";
}

function resourcePublishedTitle(resource: AdminResourceSummary): string {
	const en =
		resource.locales.find((l) => l.locale === "en") ?? resource.locales[0];
	return en?.current_version?.title ?? en?.draft_title ?? resource.slug;
}

function resourcePublishedVersion(
	resource: AdminResourceSummary,
): { id: string; version: string; effectiveDate: string | null } | null {
	const en =
		resource.locales.find((l) => l.locale === "en") ?? resource.locales[0];
	if (!en?.current_version) return null;
	return {
		effectiveDate: en.current_version.effective_date,
		id: en.current_version.id,
		version: en.current_version.version,
	};
}

export function CommunicationsPage() {
	const [searchParams, setSearchParams] = useSearchParams();
	const { read, write, automations } = useStaffPermissions();
	const canCompose = write("staff:announcements");
	const requestedTab = resolveTab(searchParams.get("tab"));
	const activeTab =
		requestedTab === "automations" && !automations ? "campaigns" : requestedTab;

	const [composerCampaignId, setComposerCampaignId] = useState<string | null>(
		null,
	);
	const [resourcePickerOpen, setResourcePickerOpen] = useState(false);
	const [brevoModalOpen, setBrevoModalOpen] = useState(false);
	const [bannerCreateModalOpen, setBannerCreateModalOpen] = useState(false);

	const campaignsQuery = useCampaigns();
	const bannersQuery = useInAppAnnouncements(true);
	const healthQuery = useDeliverabilityHealth(30);

	const setTab = (next: CommunicationsTab) => {
		const params = new URLSearchParams(searchParams);
		params.set("tab", next);
		setSearchParams(params, { replace: true });
	};

	const campaigns = campaignsQuery.data?.campaigns ?? [];
	const banners = bannersQuery.data ?? [];
	const activeBannersCount = useMemo(
		() => banners.filter((item) => isAnnouncementActive(item)).length,
		[banners],
	);

	return (
		<Stack gap="lg">
			<StaffPageHeader
				navId="communications"
				primaryAction={
					!canCompose ? undefined : activeTab === "banners" ? (
						<Button
							variant="filled"
							size="sm"
							leftSection={<Plus size={16} weight="light" />}
							onClick={() => setBannerCreateModalOpen(true)}
						>
							<Trans>New in-app banner</Trans>
						</Button>
					) : (
						<Button
							variant="filled"
							size="sm"
							leftSection={<Plus size={16} weight="light" />}
							onClick={() => setComposerCampaignId("new")}
						>
							<Trans>New announcement</Trans>
						</Button>
					)
				}
				actions={
					!canCompose ||
					!read("staff:accounts") ||
					activeTab === "banners" ? undefined : (
						<Button
							variant="default"
							size="sm"
							leftSection={<FileText size={16} weight="light" />}
							onClick={() => setResourcePickerOpen(true)}
						>
							<Trans>Draft from resource version</Trans>
						</Button>
					)
				}
			/>

			<div
				className={tabClasses.tabList}
				role="tablist"
				aria-label={t`Communications sections`}
				style={{ flexWrap: "wrap", overflowX: "visible", rowGap: 4 }}
			>
				<button
					type="button"
					role="tab"
					className={tabClasses.tab}
					aria-selected={activeTab === "campaigns"}
					onClick={() => setTab("campaigns")}
				>
					<Trans>Campaigns & announcements</Trans>
					<span className={tabClasses.count}>{campaigns.length}</span>
				</button>
				<button
					type="button"
					role="tab"
					className={tabClasses.tab}
					aria-selected={activeTab === "banners"}
					onClick={() => setTab("banners")}
				>
					<Trans>In-app banners</Trans>
					<span className={tabClasses.count}>{activeBannersCount}</span>
				</button>
				{automations && (
					<button
						type="button"
						role="tab"
						className={tabClasses.tab}
						aria-selected={activeTab === "automations"}
						onClick={() => setTab("automations")}
					>
						<Trans>Automations</Trans>
					</button>
				)}
				<button
					type="button"
					role="tab"
					className={tabClasses.tab}
					aria-selected={activeTab === "consent"}
					onClick={() => setTab("consent")}
				>
					<Trans>Audiences & consent</Trans>
				</button>
				<button
					type="button"
					role="tab"
					className={tabClasses.tab}
					aria-selected={activeTab === "deliverability"}
					onClick={() => setTab("deliverability")}
				>
					<Trans>Suppressions & deliverability</Trans>
				</button>
			</div>

			{activeTab === "campaigns" && (
				<CampaignsTab
					campaigns={campaigns}
					health={healthQuery.data ?? null}
					onOpenCampaign={(id) => setComposerCampaignId(id)}
				/>
			)}

			{activeTab === "banners" && (
				<InAppAnnouncementsPanel
					announcements={banners}
					isLoading={bannersQuery.isLoading}
					isError={bannersQuery.isError}
					createModalOpen={bannerCreateModalOpen}
					onOpenCreateModal={() => setBannerCreateModalOpen(true)}
					onCloseCreateModal={() => setBannerCreateModalOpen(false)}
				/>
			)}

			{activeTab === "automations" && (
				<WorkflowAutomationsSection domain="communications" />
			)}

			{activeTab === "consent" && <AudiencesAndConsentTab />}

			{activeTab === "deliverability" && (
				<SuppressionsAndDeliverabilityTab
					health={healthQuery.data ?? null}
					onOpenBrevoModal={() => setBrevoModalOpen(true)}
				/>
			)}

			<CampaignComposerDrawer
				campaignId={composerCampaignId}
				onClose={() => setComposerCampaignId(null)}
				onCreated={(created) => setComposerCampaignId(created.id)}
			/>

			<DraftFromResourceModal
				opened={resourcePickerOpen}
				onClose={() => setResourcePickerOpen(false)}
				onDrafted={(campaign) => {
					setResourcePickerOpen(false);
					setComposerCampaignId(campaign.id);
				}}
			/>

			<BrevoImportModal
				opened={brevoModalOpen}
				onClose={() => setBrevoModalOpen(false)}
			/>
		</Stack>
	);
}

// ---------------------------------------------------------------------------
// Tab 1: Campaigns & announcements
// ---------------------------------------------------------------------------

function CampaignsTab({
	campaigns,
	health,
	onOpenCampaign,
}: {
	campaigns: readonly EmailCampaignDto[];
	health: ReturnType<typeof useDeliverabilityHealth>["data"] | null;
	onOpenCampaign: (id: string) => void;
}) {
	const pendingApprovalCount = useMemo(
		() => campaigns.filter((c) => c.status === "pending_approval").length,
		[campaigns],
	);

	const bounceRate = health?.hardBounceRate ?? 0;
	const totalSent = health?.totalSent ?? 0;
	const bounceTone =
		bounceRate > 0.02 ? "danger" : bounceRate < 0.005 ? "positive" : "default";

	const kpis: StatStripItem[] = [
		{
			hint: t`Last 30 days`,
			id: "sent-30d",
			label: t`Sent last 30d`,
			value: totalSent,
		},
		{
			hint: t`Awaiting second reviewer`,
			id: "pending-approval",
			label: t`Pending approval`,
			tone: pendingApprovalCount > 0 ? "primary" : "default",
			value: pendingApprovalCount,
		},
		{
			hint:
				totalSent < 50
					? t`Circuit breaker at 2.0% (activates at 50+ sends)`
					: t`Circuit breaker at 2.0%`,
			id: "bounce-rate",
			label: t`Active bounce rate`,
			tone: bounceTone,
			value: formatPercent(bounceRate),
		},
		{
			hint: t`Blocked from non-essential mail`,
			id: "suppressed-addresses",
			label: t`Suppressed addresses`,
			value: health ? health.totalSuppressed : 0,
		},
	];

	return (
		<Stack gap="lg">
			<StatStrip items={kpis} ariaLabel={t`Communications summary metrics`} />

			<CampaignsObjectPage
				embedded
				primaryAction={null}
				onOpenCampaign={onOpenCampaign}
			/>
		</Stack>
	);
}

// ---------------------------------------------------------------------------
// Draft from Resource Version modal
// ---------------------------------------------------------------------------

function DraftFromResourceModal({
	opened,
	onClose,
	onDrafted,
}: {
	opened: boolean;
	onClose: () => void;
	onDrafted: (campaign: EmailCampaignDto) => void;
}) {
	const resourcesQuery = useAdminResources({});
	const draftMutation = useDraftCampaignFromResource();
	const [selectedResourceId, setSelectedResourceId] = useState<string | null>(
		null,
	);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const publishedResources = useMemo(() => {
		const list = resourcesQuery.data?.resources ?? [];
		return list.filter((r) => resourcePublishedVersion(r) !== null);
	}, [resourcesQuery.data]);

	const selectedResource = useMemo(
		() => publishedResources.find((r) => r.id === selectedResourceId) ?? null,
		[publishedResources, selectedResourceId],
	);

	const handleCreateDraft = async () => {
		if (!selectedResource) return;
		setErrorMsg(null);
		const version = resourcePublishedVersion(selectedResource);
		try {
			const res = await draftMutation.mutateAsync({
				resourceId: selectedResource.id,
				versionId: version?.id,
			});
			onDrafted(res.campaign);
		} catch (err) {
			setErrorMsg(
				err instanceof Error
					? err.message
					: t`Could not create draft from this resource.`,
			);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Draft notice from published resource`}
			size="lg"
		>
			<Stack gap="md">
				<Text size="sm" c="dimmed">
					<Trans>
						Pre-fills a bilingual Class A service notice (DPA Art. 9.2 or GT&C
						Art. 15) with the published version title, effective date, summary,
						and governance contacts.
					</Trans>
				</Text>

				{resourcesQuery.isLoading ? (
					<Group gap="sm">
						<Loader size="xs" />
						<Text size="sm" c="dimmed">
							<Trans>Loading published resources...</Trans>
						</Text>
					</Group>
				) : publishedResources.length === 0 ? (
					<Alert color="gray">
						<Trans>No published resources with an active version yet.</Trans>
					</Alert>
				) : (
					<Select
						label={t`Published resource`}
						placeholder={t`Choose a legal, security, or release document`}
						searchable
						value={selectedResourceId}
						onChange={setSelectedResourceId}
						data={publishedResources.map((r) => {
							const ver = resourcePublishedVersion(r);
							return {
								label: `${resourcePublishedTitle(r)} (${ver?.version ?? "v1"})`,
								value: r.id,
							};
						})}
					/>
				)}

				{selectedResource && (
					<Box p="sm" style={SURFACE_CARD}>
						<Stack gap="xs">
							<Text size="sm">
								<b>{resourcePublishedTitle(selectedResource)}</b>
							</Text>
							<Text size="xs" c="dimmed">
								{t`Slug: ${selectedResource.slug} · Type: ${selectedResource.resource_type}`}
							</Text>
						</Stack>
					</Box>
				)}

				{errorMsg && <Alert color="red">{errorMsg}</Alert>}

				<Group gap="sm">
					<Button
						variant="filled"
						disabled={!selectedResource}
						loading={draftMutation.isPending}
						onClick={handleCreateDraft}
					>
						<Trans>Create bilingual draft</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}

// ---------------------------------------------------------------------------
// Tab 3: Audiences & consent
// ---------------------------------------------------------------------------

function AudiencesAndConsentTab() {
	const orgViewsQuery = useSavedViews("organisations");
	const savedViews = orgViewsQuery.data ?? [];

	const [messageClass, setMessageClass] =
		useState<EmailMessageClass>("product");
	const [topic, setTopic] = useState<EmailTopic>("product_updates");
	const [savedViewId, setSavedViewId] = useState<string | null>(null);
	const [filter, setFilter] = useState<AudienceFilterSpec>({
		base: "org_members",
		orgRoles: ["owner", "admin"],
		orgStages: ["customer"],
	});
	const [preview, setPreview] = useState<AudiencePreviewResponse | null>(null);

	const previewMutation = usePreviewCampaignAudience();

	const handleExploreAudience = async () => {
		const res = await previewMutation.mutateAsync({
			audienceFilter: filter,
			messageClass,
			savedViewId,
			topic: messageClass === "service" ? null : topic,
		});
		setPreview(res);
	};

	const sampleRecipientColumns = useMemo<StaffColumnDef<SampleRecipientRow>[]>(
		() => [
			{
				accessor: (row) => row.email,
				id: "email",
				isPrimary: true,
				kind: "email",
				label: t`Email`,
				render: (row) => <EmailCell value={row.email} />,
				width: 240,
			},
			{
				accessor: (row) => row.orgName,
				id: "orgName",
				kind: "text",
				label: t`Organisation`,
				render: (row) =>
					row.orgName ? (
						<Text size="sm" c="dimmed" truncate>
							{row.orgName}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 200,
			},
			{
				accessor: (row) => row.locale,
				id: "locale",
				kind: "text",
				label: t`Locale`,
				render: (row) => (
					<Text size="xs" c="dimmed">
						{row.locale}
					</Text>
				),
				width: 100,
			},
			{
				accessor: (row) => row.legalBasis,
				id: "legalBasis",
				kind: "text",
				label: t`Legal basis`,
				render: (row) => (
					<Badge
						size="sm"
						variant="outline"
						color="primary"
						styles={NO_TRUNCATE_BADGE_STYLES}
					>
						{legalBasisLabel(row.legalBasis)}
					</Badge>
				),
				width: 160,
			},
			{
				accessor: (row) => row.source,
				id: "source",
				kind: "text",
				label: t`Source`,
				render: (row) => (
					<Text size="xs" c="dimmed" truncate>
						{row.source.replace(/_/g, " ")}
					</Text>
				),
				width: 160,
			},
		],
		[],
	);

	return (
		<Stack gap="lg">
			{/* Processor-data quarantine banner */}
			<Alert color="primary" icon={<LockSimple size={16} weight="light" />}>
				<Group gap="sm" align="center" wrap="wrap">
					<Badge size="sm" variant="outline" color="primary">
						<Trans>Participant tables isolated by construction</Trans>
					</Badge>
					<Text size="sm">
						<Trans>
							Broadcast audience resolution queries only controller-data tables
							(organisations, memberships, room people, and training attendees).
							Participant transcripts, audio, and survey tables are never joined
							or readable here.
						</Trans>
					</Text>
				</Group>
			</Alert>

			{/* Interactive live audience explorer */}
			<Box p="md" style={SURFACE_CARD}>
				<Stack gap="md">
					<Group justify="space-between" align="center" wrap="wrap">
						<Group gap="xs">
							<Users size={16} weight="light" />
							<Title order={4}>
								<Trans>Live audience eligibility explorer</Trans>
							</Title>
						</Group>
						<Button
							variant="filled"
							size="sm"
							leftSection={<ArrowsClockwise size={16} weight="light" />}
							loading={previewMutation.isPending}
							onClick={handleExploreAudience}
						>
							<Trans>Evaluate audience eligibility</Trans>
						</Button>
					</Group>

					<SimpleGrid cols={{ base: 1, lg: 4, sm: 2 }} spacing="md">
						<Select
							label={t`Message class`}
							value={messageClass}
							onChange={(v) => {
								if (v === "service" || v === "product" || v === "marketing") {
									setMessageClass(v);
								}
							}}
							data={EMAIL_MESSAGE_CLASSES.map((c) => ({
								label: messageClassLabel(c),
								value: c,
							}))}
						/>
						<Select
							label={t`Topic`}
							disabled={messageClass === "service"}
							value={topic}
							onChange={(v) => {
								if (v) setTopic(v as EmailTopic);
							}}
							data={EMAIL_TOPICS.map((item) => ({
								label: topicLabel(item),
								value: item,
							}))}
						/>
						<Select
							label={t`Contact source`}
							value={filter.base}
							onChange={(v) => {
								if (v)
									setFilter((prev) => ({ ...prev, base: v as AudienceBase }));
							}}
							data={[
								{ label: t`Organisation members`, value: "org_members" },
								{ label: t`Data room people`, value: "room_people" },
								{ label: t`Members and room people`, value: "both" },
								{ label: t`Training attendees`, value: "training_attendees" },
							]}
						/>
						<Select
							label={t`Saved view (optional)`}
							clearable
							placeholder={t`Any saved view`}
							value={savedViewId}
							onChange={setSavedViewId}
							data={savedViews.map((v) => ({ label: v.name, value: v.id }))}
						/>
					</SimpleGrid>

					<SimpleGrid cols={{ base: 1, lg: 4, sm: 2 }} spacing="md">
						<MultiSelect
							label={t`Plan tiers`}
							value={[...(filter.tiers ?? [])]}
							onChange={(vals) =>
								setFilter((prev) => ({
									...prev,
									tiers: vals as AudienceTier[],
								}))
							}
							data={[
								{ label: t`Free`, value: "free" },
								{ label: t`Innovator`, value: "innovator" },
								{ label: t`Changemaker`, value: "changemaker" },
								{ label: t`Guardian`, value: "guardian" },
							]}
						/>
						<MultiSelect
							label={t`Organisation stages`}
							value={[...(filter.orgStages ?? [])]}
							onChange={(vals) =>
								setFilter((prev) => ({
									...prev,
									orgStages: vals as AudienceOrgStage[],
								}))
							}
							data={[
								{ label: t`Customer`, value: "customer" },
								{ label: t`Prospect`, value: "prospect" },
								{ label: t`Churned`, value: "churned" },
							]}
						/>
						<MultiSelect
							label={t`Organisation roles`}
							value={[...(filter.orgRoles ?? [])]}
							onChange={(vals) =>
								setFilter((prev) => ({
									...prev,
									orgRoles: vals as AudienceOrgRole[],
								}))
							}
							data={[
								{ label: t`Owner`, value: "owner" },
								{ label: t`Admin`, value: "admin" },
								{ label: t`Billing`, value: "billing" },
								{ label: t`Member`, value: "member" },
							]}
						/>
						<MultiSelect
							label={t`Buyer-committee labels`}
							value={[...(filter.roomLabels ?? [])]}
							onChange={(vals) =>
								setFilter((prev) => ({
									...prev,
									roomLabels: vals as AudienceRoomLabel[],
								}))
							}
							data={[
								{ label: t`Go-ahead`, value: "go_ahead" },
								{ label: t`Rollout`, value: "rollout" },
								{ label: t`IT and security`, value: "it_security" },
								{ label: t`Privacy and AI`, value: "privacy_ai" },
								{
									label: t`Contract and purchasing`,
									value: "contract_purchasing",
								},
								{
									label: t`Staff stakeholders`,
									value: "staff_stakeholders",
								},
							]}
						/>
					</SimpleGrid>

					{preview && (
						<Stack gap="md" pt="md" style={HAIRLINE_TOP}>
							<Group gap="lg" wrap="wrap" style={TABULAR}>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Eligible recipients</Trans>
									</Text>
									<Text size="xl" c="green">
										<b>{preview.eligibleCount}</b>
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Free-tier soft-opt-in blocked</Trans>
									</Text>
									<Text size="lg">
										{preview.excludedCounts.freeTierNotEligibleForSoftOptIn}
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Missing explicit opt-in</Trans>
									</Text>
									<Text size="lg">
										{preview.excludedCounts.missingExplicitConsent}
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Suppressed</Trans>
									</Text>
									<Text size="lg">{preview.excludedCounts.suppressed}</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Topic unsubscribed</Trans>
									</Text>
									<Text size="lg">
										{preview.excludedCounts.unsubscribedTopic}
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>7-day cap reached</Trans>
									</Text>
									<Text size="lg">
										{preview.excludedCounts.frequencyCapped}
									</Text>
								</Stack>
							</Group>

							{preview.sampleRecipients.length > 0 && (
								<StaffDataView
									objectKey="audience_sample"
									urlNamespace="audience_sample"
									rows={preview.sampleRecipients}
									columns={sampleRecipientColumns}
									getRowId={(row) => row.email}
									enableRemoteViews={false}
									enableCsvExport={false}
									searchPlaceholder={t`Filter sample recipients`}
								/>
							)}
						</Stack>
					)}
				</Stack>
			</Box>

			<ConsentObjectPage embedded includeEventsLedger />
		</Stack>
	);
}

// ---------------------------------------------------------------------------
// Tab 4: Suppressions & deliverability
// ---------------------------------------------------------------------------

function SuppressionsAndDeliverabilityTab({
	health,
	onOpenBrevoModal,
}: {
	health: ReturnType<typeof useDeliverabilityHealth>["data"] | null;
	onOpenBrevoModal: () => void;
}) {
	const [manualEmail, setManualEmail] = useState("");
	const [manualReason, setManualReason] = useState<
		"admin" | "unsubscribe_all" | "hard_bounce" | "complaint"
	>("admin");
	const [manualNote, setManualNote] = useState("");
	const [manualMsg, setManualMsg] = useState<{
		tone: "green" | "red";
		text: string;
	} | null>(null);

	const suppressionsQuery = useSuppressions("");
	const addSuppressionMutation = useAddSuppression();

	const totalSent = health?.totalSent ?? 0;
	const bounceRate = health?.hardBounceRate ?? 0;
	const complaintRate = health?.complaintRate ?? 0;
	const sampleNote = totalSent < 50 ? t` (activates at 50+ sends)` : "";

	const metrics: StatStripItem[] = [
		{
			hint: t`Pause threshold 2.0%${sampleNote}`,
			id: "deliv-bounce",
			label: t`Hard bounce rate`,
			tone:
				bounceRate > 0.02
					? "danger"
					: bounceRate < 0.005
						? "positive"
						: "default",
			value: formatPercent(bounceRate),
		},
		{
			hint: t`Pause threshold 0.15%${sampleNote}`,
			id: "deliv-complaint",
			label: t`Complaint rate`,
			tone:
				complaintRate > 0.0015
					? "danger"
					: complaintRate < 0.0005
						? "positive"
						: "default",
			value: formatPercent(complaintRate),
		},
		{
			hint: t`Blocked from non-essential mail`,
			id: "deliv-suppressed",
			label: t`Suppressed addresses`,
			value: health?.totalSuppressed ?? suppressionsQuery.data?.total ?? 0,
		},
		{
			hint: health?.globalSendingEnabled
				? t`Global sending enabled`
				: t`Global sending paused`,
			id: "deliv-stream",
			label: t`Broadcast stream`,
			tone: health?.broadcastStreamConfigured ? "positive" : "default",
			value: health?.broadcastStreamConfigured
				? t`Configured`
				: t`Not configured`,
		},
	];

	const handleManualSuppress = async () => {
		if (!manualEmail.trim()) return;
		setManualMsg(null);
		try {
			await addSuppressionMutation.mutateAsync({
				email: manualEmail.trim(),
				note: manualNote.trim() || undefined,
				reason: manualReason,
			});
			setManualEmail("");
			setManualNote("");
			setManualMsg({
				text: t`Address hashed and added to the suppression list.`,
				tone: "green",
			});
		} catch (err) {
			setManualMsg({
				text:
					err instanceof Error
						? err.message
						: t`Could not add suppression entry.`,
				tone: "red",
			});
		}
	};

	return (
		<Stack gap="lg">
			<StatStrip items={metrics} ariaLabel={t`Deliverability health metrics`} />

			{/* Deliverability safeguards banner */}
			<Alert
				color={
					(health?.pausedByCircuitBreakerCount ?? 0) > 0 ? "red" : "primary"
				}
				icon={
					(health?.pausedByCircuitBreakerCount ?? 0) > 0 ? (
						<Warning size={16} weight="light" />
					) : (
						<ShieldCheck size={16} weight="light" />
					)
				}
			>
				<Group gap="sm" wrap="wrap" align="center">
					<Badge
						size="sm"
						variant="outline"
						color="primary"
						styles={NO_TRUNCATE_BADGE_STYLES}
					>
						<Trans>Transactional vs broadcast stream separated</Trans>
					</Badge>
					<Badge
						size="sm"
						variant="outline"
						color="green"
						styles={NO_TRUNCATE_BADGE_STYLES}
					>
						<Trans>Open & click pixel tracking: Disabled</Trans>
					</Badge>
					<Badge
						size="sm"
						variant="outline"
						color="gray"
						styles={NO_TRUNCATE_BADGE_STYLES}
					>
						<Trans>
							Circuit breaker: 2.0% bounce / 0.15% complaint (min 50 sends)
						</Trans>
					</Badge>
				</Group>
			</Alert>

			{/* Brevo CSV Import card */}
			<Box p="md" style={SURFACE_CARD}>
				<Group justify="space-between" align="center" wrap="wrap" gap="md">
					<Stack gap="xs">
						<Title order={4}>
							<Trans>Brevo unsubscribe & bounce CSV import</Trans>
						</Title>
						<Text size="sm" c="dimmed">
							<Trans>
								Import historical unsubscribes and hard bounces from Brevo into
								the suppression list before sending your first native broadcast.
							</Trans>
						</Text>
					</Stack>
					<Button
						variant="filled"
						leftSection={<UploadSimple size={16} weight="light" />}
						onClick={onOpenBrevoModal}
					>
						<Trans>Import Brevo CSV</Trans>
					</Button>
				</Group>
			</Box>

			{/* Manual suppression entry */}
			<Box p="md" style={SURFACE_CARD}>
				<Stack gap="md">
					<Title order={5}>
						<Trans>Add manual suppression</Trans>
					</Title>
					<Group gap="md" align="flex-end" wrap="wrap">
						<TextInput
							label={t`Email address`}
							placeholder="person@example.org"
							value={manualEmail}
							onChange={(e) => setManualEmail(e.currentTarget.value)}
							w={260}
						/>
						<Select
							label={t`Reason`}
							w={180}
							value={manualReason}
							onChange={(v) => {
								if (
									v === "admin" ||
									v === "unsubscribe_all" ||
									v === "hard_bounce" ||
									v === "complaint"
								) {
									setManualReason(v);
								}
							}}
							data={[
								{ label: t`Staff suppressed`, value: "admin" },
								{ label: t`Unsubscribed all`, value: "unsubscribe_all" },
								{ label: t`Hard bounce`, value: "hard_bounce" },
								{ label: t`Spam complaint`, value: "complaint" },
							]}
						/>
						<TextInput
							label={t`Audit note (optional)`}
							placeholder={t`Ticket or legal request reference`}
							value={manualNote}
							onChange={(e) => setManualNote(e.currentTarget.value)}
							w={240}
						/>
						<Button
							variant="default"
							leftSection={<Prohibit size={16} weight="light" />}
							disabled={!manualEmail.trim()}
							loading={addSuppressionMutation.isPending}
							onClick={handleManualSuppress}
						>
							<Trans>Suppress address</Trans>
						</Button>
					</Group>

					{manualMsg && (
						<Alert
							color={manualMsg.tone}
							icon={
								manualMsg.tone === "green" ? (
									<CheckCircle size={16} weight="light" />
								) : (
									<Warning size={16} weight="light" />
								)
							}
						>
							{manualMsg.text}
						</Alert>
					)}
				</Stack>
			</Box>

			<Stack gap="sm">
				<Stack gap={0}>
					<Title order={4}>
						<Trans>Suppressed addresses</Trans>
					</Title>
					<Text size="xs" c="dimmed">
						<Trans>
							Plaintext emails are never stored here. Entries survive GDPR Art.
							17 erasure so erased addresses are never emailed again.
						</Trans>
					</Text>
				</Stack>
				<SuppressionsObjectPage
					embedded
					primaryAction={null}
					onOpenBrevoImport={onOpenBrevoModal}
				/>
			</Stack>
		</Stack>
	);
}
