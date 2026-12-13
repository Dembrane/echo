import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Checkbox,
	Drawer,
	Grid,
	Group,
	Loader,
	SegmentedControl,
	Select,
	SimpleGrid,
	Stack,
	Tabs,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import {
	ArrowsClockwise,
	CheckCircle,
	Desktop,
	DeviceMobile,
	EnvelopeSimple,
	FloppyDisk,
	PaperPlaneTilt,
	Pause,
	Play,
	ShieldCheck,
	Trash,
	Users,
	Warning,
	XCircle,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { LoadFailure } from "../shell/LoadFailure";
import { AudienceEstimate } from "./AudienceEstimate";
import { AudienceRules } from "./AudienceRules";
import { AudienceViewSelect, useAudienceViews } from "./AudienceViewSelect";
import {
	type AudienceFilterSpec,
	EMAIL_MESSAGE_CLASSES,
	EMAIL_TOPICS,
	type EmailCampaignDto,
	type EmailMessageClass,
	type EmailSendDto,
	type EmailSendStatus,
	type EmailTopic,
	type LocalizedCta,
	previewCampaignAudience,
	previewCampaignRender,
	useApproveCampaign,
	useCampaign,
	useCampaignSends,
	useCancelCampaign,
	useCreateCampaign,
	useDeleteCampaign,
	usePauseCampaign,
	useResumeCampaign,
	useSendCampaignNow,
	useSendCampaignTest,
	useSubmitCampaignForApproval,
	useUpdateCampaign,
} from "./api";
import {
	campaignActions,
	deliveryTime,
	urgentReasonMinimum,
} from "./campaignActions";
import {
	CampaignStatusBadge,
	formatDateTime,
	MessageClassBadge,
	messageClassHelperText,
	messageClassLabel,
	NO_TRUNCATE_BADGE_STYLES,
	SendStatusBadge,
	TopicBadge,
	topicLabel,
} from "./labels";
import { useCampaignPreview } from "./useCampaignPreview";

const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;
const TABULAR_NOWRAP = {
	fontVariantNumeric: "tabular-nums",
	whiteSpace: "nowrap",
} as const;
const HAIRLINE_TOP = { borderTop: "1px solid var(--app-quiet)" } as const;
const SURFACE_BOX = {
	background: "var(--app-surface)",
	borderBottom: "1px solid var(--app-quiet)",
} as const;

const MERGE_VARIABLES = [
	"{{first_name}}",
	"{{name}}",
	"{{org_name}}",
	"{{account_owner_name}}",
] as const;

const DEFAULT_FILTER: AudienceFilterSpec = {
	base: "org_members",
	orgRoles: ["owner", "admin"],
	orgStages: ["customer"],
};

export interface CampaignComposerDrawerProps {
	readonly campaignId: string | null;
	readonly onClose: () => void;
	readonly onCreated?: (campaign: EmailCampaignDto) => void;
}

interface ComposerDraftState {
	title: string;
	messageClass: EmailMessageClass;
	topic: EmailTopic | null;
	audienceFilter: AudienceFilterSpec;
	savedViewId: string | null;
	alsoPublishAnnouncement: boolean;
	replyToEmail: string;
	ignoreFrequencyCap: boolean;
	subjectByLocale: Record<string, string>;
	previewByLocale: Record<string, string>;
	bodyMarkdownByLocale: Record<string, string>;
	ctaByLocale: Record<string, LocalizedCta>;
}

function emptyDraft(): ComposerDraftState {
	return {
		alsoPublishAnnouncement: false,
		audienceFilter: DEFAULT_FILTER,
		bodyMarkdownByLocale: {
			"en-US": "",
			"nl-NL": "",
		},
		ctaByLocale: {},
		ignoreFrequencyCap: false,
		messageClass: "product",
		previewByLocale: {
			"en-US": "",
			"nl-NL": "",
		},
		replyToEmail: "",
		savedViewId: null,
		subjectByLocale: {
			"en-US": "",
			"nl-NL": "",
		},
		title: "",
		topic: "product_updates",
	};
}

function draftFromCampaign(campaign: EmailCampaignDto): ComposerDraftState {
	return {
		alsoPublishAnnouncement: campaign.alsoPublishAnnouncement,
		audienceFilter: campaign.audienceFilter,
		bodyMarkdownByLocale: { ...campaign.bodyMarkdownByLocale },
		ctaByLocale: { ...campaign.ctaByLocale },
		ignoreFrequencyCap: campaign.ignoreFrequencyCap,
		messageClass: campaign.messageClass,
		previewByLocale: { ...campaign.previewByLocale },
		replyToEmail: campaign.replyToEmail ?? "",
		savedViewId: campaign.savedViewId,
		subjectByLocale: { ...campaign.subjectByLocale },
		title: campaign.title,
		topic: campaign.topic,
	};
}

export function CampaignComposerDrawer(props: CampaignComposerDrawerProps) {
	return props.campaignId === null ? null : (
		<CampaignEditor key={props.campaignId} {...props} />
	);
}
function CampaignEditor({
	campaignId,
	onClose,
	onCreated,
}: CampaignComposerDrawerProps) {
	const isNew = campaignId === "new";
	const { read, write, viewerId } = useStaffPermissions();
	const canDraft = write("staff:announcements");
	const detailQuery = useCampaign(
		isNew || !read("staff:announcements") ? null : campaignId,
	);
	const campaign = detailQuery.data?.campaign ?? null;

	const [draft, setDraft] = useState<ComposerDraftState>(emptyDraft);
	const [locale, setLocale] = useState<"en-US" | "nl-NL">("en-US");
	const [audienceMode, setAudienceMode] = useState<"filters" | "saved_view">(
		"filters",
	);
	const [previewViewport, setPreviewViewport] = useState<"desktop" | "phone">(
		"desktop",
	);
	const [scheduledAtInput, setScheduledAtInput] = useState<string>("");
	const [urgentReason, setUrgentReason] = useState<string>("");
	const [feedback, setFeedback] = useState<{
		tone: "green" | "red";
		message: string;
	} | null>(null);
	const [sendStatusFilter, setSendStatusFilter] = useState<
		EmailSendStatus | ""
	>("");
	const [drawerTab, setDrawerTab] = useState<"delivery" | "content">(
		"delivery",
	);
	const createMutation = useCreateCampaign();
	const updateMutation = useUpdateCampaign();
	const deleteMutation = useDeleteCampaign();
	const testSendMutation = useSendCampaignTest();
	const requestApprovalMutation = useSubmitCampaignForApproval();
	const approveMutation = useApproveCampaign();
	const sendMutation = useSendCampaignNow();
	const pauseMutation = usePauseCampaign();
	const resumeMutation = useResumeCampaign();
	const cancelMutation = useCancelCampaign();

	const isDeliveryView = Boolean(
		campaign &&
			(campaign.status === "sending" ||
				campaign.status === "sent" ||
				campaign.status === "paused"),
	);
	const campaignSendsQuery = useCampaignSends(
		isDeliveryView && campaign ? campaign.id : null,
		sendStatusFilter,
	);

	const [base, setBase] = useState<EmailCampaignDto | null>(null);
	const [review, setReview] = useState<{
		action: "deliver" | "delete" | "cancel" | "resume" | "discard";
		version?: string;
		when?: string | null;
	} | null>(null);
	const isCreator = Boolean(campaign && viewerId === campaign.createdBy);
	const baseline = useMemo(
		() => (base ? draftFromCampaign(base) : emptyDraft()),
		[base],
	);
	const changed =
		JSON.stringify(draft) !== JSON.stringify(baseline) ||
		audienceMode !== (base?.savedViewId ? "saved_view" : "filters");
	const stale = Boolean(
		changed && base && campaign && base.updatedAt !== campaign.updatedAt,
	);
	const busy = [
		createMutation,
		updateMutation,
		deleteMutation,
		testSendMutation,
		requestApprovalMutation,
		approveMutation,
		sendMutation,
		pauseMutation,
		resumeMutation,
		cancelMutation,
	].some((mutation) => mutation.isPending);
	// A review or delivery uses the saved filter. A live view may have changed
	// since submission, or be private to the original author.
	const usesView = audienceMode === "saved_view";
	const source = useAudienceViews(
		usesView && !isDeliveryView,
		draft.savedViewId,
	);
	const frozenView = usesView && !!base && base.status !== "draft" && !changed;
	const missingAudience = usesView && !frozenView && !source.available;
	const previewViewId = usesView && !frozenView ? draft.savedViewId : null;
	const canDeliver = Boolean(viewerId) && write("staff:communications_send");
	const actions = campaignActions({
		author: isCreator,
		busy: busy || detailQuery.isFetching,
		canDeliver,
		canDraft,
		changed,
		service: campaign?.messageClass === "service",
		stale,
		status: campaign?.status ?? "new",
		urgentReason,
	});
	const isEditable = actions.edit && !busy && !stale;
	const [selectedEmail, setSelectedSampleEmail] = useState("");
	const loadAudience = useMemo(
		() =>
			!canDraft || missingAudience || (!isNew && !base) || isDeliveryView
				? null
				: () =>
						previewCampaignAudience({
							audienceFilter: draft.audienceFilter,
							ignoreFrequencyCap: draft.ignoreFrequencyCap,
							messageClass: draft.messageClass,
							savedViewId: previewViewId,
							topic: draft.messageClass === "service" ? null : draft.topic,
						}),
		[
			canDraft,
			missingAudience,
			isNew,
			base,
			isDeliveryView,
			draft.audienceFilter,
			draft.ignoreFrequencyCap,
			draft.messageClass,
			previewViewId,
			draft.topic,
		],
	);
	const audience = useCampaignPreview(loadAudience);
	const audiencePreview = audience.data;
	const blockedAudience = missingAudience || audience.invalidView;
	const samples = audiencePreview?.sampleRecipients ?? [];
	const selectedSampleEmail =
		samples.find((item) => item.email === selectedEmail)?.email ??
		samples[0]?.email ??
		"";
	const loadPreview = useMemo(
		() =>
			!campaign ||
			!base ||
			!canDraft ||
			changed ||
			missingAudience ||
			(isDeliveryView && drawerTab !== "content")
				? null
				: () =>
						previewCampaignRender(campaign.id, {
							locale,
							recipientEmail: selectedSampleEmail || undefined,
						}),
		[
			campaign,
			base,
			canDraft,
			changed,
			missingAudience,
			isDeliveryView,
			drawerTab,
			locale,
			selectedSampleEmail,
		],
	);
	const preview = useCampaignPreview(loadPreview);
	const renderedPreview = preview.data;

	const loadSaved = useCallback((saved: EmailCampaignDto) => {
		setDraft(draftFromCampaign(saved));
		setBase(saved);
		setAudienceMode(saved.savedViewId ? "saved_view" : "filters");
		setUrgentReason("");
		setScheduledAtInput("");
		setSendStatusFilter("");
		setSelectedSampleEmail("");
		setDrawerTab(
			["sending", "sent", "paused"].includes(saved.status)
				? "delivery"
				: "content",
		);
	}, []);

	useEffect(() => {
		if (campaign && base !== campaign && (!base || !changed) && !busy)
			loadSaved(campaign);
	}, [campaign, base, changed, busy, loadSaved]);

	const when = deliveryTime(scheduledAtInput, Date.now());
	const resumeTime = () =>
		campaign?.scheduledAt &&
		!campaign.startedAt &&
		Date.parse(campaign.scheduledAt) > Date.now()
			? campaign.scheduledAt
			: null;
	const requestClose = () => {
		if (busy) return;
		if (changed) setReview({ action: "discard" });
		else onClose();
	};

	const buildPayload = () => ({
		alsoPublishAnnouncement: draft.alsoPublishAnnouncement,
		audienceFilter: draft.audienceFilter,
		bodyMarkdownByLocale: draft.bodyMarkdownByLocale,
		ctaByLocale: draft.ctaByLocale,
		ignoreFrequencyCap: draft.ignoreFrequencyCap,
		messageClass: draft.messageClass,
		previewByLocale: draft.previewByLocale,
		replyToEmail: draft.replyToEmail.trim() || null,
		savedViewId: audienceMode === "saved_view" ? draft.savedViewId : null,
		subjectByLocale: draft.subjectByLocale,
		title: draft.title.trim(),
		topic: draft.messageClass === "service" ? null : draft.topic,
	});

	const handleSaveDraft = async (): Promise<EmailCampaignDto | null> => {
		if (!actions.save || blockedAudience) return null;
		setFeedback(null);
		if (!draft.title.trim()) {
			setFeedback({
				message: t`Enter a campaign title before saving.`,
				tone: "red",
			});
			return null;
		}
		try {
			if (isNew) {
				const created = await createMutation.mutateAsync(buildPayload());
				setFeedback({ message: t`Draft created.`, tone: "green" });
				onCreated?.(created.campaign);
				return created.campaign;
			}
			if (campaign) {
				const updated = await updateMutation.mutateAsync({
					id: campaign.id,
					payload: buildPayload(),
				});
				setFeedback({ message: t`Draft saved.`, tone: "green" });
				loadSaved(updated.campaign);
				return updated.campaign;
			}
			return null;
		} catch (err) {
			setFeedback({
				message:
					err instanceof Error ? err.message : t`Could not save campaign.`,
				tone: "red",
			});
			return null;
		}
	};

	const handleSendTest = async () => {
		if (!campaign || !actions.preview) return;
		setFeedback(null);
		try {
			const res = await testSendMutation.mutateAsync({
				id: campaign.id,
				locale,
			});
			setFeedback({
				message: t`Test email sent to ${res.sentTo}.`,
				tone: "green",
			});
		} catch (err) {
			setFeedback({
				message:
					err instanceof Error ? err.message : t`Could not send test email.`,
				tone: "red",
			});
		}
	};

	const handleRequestApproval = async () => {
		if (!actions.submit || !campaign || blockedAudience) return;
		const saved = changed ? await handleSaveDraft() : campaign;
		if (!saved || saved.id !== campaign.id || saved.status !== "draft") return;
		setFeedback(null);
		try {
			await requestApprovalMutation.mutateAsync({ id: saved.id });
			setFeedback({
				message: t`Submitted for second-person review and approval.`,
				tone: "green",
			});
		} catch (err) {
			setFeedback({
				message:
					err instanceof Error
						? err.message
						: t`Could not submit campaign for approval.`,
				tone: "red",
			});
		}
	};

	const handleApprove = async (decision: "approve" | "reject") => {
		if (
			!campaign ||
			!(decision === "approve" ? actions.approve : actions.reject)
		)
			return;
		setFeedback(null);
		try {
			await approveMutation.mutateAsync({
				id: campaign.id,
				payload: {
					decision,
					urgentSelfApprovalReason:
						decision === "approve" && isCreator
							? urgentReason.trim()
							: undefined,
				},
			});
			setFeedback({
				message:
					decision === "approve"
						? t`Campaign approved and ready to send.`
						: t`Campaign returned to draft.`,
				tone: "green",
			});
		} catch (err) {
			setFeedback({
				message:
					err instanceof Error ? err.message : t`Could not record decision.`,
				tone: "red",
			});
		}
	};

	const confirmAction = async () => {
		if (!review || busy) return;
		if (review.action === "discard") {
			onClose();
			return;
		}
		if (
			!campaign ||
			review.version !== campaign.updatedAt ||
			detailQuery.isFetching
		) {
			setFeedback({
				message: t`The campaign changed. Check the latest version before continuing.`,
				tone: "red",
			});
			setReview(null);
			return;
		}
		setFeedback(null);
		try {
			switch (review.action) {
				case "deliver": {
					const scheduledAt = deliveryTime(scheduledAtInput, Date.now());
					if (
						!actions.deliver ||
						scheduledAt === undefined ||
						review.when !== scheduledAt
					) {
						setFeedback({
							message: t`Check the schedule and choose a future time.`,
							tone: "red",
						});
						return;
					}
					await sendMutation.mutateAsync({
						id: campaign.id,
						payload: { scheduledAt },
					});
					setFeedback({
						message: scheduledAt
							? t`Campaign scheduled for ${formatDateTime(scheduledAt)}.`
							: t`Campaign queued for delivery.`,
						tone: "green",
					});
					break;
				}
				case "delete":
					if (actions.remove) {
						await deleteMutation.mutateAsync(campaign.id);
						onClose();
					}
					break;
				case "cancel":
					if (actions.cancel)
						await cancelMutation.mutateAsync({ id: campaign.id });
					break;
				case "resume":
					if (actions.resume && review.when !== resumeTime()) {
						setFeedback({
							message: t`The scheduled time has passed. Review again before resuming immediately.`,
							tone: "red",
						});
					} else if (actions.resume)
						await resumeMutation.mutateAsync(campaign.id);
					break;
			}
		} catch (err) {
			setFeedback({
				message:
					err instanceof Error
						? err.message
						: t`The campaign could not be updated.`,
				tone: "red",
			});
		} finally {
			setReview(null);
		}
	};
	const campaignTitle = campaign?.title ?? draft.title;
	const confirmation =
		review?.action === "deliver"
			? {
					label: review.when ? t`Schedule send` : t`Send now`,
					message: review.when
						? t`Schedule “${campaignTitle}” for ${formatDateTime(review.when)} (${Intl.DateTimeFormat().resolvedOptions().timeZone})? Eligibility is checked at delivery.`
						: t`Send “${campaignTitle}” now to eligible recipients? Delivered messages cannot be recalled.`,
				}
			: review?.action === "delete"
				? {
						label: t`Delete draft`,
						message: t`Delete “${campaignTitle}” and its unsaved changes?`,
					}
				: review?.action === "cancel"
					? {
							label: t`Cancel send`,
							message: t`Stop “${campaignTitle}”? Messages already delivered cannot be recalled.`,
						}
					: review?.action === "resume"
						? {
								label: t`Resume`,
								message: review.when
									? t`Resume “${campaignTitle}” on ${formatDateTime(review.when)}?`
									: t`Resume sending “${campaignTitle}” to the remaining recipients now?`,
							}
						: {
								label: t`Discard changes`,
								message: t`Close the editor and discard your unsaved changes?`,
							};

	const handleInsertVariable = (token: string) => {
		setDraft((prev) => ({
			...prev,
			bodyMarkdownByLocale: {
				...prev.bodyMarkdownByLocale,
				[locale]: `${prev.bodyMarkdownByLocale[locale] ?? ""}${token}`,
			},
		}));
	};

	const currentCta = draft.ctaByLocale[locale] ?? { label: "", url: "" };
	const setCurrentCta = (patch: Partial<LocalizedCta>) => {
		const next: LocalizedCta = { ...currentCta, ...patch };
		setDraft((prev) => {
			const updated = { ...prev.ctaByLocale };
			if (!next.label.trim() && !next.url.trim()) {
				delete updated[locale];
			} else {
				updated[locale] = next;
			}
			return { ...prev, ctaByLocale: updated };
		});
	};

	const updateFilter = (patch: Partial<AudienceFilterSpec>) => {
		setDraft((prev) => ({
			...prev,
			audienceFilter: { ...prev.audienceFilter, ...patch },
		}));
	};

	const classification = (
		<Box p="md" style={SURFACE_BOX}>
			<Stack gap="md">
				<Title order={5}>
					<Trans>Message classification</Trans>
				</Title>

				<TextInput
					label={t`Internal campaign title`}
					placeholder={t`e.g. Sub-processor notice: Lettermint EU`}
					disabled={!isEditable}
					value={draft.title}
					onChange={(e) =>
						setDraft((prev) => ({
							...prev,
							title: e.target.value,
						}))
					}
				/>

				<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
					<Select
						label={t`Message class`}
						disabled={!isEditable}
						value={draft.messageClass}
						onChange={(v) => {
							if (v === "service" || v === "product" || v === "marketing") {
								setDraft((prev) => ({
									...prev,
									audienceFilter:
										v !== "service" &&
										prev.audienceFilter.includeGovernanceContacts
											? {
													...prev.audienceFilter,
													includeGovernanceContacts: false,
												}
											: prev.audienceFilter,
									messageClass: v,
									topic:
										v === "service" ? null : (prev.topic ?? "product_updates"),
								}));
							}
						}}
						data={EMAIL_MESSAGE_CLASSES.map((c) => ({
							label: messageClassLabel(c),
							value: c,
						}))}
					/>

					{draft.messageClass !== "service" && (
						<Select
							label={t`Subscription topic`}
							disabled={!isEditable}
							value={draft.topic ?? "product_updates"}
							onChange={(v) => {
								if (v) {
									setDraft((prev) => ({
										...prev,
										topic: v as EmailTopic,
									}));
								}
							}}
							data={EMAIL_TOPICS.map((topic) => ({
								label: topicLabel(topic),
								value: topic,
							}))}
						/>
					)}
				</SimpleGrid>

				<Alert
					color={draft.messageClass === "service" ? "primary" : "gray"}
					icon={<ShieldCheck size={16} weight="light" />}
				>
					<Text size="xs">{messageClassHelperText(draft.messageClass)}</Text>
				</Alert>

				{campaign?.linkedResourceId && (
					<Group gap="xs">
						<Badge
							size="sm"
							variant="outline"
							color="primary"
							styles={NO_TRUNCATE_BADGE_STYLES}
						>
							<Trans>Linked to resource version</Trans>
						</Badge>
						<Text size="xs" c="dimmed">
							{campaign.linkedResourceId}
						</Text>
					</Group>
				)}

				<Group gap="md" wrap="wrap">
					<Checkbox
						label={t`Also publish as an in-app announcement`}
						disabled={!isEditable}
						checked={draft.alsoPublishAnnouncement}
						onChange={(e) =>
							setDraft((prev) => ({
								...prev,
								alsoPublishAnnouncement: e.target.checked,
							}))
						}
					/>
					<Checkbox
						label={t`Ignore 2-per-7-day frequency cap`}
						disabled={!isEditable}
						checked={draft.ignoreFrequencyCap}
						onChange={(e) =>
							setDraft((prev) => ({
								...prev,
								ignoreFrequencyCap: e.target.checked,
							}))
						}
					/>
				</Group>

				<TextInput
					label={t`Reply-to email (optional)`}
					placeholder="support@dembrane.com"
					disabled={!isEditable}
					value={draft.replyToEmail}
					onChange={(e) =>
						setDraft((prev) => ({
							...prev,
							replyToEmail: e.target.value,
						}))
					}
				/>
			</Stack>
		</Box>
	);

	return (
		<Drawer
			opened={campaignId !== null}
			onClose={requestClose}
			position="right"
			size="85%"
			title={
				<Group gap="sm" wrap="wrap">
					<Title order={4}>
						{isNew
							? t`New announcement`
							: (campaign?.title ?? t`Campaign composer`)}
					</Title>
					{campaign && <CampaignStatusBadge status={campaign.status} />}
					<MessageClassBadge messageClass={draft.messageClass} />
					<TopicBadge
						topic={draft.messageClass === "service" ? null : draft.topic}
					/>
				</Group>
			}
		>
			{!isNew && detailQuery.isLoading ? (
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Loading campaign...</Trans>
					</Text>
				</Group>
			) : !isNew && (detailQuery.isError || !campaign) ? (
				<LoadFailure retry={() => void detailQuery.refetch()} />
			) : (
				<Stack gap="lg">
					{campaign?.pausedReason && (
						<Alert color="red" icon={<Warning size={16} weight="light" />}>
							<Text size="sm">
								<Trans>Paused reason: {campaign.pausedReason}</Trans>
							</Text>
						</Alert>
					)}

					{feedback && (
						<Alert
							color={feedback.tone}
							icon={
								feedback.tone === "green" ? (
									<CheckCircle size={16} weight="light" />
								) : (
									<Warning size={16} weight="light" />
								)
							}
						>
							{feedback.message}
						</Alert>
					)}

					{isDeliveryView && campaign ? (
						<Tabs
							value={drawerTab}
							onChange={(v) => {
								if (v === "delivery" || v === "content") setDrawerTab(v);
							}}
						>
							<Tabs.List mb="md">
								<Tabs.Tab value="delivery">
									<Trans>Delivery log</Trans>
								</Tabs.Tab>
								<Tabs.Tab value="content">
									<Trans>Campaign setup & preview</Trans>
								</Tabs.Tab>
							</Tabs.List>

							<Tabs.Panel value="delivery">
								<CampaignDeliveryLogPanel
									campaign={campaign}
									sends={campaignSendsQuery.data?.sends ?? []}
									total={campaignSendsQuery.data?.total ?? 0}
									isLoading={campaignSendsQuery.isLoading}
									isError={campaignSendsQuery.isError}
									statusFilter={sendStatusFilter}
									onStatusFilterChange={setSendStatusFilter}
								/>
							</Tabs.Panel>

							<Tabs.Panel value="content">
								<Grid gutter="lg" align="flex-start">
									{/* Left column (60%): campaign setup, audience builder, bilingual content */}
									<Grid.Col span={{ base: 12, lg: 7 }}>
										<Stack gap="lg">
											{classification}
											<Box p="md" style={SURFACE_BOX}>
												<Stack gap="sm">
													<Title order={5}>
														<Trans>Audience</Trans>
													</Title>
													<AudienceRules
														disabled
														filter={draft.audienceFilter}
														service={draft.messageClass === "service"}
														usesView={usesView}
														applied={draft.audienceFilter}
														onChange={updateFilter}
													/>
												</Stack>
											</Box>
										</Stack>
									</Grid.Col>

									<Grid.Col span={{ base: 12, lg: 5 }}>
										<Box p="md" style={SURFACE_BOX}>
											<Stack gap="sm">
												<Group
													justify="space-between"
													align="center"
													wrap="wrap"
												>
													<Group gap="xs">
														<EnvelopeSimple size={16} weight="light" />
														<Title order={5}>
															<Trans>Branded email preview</Trans>
														</Title>
													</Group>
													<SegmentedControl
														size="xs"
														value={locale}
														onChange={(v) => {
															if (v === "en-US" || v === "nl-NL") setLocale(v);
														}}
														data={[
															{ label: "EN", value: "en-US" },
															{ label: "NL", value: "nl-NL" },
														]}
													/>
												</Group>
												{renderedPreview ? (
													<Stack gap="xs">
														<Text size="xs" c="dimmed">
															<Trans>
																Subject: <b>{renderedPreview.subject}</b> (
																{renderedPreview.locale})
															</Trans>
														</Text>
														<iframe
															title={t`Rendered email preview`}
															sandbox=""
															srcDoc={renderedPreview.html}
															style={{
																border: "1px solid var(--app-quiet)",
																height: "460px",
																width: "100%",
															}}
														/>
													</Stack>
												) : (
													<Group gap="sm">
														<Loader size="xs" />
														<Text size="xs" c="dimmed">
															{!canDraft
																? t`Rendered previews require drafting access.`
																: preview.error
																	? t`Could not render the saved message.`
																	: t`Preparing preview…`}
														</Text>
													</Group>
												)}
											</Stack>
										</Box>
									</Grid.Col>
								</Grid>
							</Tabs.Panel>
						</Tabs>
					) : (
						<Grid gutter="lg" align="flex-start">
							{/* Left column (60%): campaign setup, audience builder, bilingual content */}
							<Grid.Col span={{ base: 12, lg: 7 }}>
								<Stack gap="lg">
									{classification}

									{/* Audience builder */}
									<Box p="md" style={SURFACE_BOX}>
										<Stack gap="md">
											<Group justify="space-between" align="center" wrap="wrap">
												<Title order={5}>
													<Trans>Audience</Trans>
												</Title>
												<SegmentedControl
													size="xs"
													disabled={!isEditable || (!source.read && !usesView)}
													value={audienceMode}
													onChange={(v) => {
														if (v === "filters" || v === "saved_view") {
															setAudienceMode(v);
														}
													}}
													data={[
														{ label: t`Filter rules`, value: "filters" },
														{ label: t`Saved view`, value: "saved_view" },
													]}
												/>
											</Group>

											<AudienceRules
												filter={draft.audienceFilter}
												onChange={updateFilter}
												disabled={!isEditable}
												usesView={usesView}
												applied={
													frozenView
														? draft.audienceFilter
														: audiencePreview?.appliedFilter
												}
												invalidView={audience.invalidView}
												service={draft.messageClass === "service"}
											>
												{usesView && (
													<AudienceViewSelect
														source={source}
														disabled={!isEditable}
														frozen={frozenView}
														onChange={(savedViewId) =>
															setDraft((prev) => ({ ...prev, savedViewId }))
														}
													/>
												)}
											</AudienceRules>
										</Stack>
									</Box>

									{/* Bilingual content editor */}
									<Box p="md" style={SURFACE_BOX}>
										<Stack gap="md">
											<Group justify="space-between" align="center" wrap="wrap">
												<Title order={5}>
													<Trans>Content</Trans>
												</Title>
												<SegmentedControl
													size="xs"
													value={locale}
													onChange={(v) => {
														if (v === "en-US" || v === "nl-NL") setLocale(v);
													}}
													data={[
														{
															label: draft.subjectByLocale["en-US"]
																? "English (en-US) · ready"
																: "English (en-US) · required",
															value: "en-US",
														},
														{
															label: draft.subjectByLocale["nl-NL"]
																? "Dutch (nl-NL) · ready"
																: "Dutch (nl-NL)",
															value: "nl-NL",
														},
													]}
												/>
											</Group>

											<TextInput
												label={t`Subject line (${locale})`}
												placeholder={t`Write a clear subject line`}
												disabled={!isEditable}
												value={draft.subjectByLocale[locale] ?? ""}
												onChange={(e) =>
													setDraft((prev) => ({
														...prev,
														subjectByLocale: {
															...prev.subjectByLocale,
															[locale]: e.target.value,
														},
													}))
												}
											/>

											<TextInput
												label={t`Inbox preview text (${locale})`}
												placeholder={t`Short summary shown next to the subject line`}
												disabled={!isEditable}
												value={draft.previewByLocale[locale] ?? ""}
												onChange={(e) =>
													setDraft((prev) => ({
														...prev,
														previewByLocale: {
															...prev.previewByLocale,
															[locale]: e.target.value,
														},
													}))
												}
											/>

											<Stack gap="xs">
												<Textarea
													label={t`Body Markdown (${locale})`}
													placeholder={t`Hello {{first_name}}, ...`}
													disabled={!isEditable}
													minRows={8}
													autosize
													maxRows={16}
													value={draft.bodyMarkdownByLocale[locale] ?? ""}
													onChange={(e) =>
														setDraft((prev) => ({
															...prev,
															bodyMarkdownByLocale: {
																...prev.bodyMarkdownByLocale,
																[locale]: e.target.value,
															},
														}))
													}
												/>
												<Group gap="xs" wrap="wrap" align="center">
													<Text size="xs" c="dimmed">
														<Trans>Insert variable:</Trans>
													</Text>
													{MERGE_VARIABLES.map((token) => (
														<Button
															key={token}
															size="xs"
															variant="default"
															disabled={!isEditable}
															onClick={() => handleInsertVariable(token)}
														>
															{token}
														</Button>
													))}
												</Group>
											</Stack>

											<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
												<TextInput
													label={t`Call-to-action label (optional)`}
													placeholder={t`Read the updated terms`}
													disabled={!isEditable}
													value={currentCta.label}
													onChange={(e) =>
														setCurrentCta({ label: e.target.value })
													}
												/>
												<TextInput
													label={t`Call-to-action URL (optional)`}
													placeholder="https://www.dembrane.com/trust"
													disabled={!isEditable}
													value={currentCta.url}
													onChange={(e) =>
														setCurrentCta({ url: e.target.value })
													}
												/>
											</SimpleGrid>
										</Stack>
									</Box>
								</Stack>
							</Grid.Col>

							{canDraft ? (
								<Grid.Col span={{ base: 12, lg: 5 }}>
									<Stack gap="lg">
										{/* Audience eligibility card */}
										<Box p="md" style={SURFACE_BOX}>
											<Stack gap="sm">
												<Group justify="space-between" align="center">
													<Group gap="xs">
														<Users size={16} weight="light" />
														<Title order={5}>
															<Trans>Audience eligibility</Trans>
														</Title>
													</Group>
													<Button
														size="xs"
														variant="default"
														leftSection={
															<ArrowsClockwise size={16} weight="light" />
														}
														loading={audience.pending}
														disabled={!loadAudience}
														onClick={audience.refresh}
													>
														<Trans>Check eligibility</Trans>
													</Button>
												</Group>

												{audiencePreview ? (
													<AudienceEstimate preview={audiencePreview} />
												) : (
													<Text size="sm" c="dimmed">
														{missingAudience
															? t`Select a saved view or use filter rules.`
															: audience.error
																? t`Could not check the audience. Try again.`
																: t`Checking eligibility…`}
													</Text>
												)}
											</Stack>
										</Box>

										{/* Rendered branded email preview */}
										<Box p="md" style={SURFACE_BOX}>
											<Stack gap="sm">
												<Group
													justify="space-between"
													align="center"
													wrap="wrap"
												>
													<Group gap="xs">
														<EnvelopeSimple size={16} weight="light" />
														<Title order={5}>
															<Trans>Branded email preview</Trans>
														</Title>
													</Group>
													<Group gap="xs" data-joined="">
														<Button
															size="xs"
															variant={
																previewViewport === "desktop"
																	? "filled"
																	: "default"
															}
															onClick={() => setPreviewViewport("desktop")}
															aria-label={t`Desktop width`}
														>
															<Desktop size={16} weight="light" />
														</Button>
														<Button
															size="xs"
															variant={
																previewViewport === "phone"
																	? "filled"
																	: "default"
															}
															onClick={() => setPreviewViewport("phone")}
															aria-label={t`Phone width`}
														>
															<DeviceMobile size={16} weight="light" />
														</Button>
													</Group>
												</Group>

												{audiencePreview &&
													audiencePreview.sampleRecipients.length > 0 && (
														<Select
															label={t`Preview as recipient`}
															size="xs"
															value={selectedSampleEmail}
															onChange={(v) => setSelectedSampleEmail(v ?? "")}
															data={audiencePreview.sampleRecipients.map(
																(r) => ({
																	label: r.orgName
																		? `${r.email} (${r.orgName})`
																		: r.email,
																	value: r.email,
																}),
															)}
														/>
													)}

												<Group gap="sm">
													<Button
														size="xs"
														variant="default"
														loading={preview.pending}
														disabled={!loadPreview}
														onClick={preview.refresh}
													>
														<Trans>Render preview</Trans>
													</Button>
													{campaign && (
														<Button
															size="xs"
															variant="default"
															leftSection={
																<PaperPlaneTilt size={16} weight="light" />
															}
															loading={testSendMutation.isPending}
															disabled={!actions.preview}
															onClick={handleSendTest}
														>
															<Trans>Send test to myself</Trans>
														</Button>
													)}
												</Group>

												{(isNew || changed) && (
													<Text size="xs" c="dimmed">
														<Trans>
															Save draft to include your latest unsaved content
															edits in the rendered preview.
														</Trans>
													</Text>
												)}

												{renderedPreview?.unknownVariables &&
													renderedPreview.unknownVariables.length > 0 && (
														<Alert color="red">
															<Trans>
																Unknown merge variables detected:{" "}
																{renderedPreview.unknownVariables.join(", ")}
															</Trans>
														</Alert>
													)}

												{renderedPreview ? (
													<Stack gap="xs">
														<Text size="xs" c="dimmed">
															<Trans>
																Subject: <b>{renderedPreview.subject}</b> (
																{renderedPreview.locale})
															</Trans>
														</Text>
														<Box
															style={{
																background: "var(--app-background)",
																margin: "0 auto",
																maxWidth:
																	previewViewport === "phone"
																		? "375px"
																		: "100%",
																width: "100%",
															}}
														>
															<iframe
																title={t`Rendered email preview`}
																sandbox=""
																srcDoc={renderedPreview.html}
																style={{
																	border: "1px solid var(--app-quiet)",
																	height: "460px",
																	width: "100%",
																}}
															/>
														</Box>
													</Stack>
												) : (
													<Text size="xs" c="dimmed">
														{preview.error
															? t`Could not render the saved message. Try again.`
															: loadPreview
																? t`Preparing preview…`
																: null}
													</Text>
												)}
											</Stack>
										</Box>
									</Stack>
								</Grid.Col>
							) : (
								<Grid.Col span={{ base: 12, lg: 5 }}>
									<Text size="sm">
										<Trans>
											Audience checks, rendered previews and test messages
											require drafting access.
										</Trans>
									</Text>
								</Grid.Col>
							)}
						</Grid>
					)}
					<Box pt="md" style={HAIRLINE_TOP}>
						<Stack gap="md">
							{stale && campaign && (
								<Alert color="orange" role="alert">
									<Trans>
										The saved campaign has changed. Copy any edits you need
										before loading the new version.
									</Trans>
									<Button
										size="xs"
										variant="default"
										onClick={() => loadSaved(campaign)}
									>
										<Trans>Discard my edits and load latest</Trans>
									</Button>
								</Alert>
							)}
							{changed &&
								!stale &&
								(campaign?.status === "pending_approval" ||
									campaign?.status === "approved") && (
									<Alert color="orange" role="status">
										<Trans>
											Saving these changes returns the campaign to draft. It
											will need a new approval.
										</Trans>
									</Alert>
								)}
							{campaign?.status === "pending_approval" && isCreator && (
								<Alert
									color="limeYellow"
									icon={<ShieldCheck size={16} weight="light" />}
								>
									<Stack gap="xs">
										<Text size="sm">
											<Trans>
												Because you created this campaign, another staff member
												with send permission must approve it.
											</Trans>
										</Text>
										{actions.review && campaign.messageClass === "service" && (
											<TextInput
												label={t`Urgent service notice exception`}
												description={t`Give a reason of at least ${urgentReasonMinimum} characters. This will be logged.`}
												maxLength={2000}
												value={urgentReason}
												onChange={(e) => setUrgentReason(e.target.value)}
											/>
										)}
									</Stack>
								</Alert>
							)}
							{campaign?.status === "approved" && canDeliver && (
								<Group gap="md" align="flex-end" wrap="wrap">
									<TextInput
										type="datetime-local"
										label={t`Optional schedule time`}
										disabled={busy || changed}
										description={
											Intl.DateTimeFormat().resolvedOptions().timeZone
										}
										value={scheduledAtInput}
										onChange={(e) => setScheduledAtInput(e.target.value)}
										error={
											when === undefined
												? t`Choose a future time or clear the schedule.`
												: undefined
										}
									/>
									<Text size="xs" c="dimmed">
										<Trans>
											The audience is checked again when delivery starts.
										</Trans>
									</Text>
								</Group>
							)}
							{missingAudience && !source.pending && (
								<Text role="alert" c="red" size="sm">
									<Trans>Select a saved view or use filter rules.</Trans>
								</Text>
							)}
							<Group gap="sm" wrap="wrap">
								{actions.edit &&
									(campaign?.status === "draft" || isNew || changed) && (
										<Button
											disabled={!actions.save || blockedAudience}
											variant="default"
											leftSection={<FloppyDisk size={16} weight="light" />}
											loading={
												createMutation.isPending || updateMutation.isPending
											}
											onClick={handleSaveDraft}
										>
											<Trans>Save draft</Trans>
										</Button>
									)}
								{campaign?.status === "draft" && canDraft && (
									<Button
										disabled={!actions.submit || blockedAudience}
										leftSection={<ShieldCheck size={16} weight="light" />}
										loading={requestApprovalMutation.isPending}
										onClick={handleRequestApproval}
									>
										{changed
											? t`Save and submit for approval`
											: t`Submit for approval`}
									</Button>
								)}
								{actions.review && (
									<>
										<Button
											disabled={!actions.approve}
											leftSection={<CheckCircle size={16} weight="light" />}
											loading={approveMutation.isPending}
											onClick={() => handleApprove("approve")}
										>
											<Trans>Approve campaign</Trans>
										</Button>
										<Button
											variant="default"
											disabled={!actions.reject}
											leftSection={<XCircle size={16} weight="light" />}
											onClick={() => handleApprove("reject")}
										>
											<Trans>Return to draft</Trans>
										</Button>
									</>
								)}
								{campaign?.status === "approved" && canDeliver && (
									<Button
										disabled={!actions.deliver || when === undefined}
										leftSection={<PaperPlaneTilt size={16} weight="light" />}
										loading={sendMutation.isPending}
										onClick={() =>
											setReview({
												action: "deliver",
												version: campaign.updatedAt,
												when,
											})
										}
									>
										{scheduledAtInput ? t`Schedule send` : t`Send now`}
									</Button>
								)}
								{actions.pause && campaign && (
									<Button
										variant="default"
										leftSection={<Pause size={16} weight="light" />}
										onClick={() =>
											pauseMutation.mutate(
												{ id: campaign.id },
												{
													onError: () =>
														setFeedback({
															message: t`The campaign could not be paused. Check its current status.`,
															tone: "red",
														}),
												},
											)
										}
									>
										<Trans>Pause</Trans>
									</Button>
								)}
								{actions.resume && campaign && (
									<Button
										leftSection={<Play size={16} weight="light" />}
										onClick={() =>
											setReview({
												action: "resume",
												version: campaign.updatedAt,
												when: resumeTime(),
											})
										}
									>
										<Trans>Resume</Trans>
									</Button>
								)}
								{actions.cancel && campaign && (
									<Button
										variant="subtle"
										color="red"
										onClick={() =>
											setReview({
												action: "cancel",
												version: campaign.updatedAt,
											})
										}
									>
										<Trans>Cancel send</Trans>
									</Button>
								)}
								{actions.remove && campaign && (
									<Button
										variant="subtle"
										color="red"
										leftSection={<Trash size={16} weight="light" />}
										onClick={() =>
											setReview({
												action: "delete",
												version: campaign.updatedAt,
											})
										}
									>
										<Trans>Delete draft</Trans>
									</Button>
								)}
								<Button
									variant="subtle"
									color="gray"
									disabled={busy}
									onClick={requestClose}
								>
									<Trans>Close</Trans>
								</Button>
							</Group>
						</Stack>
					</Box>
					{review && (
						<ConfirmModal
							opened
							focusBody
							onClose={() => {
								if (!busy) setReview(null);
							}}
							loading={busy}
							onConfirm={confirmAction}
							title={confirmation.label}
							message={confirmation.message}
							confirmLabel={confirmation.label}
							cancelLabel={t`Go back`}
							confirmColor={
								review.action === "deliver" || review.action === "resume"
									? "primary"
									: "red"
							}
						/>
					)}
				</Stack>
			)}
		</Drawer>
	);
}

function CampaignDeliveryLogPanel({
	campaign,
	sends,
	total,
	isLoading,
	isError,
	statusFilter,
	onStatusFilterChange,
}: {
	campaign: EmailCampaignDto;
	sends: readonly EmailSendDto[];
	total: number;
	isLoading: boolean;
	isError: boolean;
	statusFilter: EmailSendStatus | "";
	onStatusFilterChange: (next: EmailSendStatus | "") => void;
}) {
	const summaryItems: StatStripItem[] = [
		{
			hint: t`Eligible at dispatch`,
			id: "send-recipients",
			label: t`Recipients`,
			value: campaign.recipientCount,
		},
		{
			hint: t`Handed off to provider`,
			id: "send-sent",
			label: t`Sent`,
			tone: campaign.sentCount > 0 ? "positive" : "default",
			value: campaign.sentCount,
		},
		{
			hint: t`Skipped by consent or suppression`,
			id: "send-suppressed",
			label: t`Suppressed`,
			value: campaign.suppressedCount,
		},
		{
			hint: t`Delivery errors or bounces`,
			id: "send-failed",
			label: t`Failed`,
			tone: campaign.failedCount > 0 ? "danger" : "default",
			value: campaign.failedCount,
		},
	];

	const sendColumns = useMemo<StaffColumnDef<EmailSendDto>[]>(
		() => [
			{
				accessor: (send) => send.recipientEmail ?? t`Scrubbed recipient`,
				id: "recipient",
				isPrimary: true,
				kind: "text",
				label: t`Recipient`,
				render: (send) => (
					<Text size="sm">{send.recipientEmail ?? t`Scrubbed recipient`}</Text>
				),
				width: 240,
			},
			{
				accessor: (send) => send.locale,
				id: "locale",
				kind: "text",
				label: t`Locale`,
				render: (send) => (
					<Text size="xs" c="dimmed">
						{send.locale}
					</Text>
				),
				width: 90,
			},
			{
				accessor: (send) => send.status,
				id: "status",
				kind: "text",
				label: t`Status`,
				render: (send) => <SendStatusBadge status={send.status} />,
				width: 120,
			},
			{
				accessor: (send) => send.sentAt ?? send.createdAt ?? null,
				id: "sent_at",
				kind: "date",
				label: t`Sent at`,
				render: (send) => (
					<Text size="xs" c="dimmed" style={TABULAR_NOWRAP}>
						{formatDateTime(send.sentAt ?? send.createdAt)}
					</Text>
				),
				width: 170,
			},
			{
				accessor: (send) => send.errorMessage ?? send.provider ?? "",
				id: "details",
				kind: "text",
				label: t`Details`,
				render: (send) => (
					<Text size="xs" c="dimmed" lineClamp={1}>
						{send.errorMessage ?? send.provider ?? "-"}
					</Text>
				),
				width: 240,
			},
		],
		[],
	);

	return (
		<Stack gap="lg">
			<StatStrip
				items={summaryItems}
				ariaLabel={t`Campaign delivery summary`}
			/>

			<Box p="md" style={SURFACE_BOX}>
				<Stack gap="md">
					<Group justify="space-between" align="flex-end" wrap="wrap">
						<Stack gap={0}>
							<Title order={5}>
								<Trans>Recipient delivery log</Trans>
							</Title>
							<Text size="xs" c="dimmed" style={TABULAR}>
								{t`${sends.length} of ${total} send records shown`}
							</Text>
						</Stack>
						<Select
							label={t`Filter by status`}
							w={200}
							value={statusFilter}
							onChange={(v) =>
								onStatusFilterChange((v ?? "") as EmailSendStatus | "")
							}
							data={[
								{ label: t`All statuses`, value: "" },
								{ label: t`Queued`, value: "queued" },
								{ label: t`Sent`, value: "sent" },
								{ label: t`Suppressed`, value: "suppressed" },
								{ label: t`Failed`, value: "failed" },
								{ label: t`Bounced`, value: "bounced" },
								{ label: t`Complained`, value: "complained" },
							]}
						/>
					</Group>

					{isLoading ? (
						<Group gap="sm">
							<Loader size="xs" />
							<Text size="sm" c="dimmed">
								<Trans>Loading delivery records...</Trans>
							</Text>
						</Group>
					) : isError ? (
						<Alert color="red">
							<Trans>Could not load recipient delivery records.</Trans>
						</Alert>
					) : sends.length === 0 ? (
						<Text size="sm" c="dimmed">
							<Trans>No delivery records match this status filter.</Trans>
						</Text>
					) : (
						<StaffDataView
							objectKey="campaign_sends"
							urlNamespace="campaign_sends"
							rows={sends}
							columns={sendColumns}
							getRowId={(send) => send.id}
							enableRemoteViews={false}
							enableCsvExport
							searchPlaceholder={t`Search recipients, status, details...`}
							emptyTitle={t`No delivery records`}
							emptyDescription={t`Recipient delivery records will appear here.`}
						/>
					)}
				</Stack>
			</Box>
		</Stack>
	);
}
