import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Box,
	Button,
	Chip,
	Group,
	Loader,
	Paper,
	SimpleGrid,
	Stack,
	Text,
	TextInput,
	Title,
	Tooltip,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
	ArrowRightIcon,
	CheckIcon,
	EnvelopeSimpleIcon,
	MicrophoneIcon,
	PencilSimpleIcon,
	QrCodeIcon,
	ShareNetworkIcon,
} from "@phosphor-icons/react";
import posthog from "posthog-js";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import PaulineUnderstandArt from "@/assets/pauline-understand.webp";
import { I18nLink } from "@/components/common/i18nLink";
import { Markdown } from "@/components/common/Markdown";
import { useLanguage } from "@/hooks/useLanguage";
import type { ReceiptView } from "@/lib/api";
import { eventEnquiryUrl } from "@/lib/links";
import { clearParticipantToken } from "@/lib/participantToken";
import { testId } from "@/lib/testUtils";
import { portalButtons } from "@/portal/components/frame/portalButtons";
import { mapPath } from "@/portal/components/map/paths";
import { ParticipantShareModal } from "@/portal/components/ParticipantShareModal";
import { useReceipt } from "@/portal/components/verify/hooks/receipt";
import { useReceiptEditor } from "@/portal/components/verify/hooks/useReceiptEditor";
import { ReceiptSection } from "@/portal/components/verify/ReceiptSection";
import classes from "@/portal/components/verify/ReceiptSection.module.css";
import { ReceiptShareTray } from "@/portal/components/verify/ReceiptShareTray";
import { useResumeVisits } from "@/portal/hooks/useCardVisit";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import {
	CreatePortalButton,
	MapEntryButton,
} from "@/portal/routes/ParticipantSharedReceipt";
import { useSubmitNotificationParticipant } from "@/portal/routes/useSubmitNotificationParticipant";

/** The host's event invitation, separated from the receipt actions. */
const EventLink = ({ projectId }: { projectId: string }) => {
	const { language } = useLanguage();
	return (
		<Anchor
			href={eventEnquiryUrl({ language, projectId })}
			target="_blank"
			rel="noopener noreferrer"
			size="sm"
			className={classes.event}
			onClick={() =>
				posthog.capture("portal_event_cta_clicked", {
					project_id: projectId,
				})
			}
			{...testId("portal-finish-event-cta")}
		>
			<img
				src={PaulineUnderstandArt}
				alt=""
				width={112}
				height={96}
				loading="lazy"
			/>
			<span>
				<Trans>dembrane at your event?</Trans>
				<span className={classes.eventHint}>
					<Trans>See how it works</Trans>{" "}
					<ArrowRightIcon size={16} aria-hidden />
				</span>
			</span>
		</Anchor>
	);
};

/** What comes after the receipt: the project's map when it has an approved Popcorn. */
export const receiptNextStep = (
	projectId: string,
	receipt?: Pick<ReceiptView, "items" | "share_token"> | null,
): { kind: "map"; to: string } | { kind: "end" } =>
	receipt?.share_token &&
	receipt.items.some((i) => i.block === "popcorn" && i.status === "approved")
		? { kind: "map", to: mapPath(projectId, receipt.share_token) }
		: { kind: "end" };

// Pending token clears per conversation, so a remount of the same one cancels only its own.
const leaving = new Map<string, ReturnType<typeof setTimeout>>();

export const ParticipantPostConversation = () => {
	const { conversationId } = useParams();
	return <Finish key={conversationId} />;
};

