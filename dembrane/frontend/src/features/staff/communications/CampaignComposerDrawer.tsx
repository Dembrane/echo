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
	MultiSelect,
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
import { useEffect, useMemo, useRef, useState } from "react";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { useSavedViews } from "@/features/staff/views/api";
import { useV2Me } from "@/hooks/useV2Me";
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
	type EmailSendDto,
	type EmailSendStatus,
	type EmailTopic,
	type LocalizedCta,
	previewCampaignAudience,
	previewCampaignRender,
	type RenderedEmailPreviewResponse,
	useApproveCampaign,
	useCampaign,
	useCampaignSends,
	useCancelCampaign,
	useCreateCampaign,
	useDeleteCampaign,
	usePauseCampaign,
	usePreviewCampaignAudience,
	usePreviewCampaignRender,
	useResumeCampaign,
	useSendCampaignNow,
	useSendCampaignTest,
	useSubmitCampaignForApproval,
	useUpdateCampaign,
} from "./api";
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

export function CampaignComposerDrawer({
	campaignId,
	onClose,
	onCreated,
}: CampaignComposerDrawerProps) {
	const isNew = campaignId === "new";
	const detailQuery = useCampaign(isNew ? null : campaignId);
	const campaign = detailQuery.data?.campaign ?? null;
	const { data: me } = useV2Me();

	const orgViewsQuery = useSavedViews("organisations");
	const savedViews = orgViewsQuery.data ?? [];

	const [draft, setDraft] = useState<ComposerDraftState>(emptyDraft);
	const [locale, setLocale] = useState<"en-US" | "nl-NL">("en-US");
	const [audienceMode, setAudienceMode] = useState<"filters" | "saved_view">(
		"filters",
	);
	const [previewViewport, setPreviewViewport] = useState<"desktop" | "phone">(
		"desktop",
	);
	const [selectedSampleEmail, setSelectedSampleEmail] = useState<string>("");
	const [audiencePreview, setAudiencePreview] =
		useState<AudiencePreviewResponse | null>(null);
	const [renderedPreview, setRenderedPreview] =
		useState<RenderedEmailPreviewResponse | null>(null);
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
	const [autoAudiencePending, setAutoAudiencePending] = useState(false);
	const [autoRenderPending, setAutoRenderPending] = useState(false);

	const createMutation = useCreateCampaign();
	const updateMutation = useUpdateCampaign();
	const deleteMutation = useDeleteCampaign();
	const audiencePreviewMutation = usePreviewCampaignAudience();
	const renderPreviewMutation = usePreviewCampaignRender();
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

	useEffect(() => {
		if (isNew) {
			setDraft(emptyDraft());
			setAudienceMode("filters");
			setAudiencePreview(null);
			setRenderedPreview(null);
			setFeedback(null);
			setUrgentReason("");
			setScheduledAtInput("");
			setSelectedSampleEmail("");
			setSendStatusFilter("");
			setDrawerTab("content");
		} else if (campaign) {
			setDraft(draftFromCampaign(campaign));
			setAudienceMode(campaign.savedViewId ? "saved_view" : "filters");
			setFeedback(null);
			setUrgentReason("");
			setScheduledAtInput(
				campaign.scheduledAt ? campaign.scheduledAt.slice(0, 16) : "",
			);
			setSendStatusFilter("");
			setDrawerTab(
				campaign.status === "sending" ||
					campaign.status === "sent" ||
					campaign.status === "paused"
					? "delivery"
					: "content",
			);
		}
	}, [isNew, campaign]);

	const activeCampaignId = campaign?.id ?? null;
	const activeCampaignUpdatedAt = campaign?.updatedAt ?? null;
	const currentBody = draft.bodyMarkdownByLocale[locale] ?? "";
	const currentSubject = draft.subjectByLocale[locale] ?? "";
	const lastRenderKeyRef = useRef<string | null>(null);

	// Auto-refresh live audience eligibility (debounced 400ms on filter/class/topic change)
	useEffect(() => {
		if (campaignId === null) return;
		if (!isNew && !activeCampaignId) return;
		let cancelled = false;
		const timer = setTimeout(() => {
			setAutoAudiencePending(true);
			previewCampaignAudience({
				audienceFilter: draft.audienceFilter,
				ignoreFrequencyCap: draft.ignoreFrequencyCap,
				messageClass: draft.messageClass,
				savedViewId: audienceMode === "saved_view" ? draft.savedViewId : null,
				topic: draft.messageClass === "service" ? null : draft.topic,
			})
				.then((res) => {
					if (cancelled) return;
					setAudiencePreview(res);
					setSelectedSampleEmail((prev) =>
						prev || res.sampleRecipients.length === 0
							? prev
							: res.sampleRecipients[0].email,
					);
				})
				.catch(() => {
					// Manual "Check eligibility" surfaces errors explicitly.
				})
				.finally(() => {
					if (!cancelled) setAutoAudiencePending(false);
				});
		}, 400);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [
		campaignId,
		isNew,
		activeCampaignId,
		audienceMode,
		draft.audienceFilter,
		draft.ignoreFrequencyCap,
		draft.messageClass,
		draft.savedViewId,
		draft.topic,
	]);

	// Auto-refresh rendered email preview (debounced 400ms on locale, sample recipient, or body/subject updates)
	useEffect(() => {
		if (!activeCampaignId) return;
		const renderKey = [
			activeCampaignId,
			activeCampaignUpdatedAt ?? "",
			locale,
			selectedSampleEmail,
			currentSubject,
			currentBody,
		].join("\u001f");
		if (lastRenderKeyRef.current === renderKey) return;
		let cancelled = false;
		const timer = setTimeout(() => {
			setAutoRenderPending(true);
			previewCampaignRender(activeCampaignId, {
				locale,
				recipientEmail: selectedSampleEmail || undefined,
			})
				.then((res) => {
					if (cancelled) return;
					lastRenderKeyRef.current = renderKey;
					setRenderedPreview(res);
				})
				.catch(() => {
					// Manual "Render preview" surfaces errors explicitly.
				})
				.finally(() => {
					if (!cancelled) setAutoRenderPending(false);
				});
		}, 400);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [
		activeCampaignId,
		activeCampaignUpdatedAt,
		locale,
		selectedSampleEmail,
		currentBody,
		currentSubject,
	]);

	const hasUnsavedContentEdits = useMemo(() => {
		if (!campaign) return false;
		return (
			(draft.subjectByLocale[locale] ?? "") !==
				(campaign.subjectByLocale[locale] ?? "") ||
			(draft.bodyMarkdownByLocale[locale] ?? "") !==
				(campaign.bodyMarkdownByLocale[locale] ?? "") ||
			(draft.previewByLocale[locale] ?? "") !==
				(campaign.previewByLocale[locale] ?? "")
		);
	}, [campaign, draft, locale]);

	const currentUserIds = useMemo(() => {
		const ids = new Set<string>();
		if (me?.id) ids.add(me.id);
		if (me?.directus_user_id) ids.add(me.directus_user_id);
		if (me?.email) ids.add(me.email);
		return ids;
	}, [me]);

	const isCreator = Boolean(campaign && currentUserIds.has(campaign.createdBy));
	const canSelfApproveUrgentService =
		isCreator &&
		campaign?.messageClass === "service" &&
		urgentReason.trim().length >= 8;
	const approveDisabled = isCreator && !canSelfApproveUrgentService;

	const isEditable =
		isNew ||
		campaign?.status === "draft" ||
		campaign?.status === "pending_approval" ||
		campaign?.status === "approved";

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

	const handlePreviewAudience = async () => {
		setFeedback(null);
		try {
			const res = await audiencePreviewMutation.mutateAsync({
				audienceFilter: draft.audienceFilter,
				ignoreFrequencyCap: draft.ignoreFrequencyCap,
				messageClass: draft.messageClass,
				savedViewId: audienceMode === "saved_view" ? draft.savedViewId : null,
				topic: draft.messageClass === "service" ? null : draft.topic,
			});
			setAudiencePreview(res);
			if (!selectedSampleEmail && res.sampleRecipients.length > 0) {
				setSelectedSampleEmail(res.sampleRecipients[0].email);
			}
		} catch (err) {
			setFeedback({
				message:
					err instanceof Error
						? err.message
						: t`Could not compute audience eligibility.`,
				tone: "red",
			});
		}
	};

	const handleRenderPreview = async () => {
		setFeedback(null);
		let targetId = campaign?.id ?? null;
		if (!targetId) {
			const saved = await handleSaveDraft();
			targetId = saved?.id ?? null;
		}
		if (!targetId) return;
		try {
			const res = await renderPreviewMutation.mutateAsync({
				id: targetId,
				payload: {
					locale,
					recipientEmail: selectedSampleEmail || undefined,
				},
			});
			setRenderedPreview(res);
		} catch (err) {
			setFeedback({
				message:
					err instanceof Error
						? err.message
						: t`Could not render email preview.`,
				tone: "red",
			});
		}
	};

	const handleSendTest = async () => {
		if (!campaign) return;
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
		const saved = await handleSaveDraft();
		const targetId = saved?.id ?? campaign?.id;
		if (!targetId) return;
		try {
			await requestApprovalMutation.mutateAsync({ id: targetId });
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
		if (!campaign) return;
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

	const handleSend = async (scheduled: boolean) => {
		if (!campaign) return;
		setFeedback(null);
		try {
			const iso =
				scheduled && scheduledAtInput
					? new Date(scheduledAtInput).toISOString()
					: null;
			await sendMutation.mutateAsync({
				id: campaign.id,
				payload: { scheduledAt: iso },
			});
			setFeedback({
				message: iso
					? t`Campaign scheduled for ${formatDateTime(iso)}.`
					: t`Campaign queued for delivery.`,
				tone: "green",
			});
		} catch (err) {
			setFeedback({
				message:
					err instanceof Error ? err.message : t`Could not dispatch campaign.`,
				tone: "red",
			});
		}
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

	return (
		<Drawer
			opened={campaignId !== null}
			onClose={onClose}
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
				<Alert color="red">
					<Trans>Could not load this campaign.</Trans>
				</Alert>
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
																title: e.currentTarget.value,
															}))
														}
													/>

													<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
														<Select
															label={t`Message class`}
															disabled={!isEditable}
															value={draft.messageClass}
															onChange={(v) => {
																if (
																	v === "service" ||
																	v === "product" ||
																	v === "marketing"
																) {
																	setDraft((prev) => ({
																		...prev,
																		messageClass: v,
																		topic:
																			v === "service"
																				? null
																				: (prev.topic ?? "product_updates"),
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
														color={
															draft.messageClass === "service"
																? "primary"
																: "gray"
														}
														icon={<ShieldCheck size={16} weight="light" />}
													>
														<Text size="xs">
															{messageClassHelperText(draft.messageClass)}
														</Text>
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
																	alsoPublishAnnouncement:
																		e.currentTarget.checked,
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
																	ignoreFrequencyCap: e.currentTarget.checked,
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
																replyToEmail: e.currentTarget.value,
															}))
														}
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
															<Trans>Loading rendered preview...</Trans>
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
														title: e.currentTarget.value,
													}))
												}
											/>

											<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
												<Select
													label={t`Message class`}
													disabled={!isEditable}
													value={draft.messageClass}
													onChange={(v) => {
														if (
															v === "service" ||
															v === "product" ||
															v === "marketing"
														) {
															setDraft((prev) => ({
																...prev,
																messageClass: v,
																topic:
																	v === "service"
																		? null
																		: (prev.topic ?? "product_updates"),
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
												color={
													draft.messageClass === "service" ? "primary" : "gray"
												}
												icon={<ShieldCheck size={16} weight="light" />}
											>
												<Text size="xs">
													{messageClassHelperText(draft.messageClass)}
												</Text>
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
															alsoPublishAnnouncement: e.currentTarget.checked,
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
															ignoreFrequencyCap: e.currentTarget.checked,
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
														replyToEmail: e.currentTarget.value,
													}))
												}
											/>
										</Stack>
									</Box>

									{/* Audience builder */}
									<Box p="md" style={SURFACE_BOX}>
										<Stack gap="md">
											<Group justify="space-between" align="center" wrap="wrap">
												<Title order={5}>
													<Trans>Audience</Trans>
												</Title>
												<SegmentedControl
													size="xs"
													disabled={!isEditable}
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

											{audienceMode === "saved_view" ? (
												<Select
													label={t`Saved organisation view`}
													placeholder={t`Select a saved view`}
													disabled={!isEditable}
													clearable
													value={draft.savedViewId}
													onChange={(v) =>
														setDraft((prev) => ({
															...prev,
															savedViewId: v,
														}))
													}
													data={savedViews.map((v) => ({
														label: v.name,
														value: v.id,
													}))}
												/>
											) : (
												<Stack gap="sm">
													<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
														<Select
															label={t`Contact source`}
															disabled={!isEditable}
															value={draft.audienceFilter.base}
															onChange={(v) => {
																if (v)
																	updateFilter({ base: v as AudienceBase });
															}}
															data={[
																{
																	label: t`Organisation members`,
																	value: "org_members",
																},
																{
																	label: t`Data room people`,
																	value: "room_people",
																},
																{
																	label: t`Members and room people`,
																	value: "both",
																},
																{
																	label: t`Training attendees`,
																	value: "training_attendees",
																},
															]}
														/>
														<MultiSelect
															label={t`Organisation stages`}
															disabled={!isEditable}
															value={[
																...(draft.audienceFilter.orgStages ?? []),
															]}
															onChange={(vals) =>
																updateFilter({
																	orgStages: vals as AudienceOrgStage[],
																})
															}
															data={[
																{ label: t`Customer`, value: "customer" },
																{ label: t`Prospect`, value: "prospect" },
																{ label: t`Churned`, value: "churned" },
															]}
														/>
													</SimpleGrid>

													<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
														<MultiSelect
															label={t`Plan tiers`}
															disabled={!isEditable}
															value={[...(draft.audienceFilter.tiers ?? [])]}
															onChange={(vals) =>
																updateFilter({
																	tiers: vals as AudienceTier[],
																})
															}
															data={[
																{ label: t`Free`, value: "free" },
																{ label: t`Innovator`, value: "innovator" },
																{ label: t`Changemaker`, value: "changemaker" },
																{ label: t`Guardian`, value: "guardian" },
															]}
														/>
														<MultiSelect
															label={t`Organisation roles`}
															disabled={!isEditable}
															value={[...(draft.audienceFilter.orgRoles ?? [])]}
															onChange={(vals) =>
																updateFilter({
																	orgRoles: vals as AudienceOrgRole[],
																})
															}
															data={[
																{ label: t`Owner`, value: "owner" },
																{ label: t`Admin`, value: "admin" },
																{ label: t`Billing`, value: "billing" },
																{ label: t`Member`, value: "member" },
															]}
														/>
													</SimpleGrid>

													<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
														<MultiSelect
															label={t`Buyer-committee room labels`}
															disabled={!isEditable}
															value={[
																...(draft.audienceFilter.roomLabels ?? []),
															]}
															onChange={(vals) =>
																updateFilter({
																	roomLabels: vals as AudienceRoomLabel[],
																})
															}
															data={[
																{ label: t`Go-ahead`, value: "go_ahead" },
																{ label: t`Rollout`, value: "rollout" },
																{
																	label: t`IT and security`,
																	value: "it_security",
																},
																{
																	label: t`Privacy and AI`,
																	value: "privacy_ai",
																},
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
														<MultiSelect
															label={t`Locales`}
															disabled={!isEditable}
															value={[...(draft.audienceFilter.locales ?? [])]}
															onChange={(vals) =>
																updateFilter({ locales: vals })
															}
															data={[
																{ label: "en-US", value: "en-US" },
																{ label: "nl-NL", value: "nl-NL" },
																{ label: "de-DE", value: "de-DE" },
																{ label: "fr-FR", value: "fr-FR" },
															]}
														/>
													</SimpleGrid>

													{draft.messageClass === "service" && (
														<Checkbox
															label={t`Include billing and data owner governance contacts (DPA Art. 9.2 / GT&C Art. 15)`}
															disabled={!isEditable}
															checked={Boolean(
																draft.audienceFilter.includeGovernanceContacts,
															)}
															onChange={(e) =>
																updateFilter({
																	includeGovernanceContacts:
																		e.currentTarget.checked,
																})
															}
														/>
													)}
												</Stack>
											)}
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
															[locale]: e.currentTarget.value,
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
															[locale]: e.currentTarget.value,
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
																[locale]: e.currentTarget.value,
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
														setCurrentCta({ label: e.currentTarget.value })
													}
												/>
												<TextInput
													label={t`Call-to-action URL (optional)`}
													placeholder="https://www.dembrane.com/trust"
													disabled={!isEditable}
													value={currentCta.url}
													onChange={(e) =>
														setCurrentCta({ url: e.currentTarget.value })
													}
												/>
											</SimpleGrid>
										</Stack>
									</Box>
								</Stack>
							</Grid.Col>

							{/* Right column (40%): Live audience eligibility + rendered email preview */}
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
													loading={
														audiencePreviewMutation.isPending ||
														autoAudiencePending
													}
													onClick={handlePreviewAudience}
												>
													<Trans>Check eligibility</Trans>
												</Button>
											</Group>

											{audiencePreview ? (
												<Stack gap="sm">
													<Group gap="md" align="baseline">
														<Text size="xl" style={TABULAR}>
															<b>{audiencePreview.eligibleCount}</b>
														</Text>
														<Text size="sm" c="dimmed">
															<Trans>eligible recipients</Trans>
														</Text>
													</Group>

													{Object.keys(audiencePreview.byLocale).length > 0 && (
														<Group gap="xs" wrap="wrap">
															{Object.entries(audiencePreview.byLocale).map(
																([loc, count]) => (
																	<Badge
																		key={loc}
																		size="sm"
																		variant="outline"
																		color="gray"
																		styles={NO_TRUNCATE_BADGE_STYLES}
																	>
																		{loc}: {count}
																	</Badge>
																),
															)}
														</Group>
													)}

													<Stack gap="xs" pt="sm" style={HAIRLINE_TOP}>
														<Text size="xs" c="dimmed">
															<Trans>
																Excluded by Tw Art. 11.7 and safety guards
															</Trans>
														</Text>
														<Group gap="xs" wrap="wrap" style={TABULAR}>
															<Badge
																size="sm"
																variant="outline"
																color="gray"
																styles={NO_TRUNCATE_BADGE_STYLES}
															>
																{t`Suppressed: ${audiencePreview.excludedCounts.suppressed}`}
															</Badge>
															<Badge
																size="sm"
																variant="outline"
																color="gray"
																styles={NO_TRUNCATE_BADGE_STYLES}
															>
																{t`Unsubscribed: ${audiencePreview.excludedCounts.unsubscribedTopic}`}
															</Badge>
															<Badge
																size="sm"
																variant="outline"
																color="gray"
																styles={NO_TRUNCATE_BADGE_STYLES}
															>
																{t`Missing opt-in: ${audiencePreview.excludedCounts.missingExplicitConsent}`}
															</Badge>
															<Badge
																size="sm"
																variant="outline"
																color="gray"
																styles={NO_TRUNCATE_BADGE_STYLES}
															>
																{t`Free-tier blocked: ${audiencePreview.excludedCounts.freeTierNotEligibleForSoftOptIn}`}
															</Badge>
															<Badge
																size="sm"
																variant="outline"
																color="gray"
																styles={NO_TRUNCATE_BADGE_STYLES}
															>
																{t`Frequency cap: ${audiencePreview.excludedCounts.frequencyCapped}`}
															</Badge>
															<Badge
																size="sm"
																variant="outline"
																color="gray"
																styles={NO_TRUNCATE_BADGE_STYLES}
															>
																{t`Staff or demo: ${audiencePreview.excludedCounts.staff + audiencePreview.excludedCounts.demoOrg}`}
															</Badge>
														</Group>
													</Stack>
												</Stack>
											) : (
												<Text size="sm" c="dimmed">
													<Trans>
														Calculating how many recipients qualify under Tw
														Art. 11.7 and active suppressions...
													</Trans>
												</Text>
											)}
										</Stack>
									</Box>

									{/* Rendered branded email preview */}
									<Box p="md" style={SURFACE_BOX}>
										<Stack gap="sm">
											<Group justify="space-between" align="center" wrap="wrap">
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
															previewViewport === "phone" ? "filled" : "default"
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
														data={audiencePreview.sampleRecipients.map((r) => ({
															label: r.orgName
																? `${r.email} (${r.orgName})`
																: r.email,
															value: r.email,
														}))}
													/>
												)}

											<Group gap="sm">
												<Button
													size="xs"
													variant="default"
													loading={
														renderPreviewMutation.isPending || autoRenderPending
													}
													onClick={handleRenderPreview}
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
														onClick={handleSendTest}
													>
														<Trans>Send test to myself</Trans>
													</Button>
												)}
											</Group>

											{hasUnsavedContentEdits && (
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
																previewViewport === "phone" ? "375px" : "100%",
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
													<Trans>
														Render a live preview to inspect the dembrane
														header, footer, merge variables, and RFC 8058
														unsubscribe link.
													</Trans>
												</Text>
											)}
										</Stack>
									</Box>
								</Stack>
							</Grid.Col>
						</Grid>
					)}

					{/* Bottom action bar: Save, 2nd-person approval, send/schedule/pause */}
					<Box pt="md" style={HAIRLINE_TOP}>
						<Stack gap="md">
							{campaign?.status === "pending_approval" && isCreator && (
								<Alert
									color="limeYellow"
									icon={<ShieldCheck size={16} weight="light" />}
								>
									<Stack gap="xs">
										<Text size="sm">
											<Trans>
												Two-person approval is active. Because you created this
												campaign, another staff member with send permission must
												approve it.
											</Trans>
										</Text>
										{campaign.messageClass === "service" && (
											<TextInput
												label={t`Urgent Class A security self-approval reason (logged to staff audit)`}
												placeholder={t`Explain why urgent security notice cannot wait for second reviewer`}
												value={urgentReason}
												onChange={(e) => setUrgentReason(e.currentTarget.value)}
											/>
										)}
									</Stack>
								</Alert>
							)}

							{campaign?.status === "approved" && (
								<Group gap="md" align="flex-end" wrap="wrap">
									<TextInput
										type="datetime-local"
										label={t`Optional schedule time`}
										value={scheduledAtInput}
										onChange={(e) => setScheduledAtInput(e.currentTarget.value)}
									/>
									<Text size="xs" c="dimmed">
										<Trans>
											Approved for {campaign.recipientCount} recipients. Leave
											blank to send immediately.
										</Trans>
									</Text>
								</Group>
							)}

							<Group gap="sm" wrap="wrap">
								{isEditable && (
									<Button
										variant={
											campaign?.status === "pending_approval" ||
											campaign?.status === "approved"
												? "default"
												: "filled"
										}
										leftSection={<FloppyDisk size={16} weight="light" />}
										loading={
											createMutation.isPending || updateMutation.isPending
										}
										onClick={handleSaveDraft}
									>
										<Trans>Save draft</Trans>
									</Button>
								)}

								{(!campaign || campaign.status === "draft") && (
									<Button
										variant="default"
										leftSection={<ShieldCheck size={16} weight="light" />}
										loading={requestApprovalMutation.isPending}
										onClick={handleRequestApproval}
									>
										<Trans>Submit for 2nd-person approval</Trans>
									</Button>
								)}

								{campaign?.status === "pending_approval" && (
									<>
										<Button
											variant="filled"
											disabled={approveDisabled}
											leftSection={<CheckCircle size={16} weight="light" />}
											loading={approveMutation.isPending}
											onClick={() => handleApprove("approve")}
										>
											<Trans>Approve campaign</Trans>
										</Button>
										<Button
											variant="default"
											color="red"
											leftSection={<XCircle size={16} weight="light" />}
											loading={approveMutation.isPending}
											onClick={() => handleApprove("reject")}
										>
											<Trans>Return to draft</Trans>
										</Button>
									</>
								)}

								{campaign?.status === "approved" && (
									<>
										<Button
											variant="filled"
											leftSection={<PaperPlaneTilt size={16} weight="light" />}
											loading={sendMutation.isPending}
											onClick={() => handleSend(false)}
										>
											<Trans>Send now</Trans>
										</Button>
										{scheduledAtInput && (
											<Button
												variant="default"
												loading={sendMutation.isPending}
												onClick={() => handleSend(true)}
											>
												<Trans>Schedule send</Trans>
											</Button>
										)}
									</>
								)}

								{(campaign?.status === "sending" ||
									campaign?.status === "scheduled") && (
									<>
										<Button
											variant="default"
											leftSection={<Pause size={16} weight="light" />}
											loading={pauseMutation.isPending}
											onClick={() => pauseMutation.mutate({ id: campaign.id })}
										>
											<Trans>Pause</Trans>
										</Button>
										<Button
											variant="subtle"
											color="red"
											loading={cancelMutation.isPending}
											onClick={() => cancelMutation.mutate({ id: campaign.id })}
										>
											<Trans>Cancel send</Trans>
										</Button>
									</>
								)}

								{campaign?.status === "paused" && (
									<>
										<Button
											variant="filled"
											leftSection={<Play size={16} weight="light" />}
											loading={resumeMutation.isPending}
											onClick={() => resumeMutation.mutate(campaign.id)}
										>
											<Trans>Resume</Trans>
										</Button>
										<Button
											variant="subtle"
											color="red"
											loading={cancelMutation.isPending}
											onClick={() => cancelMutation.mutate({ id: campaign.id })}
										>
											<Trans>Cancel send</Trans>
										</Button>
									</>
								)}

								{campaign?.status === "draft" && (
									<Button
										variant="subtle"
										color="red"
										leftSection={<Trash size={16} weight="light" />}
										loading={deleteMutation.isPending}
										onClick={async () => {
											await deleteMutation.mutateAsync(campaign.id);
											onClose();
										}}
									>
										<Trans>Delete draft</Trans>
									</Button>
								)}

								<Button variant="subtle" color="gray" onClick={onClose}>
									<Trans>Close</Trans>
								</Button>
							</Group>
						</Stack>
					</Box>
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