const Finish = () => {
	const { projectId, conversationId } = useParams();
	useResumeVisits(conversationId);
	const project = useParticipantProjectById(projectId ?? "");
	const [emails, setEmails] = useState<string[]>([]);
	const [email, setEmail] = useState("");
	const [error, setError] = useState("");
	const [isSubmitted, setIsSubmitted] = useState(false);
	const [shareOpened, { open: openShare, close: closeShare }] =
		useDisclosure(false);
	const [trayOpened, { open: openTray, close: closeTray }] =
		useDisclosure(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const { mutate, isPending } = useSubmitNotificationParticipant();
	const journey = project.data?.portal_card_plan?.journey;
	const verifyOn = Boolean(project.data?.is_verify_enabled);
	const {
		data: available,
		isLoading: receiptLoading,
		isError: receiptError,
		refetch,
	} = useReceipt(conversationId, verifyOn);
	const receipt = verifyOn && !available?.preparing ? available : null;
	const hasReceipt = (receipt?.items.length ?? 0) > 0;
	const approved = receipt?.items.filter((i) => i.status === "approved") ?? [];
	const titleItem = approved.find((i) => i.block === "title");
	const receiptTitle = titleItem?.block === "title" ? titleItem.text : null;
	const next = receiptNextStep(
		projectId ?? "",
		journey?.map === false ? null : receipt,
	);
	const showRecord =
		journey?.recordAnother !== false &&
		project.data?.is_conversation_allowed !== false;
	const showQr = journey?.sessionQr !== false;
	const recordTo = `/${projectId}/start`;
	const eventCta =
		!!project.data && project.data.is_dembrane_event_cta_enabled !== false;

	const editor = useReceiptEditor(conversationId ?? "", receipt);
	const canShare =
		receipt?.share_token &&
		approved.some((item) => item.block !== "demographics");
	const invite = Boolean(canShare && project.data?.is_project_invite_enabled);
	const download = approved.some((i) => i.block === "demographics")
		? receipt?.share_markdown
		: receipt?.markdown;

	// The token serves this screen (report sign-up, receipt edits, the landscape choice) and goes when the
	// participant leaves it, so a shared tablet does not carry it on. Deferred, so
	// StrictMode's dev remount does not count as leaving.
	useEffect(() => {
		if (!conversationId) return;
		clearTimeout(leaving.get(conversationId));
		return () => {
			leaving.set(
				conversationId,
				setTimeout(() => {
					leaving.delete(conversationId);
					clearParticipantToken(conversationId);
				}, 0),
			);
		};
	}, [conversationId]);

	const personalize = (value?: string | null) =>
		value
			?.trim()
			.replace(
				/{{CONVERSATION_ID}}|{{PROJECT_ID}}/g,
				(key) =>
					(key === "{{CONVERSATION_ID}}" ? conversationId : projectId) ??
					"null",
			);
	const heading = personalize(journey?.thankYouTitle);
	const subtitle = personalize(journey?.thankYouSubtitle);
	// An existing rich message keeps its links until its host replaces it with plain text.
	const legacy =
		journey?.thankYouSubtitle == null &&
		personalize(project.data?.default_conversation_finish_text);
	const opening = project.data?.default_conversation_title?.trim();
	const handleSubscribe = () => {
		if (!projectId) return;

		mutate(
			{ conversationId: conversationId ?? "", emails, projectId },
			{
				onSuccess: () => setIsSubmitted(true),
			},
		);
	};

	const validateEmail = (email: string) => {
		const emailRegex =
			/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$/;
		return emailRegex.test(email);
	};

	const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const newEmail = e.target.value;
		setEmail(newEmail);
		// Clear error while typing - validate only on add/submit
		if (error) setError("");
	};

	const addEmail = (inputElement?: HTMLInputElement | null) => {
		const trimmedEmail = email.trim().toLowerCase();
		if (!trimmedEmail) return;

		if (emails.includes(trimmedEmail)) {
			setError(t`This email is already in the list.`);
			return;
		}
		if (!validateEmail(trimmedEmail)) {
			setError(t`Please enter a valid email.`);
			return;
		}

		setEmails([...emails, trimmedEmail]);
		setEmail("");
		setError("");
		setTimeout(() => inputElement?.focus(), 100);
	};

	const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "Enter") {
			e.preventDefault();
			addEmail(e.target as HTMLInputElement);
		}
	};

	const removeEmail = (email: string) => {
		setEmails(emails.filter((e) => e !== email));
	};

	return (
		<div
			className={`container mx-auto min-h-full max-w-2xl ${classes.page}`}
			{...testId("portal-finish-container")}
		>
			<ParticipantShareModal
				opened={shareOpened}
				onClose={closeShare}
				project={project.data}
			/>
			{receipt && canShare && (
				<ReceiptShareTray
					opened={trayOpened}
					onClose={closeTray}
					project={project.data}
					shareToken={receipt.share_token}
					title={receiptTitle}
					markdown={download}
				/>
			)}
			<Stack gap="sm" className="px-4 py-4">
				<Stack gap="sm" className={classes.intro}>
					{(!legacy || heading) && (
						<Title order={2} {...testId("portal-finish-heading")}>
							{heading || <Trans>Thank you for participating</Trans>}
						</Title>
					)}
					{legacy && (
						<div {...testId("portal-finish-custom-message")}>
							<Markdown
								content={legacy}
								className="prose-headings:[font-weight:var(--app-heading-font-weight)]"
							/>
						</div>
					)}
					<Text size="md" c="dimmed" {...testId("portal-finish-recorded")}>
						{subtitle || (
							<Trans id="participant.finish.recorded">
								Your response has been recorded.
							</Trans>
						)}
					</Text>
				</Stack>
				{!project.isLoading && !editor.editing && (showRecord || showQr) && (
					<SimpleGrid
						type="container"
						cols={showRecord && showQr ? { "22rem": 2, base: 1 } : 1}
						spacing="sm"
						my="sm"
						{...testId("portal-finish-actions")}
					>
						{showRecord && (
							<Button
								component={I18nLink}
								to={recordTo}
								variant="default"
								color="gray"
								data-wrap
								{...portalButtons.card}
								px="md"
								leftSection={<MicrophoneIcon size={20} aria-hidden />}
								{...testId("portal-finish-record-another-button")}
							>
								<Trans id="participant.finish.record_another">
									Record another
								</Trans>
							</Button>
						)}
						{showQr && (
							<Button
								variant="default"
								color="gray"
								data-wrap
								{...portalButtons.card}
								px="md"
								leftSection={<QrCodeIcon size={20} aria-hidden />}
								onClick={openShare}
								{...testId("portal-finish-show-qr-button")}
							>
								<Trans id="participant.receipt.share.session_qr">
									Session QR
								</Trans>
							</Button>
						)}
					</SimpleGrid>
				)}
				{!hasReceipt &&
					!receiptLoading &&
					!receiptError &&
					!project.isLoading && (
						<Stack gap="sm" {...testId("portal-confirmation")}>
							<div className={classes.tear} aria-hidden="true" />
							{opening && <Title order={2}>{opening}</Title>}
							<Text size="sm">
								<Trans>You can close this tab.</Trans>
							</Text>
						</Stack>
					)}
				{(project.isLoading || receiptLoading) && <Loader size="sm" />}
				{receiptError && !receipt && (
					<Stack role="alert" gap="xs">
						<Text>
							<Trans>We couldn’t load your receipt.</Trans>
						</Text>
						<Button
							color="gray"
							{...portalButtons.card}
							data-wrap
							onClick={() => void refetch()}
						>
							<Trans>Try again</Trans>
						</Button>
					</Stack>
				)}
				{hasReceipt && receipt && conversationId && (
					<ReceiptSection
						fallbackTitle={opening}
						conversationId={conversationId}
						view={receipt}
						editor={editor}
						actions={
							!editor.editing && (
								<Button.Group mb="md">
									<Button
										{...portalButtons.card}
										px="md"
										data-wrap
										className="shrink-0"
										color="gray"
										disabled={editor.busy}
										leftSection={<PencilSimpleIcon size={20} aria-hidden />}
										onClick={editor.start}
										{...testId("portal-finish-edit-button")}
									>
										<Trans>Edit</Trans>
									</Button>
									{canShare && (
										<Button
											{...portalButtons.card}
											px="md"
											data-wrap
											color="gray"
											disabled={editor.busy}
											leftSection={<ShareNetworkIcon size={20} aria-hidden />}
											onClick={openTray}
											{...testId("portal-finish-share-button")}
										>
											<Trans>Share or save</Trans>
										</Button>
									)}
								</Button.Group>
							)
						}
					/>
				)}
				<Box className="relative">
					{project.data?.default_conversation_ask_for_participant_email && (
						<Stack
							className="mt-4"
							{...testId("portal-finish-notification-section")}
						>
							{!isSubmitted ? (
								<>
									<Stack gap="xs">
										<Text size="lg">
											<Trans>Do you want to stay in the loop?</Trans>
										</Text>
										<Text size="sm" c="dimmed">
											<Trans>Share your details here</Trans>
										</Text>
									</Stack>
									<Stack gap="md">
										<Group gap="sm" wrap="nowrap" align="flex-start">
											<TextInput
												ref={inputRef}
												aria-label={t`Email address`}
												placeholder={t`email@work.com`}
												value={email}
												size="lg"
												flex={1}
												miw={0}
												leftSection={<EnvelopeSimpleIcon size={20} />}
												onChange={handleInputChange}
												onKeyDown={handleKeyDown}
												error={error}
												disabled={isPending}
												{...testId("portal-finish-email-input")}
											/>
											<Button
												{...portalButtons.card}
												onClick={() => addEmail(inputRef.current)}
												disabled={!email.trim() || isPending}
												{...testId("portal-finish-email-add-button")}
											>
												{t`Add`}
											</Button>
										</Group>
										{emails.length > 0 && (
											<Paper p="md" {...testId("portal-finish-email-list")}>
												<Text size="sm" mb="sm">
													<Trans>Added emails</Trans> ({emails.length}):
												</Text>
												<Group>
													{emails.map((emailItem, index) => (
														<Tooltip
															key={`${emailItem}`}
															label={t`Remove email`}
															transitionProps={{
																duration: 100,
																transition: "pop",
															}}
															refProp="rootRef"
														>
															<Chip
																disabled={isPending}
																value={emailItem}
																onClick={() => removeEmail(emailItem)}
																styles={{
																	iconWrapper: { display: "none" },
																}}
																{...testId(`portal-finish-email-chip-${index}`)}
															>
																{emailItem}
															</Chip>
														</Tooltip>
													))}
												</Group>
											</Paper>
										)}
										{emails.length > 0 && (
											<Button
												{...portalButtons.card}
												data-wrap
												fullWidth
												onClick={handleSubscribe}
												loading={isPending}
												mt="md"
												{...testId("portal-finish-email-submit-button")}
											>
												<Trans>Submit</Trans>
											</Button>
										)}
									</Stack>
								</>
							) : (
								<Box p="md" {...testId("portal-finish-email-success")}>
									<Text c="green" size="md" className="flex items-center gap-2">
										<CheckIcon size={16} />
										<Trans>Thank you</Trans>
									</Text>
								</Box>
							)}
							{project.data?.is_project_notification_subscription_allowed && (
								<Text
									size="sm"
									c="dimmed"
									className="mt-4"
									{...testId("portal-finish-email-disclaimer")}
								>
									<Trans>
										We will only send you a message if your host generates a
										report, we never share your details with anyone. You can opt
										out at any time.
									</Trans>
								</Text>
							)}
						</Stack>
					)}
				</Box>
			</Stack>
			{eventCta && !editor.editing && !receiptLoading && (
				<Box mx="md" mb="xl">
					<EventLink projectId={projectId ?? ""} />
				</Box>
			)}
			{!receiptLoading &&
				!project.isLoading &&
				(editor.editing || invite || next.kind === "map") && (
					<Box
						component="footer"
						className={classes.next}
						{...testId("portal-finish-bar")}
					>
						{editor.editing && hasReceipt ? (
							<Stack gap="xs">
								{(editor.stale || editor.invalid || editor.failed) && (
									<Text size="sm" role="alert" c="red">
										{editor.stale ? (
											<Trans>Review the changed cards before saving.</Trans>
										) : editor.invalid ? (
											<Trans>Fill in the empty fields before saving.</Trans>
										) : (
											<Trans>Your change was not saved. Try again.</Trans>
										)}
									</Text>
								)}
								<Group data-steps gap="sm" wrap="nowrap">
									<Button
										{...portalButtons.navigation}
										className="app-flush shrink-0"
										variant="subtle"
										color="gray"
										disabled={editor.busy}
										onClick={editor.cancel}
										{...testId("portal-finish-cancel-button")}
									>
										<Trans id="participant.receipt.action.cancel">Cancel</Trans>
									</Button>
									<Button
										{...portalButtons.navigation}
										data-wrap
										variant="filled"
										rightSection={<CheckIcon size={16} />}
										disabled={editor.invalid || editor.stale}
										loading={editor.busy}
										onClick={() => void editor.done()}
										{...testId("portal-finish-done-button")}
									>
										<Trans>Done</Trans>
									</Button>
								</Group>
							</Stack>
						) : next.kind === "map" ? (
							<MapEntryButton to={next.to} own />
						) : (
							receipt && (
								<CreatePortalButton
									projectId={projectId ?? ""}
									token={receipt.share_token}
								/>
							)
						)}
					</Box>
				)}
		</div>
	);
};
