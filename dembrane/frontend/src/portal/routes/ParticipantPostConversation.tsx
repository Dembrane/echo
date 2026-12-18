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
	MapEntryButton,
	StartProjectLink,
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
				width={64}
				height={56}
				loading="lazy"
			/>
			<span>
				<Trans>dembrane at your event?</Trans>
			</span>
			<ArrowRightIcon size={18} weight="light" aria-hidden />
		</Anchor>
	);
};

/** What comes after the receipt: the project's map when it has an approved Popcorn. */
export const receiptNextStep = (
	projectId: string,
	receipt?: Pick<ReceiptView, "items" | "share_token"> | null,
): { kind: "map"; to: string } | { kind: "record_another"; to: string } =>
	receipt?.share_token &&
	receipt.items.some((i) => i.block === "popcorn" && i.status === "approved")
		? { kind: "map", to: mapPath(projectId, receipt.share_token) }
		: { kind: "record_another", to: `/${projectId}/start` };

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
	const verifyOn =
		Boolean(project.data?.is_verify_enabled) && journey?.receipt !== false;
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
	const showRecord = journey?.recordAnother !== false;
	const showQr = journey?.sessionQr !== false;
	const recordTo = `/${projectId}/start`;
	const eventCta =
		!!project.data && project.data.is_dembrane_event_cta_enabled !== false;

	const editor = useReceiptEditor(conversationId ?? "", receipt);
	const canShare =
		receipt?.share_token &&
		approved.some((item) => item.block !== "demographics");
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

	const variables = {
		"{{CONVERSATION_ID}}": conversationId ?? "null",
		"{{PROJECT_ID}}": projectId ?? "null",
	};

	const text =
		project.data?.default_conversation_finish_text?.replace(
			/{{CONVERSATION_ID}}|{{PROJECT_ID}}/g,
			// @ts-expect-error variables is not typed
			(match) => variables[match],
		) ?? null;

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

	const recordAnother = (variant: "filled" | "subtle") =>
		showRecord && (
			<Button
				component={I18nLink}
				to={recordTo}
				variant={variant}
				color={variant === "subtle" ? "gray" : undefined}
				size="md"
				fullWidth={variant === "filled"}
				rightSection={
					variant === "filled" && <ArrowRightIcon size={16} weight="light" />
				}
				{...testId("portal-finish-record-another-button")}
			>
				<Trans id="participant.finish.record_another">Record another</Trans>
			</Button>
		);

	return (
		<div
			className={`container mx-auto flex min-h-full max-w-2xl flex-col ${classes.page}`}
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
					onSessionQr={
						showQr
							? () => {
									closeTray();
									openShare();
								}
							: undefined
					}
				/>
			)}
			<Stack gap="sm" className="px-4 py-4">
				{text ? (
					<div {...testId("portal-finish-custom-message")}>
						{/* The host's headings read at the app's light heading weight. */}
						<Markdown
							content={text}
							className="prose-headings:[font-weight:var(--app-heading-font-weight)]"
						/>
					</div>
				) : (
					<Title order={2}>
						<Trans>Thank you for participating!</Trans>
					</Title>
				)}
				<Text size="sm" c="dimmed" {...testId("portal-finish-recorded")}>
					<Trans id="participant.finish.recorded">
						Your response has been recorded.
					</Trans>
				</Text>
				{!hasReceipt &&
					!receiptLoading &&
					!receiptError &&
					!project.isLoading && (
						<Text size="sm">
							<Trans>You can close this tab.</Trans>
						</Text>
					)}
				{(project.isLoading || receiptLoading) && <Loader size="sm" />}
				{receiptError && !receipt && (
					<Stack role="alert" gap="xs">
						<Text>
							<Trans>We couldn’t load your receipt.</Trans>
						</Text>
						<Button variant="light" onClick={() => void refetch()}>
							<Trans>Try again</Trans>
						</Button>
					</Stack>
				)}
				{hasReceipt && receipt && conversationId && (
					<ReceiptSection
						conversationId={conversationId}
						view={receipt}
						editor={editor}
						actions={
							!editor.editing && (
								<Group gap="sm" mb="md">
									<Button
										size="md"
										mih={44}
										variant="default"
										disabled={editor.busy}
										leftSection={<PencilSimpleIcon size={18} />}
										onClick={editor.start}
										{...testId("portal-finish-edit-button")}
									>
										<Trans>Edit</Trans>
									</Button>
									{canShare && (
										<Button
											size="md"
											mih={44}
											variant="light"
											disabled={editor.busy}
											leftSection={<ShareNetworkIcon size={18} />}
											onClick={openTray}
											{...testId("portal-finish-share-button")}
										>
											<Trans>Share or save</Trans>
										</Button>
									)}
								</Group>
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
										<TextInput
											ref={inputRef}
											placeholder={t`email@work.com`}
											value={email}
											size="md"
											leftSection={<EnvelopeSimpleIcon size={20} />}
											onChange={handleInputChange}
											onKeyDown={handleKeyDown}
											error={error}
											disabled={isPending}
											rightSection={
												<Button
													size="sm"
													onClick={() => addEmail(inputRef.current)}
													disabled={!email.trim() || isPending}
													className="me-[2px]"
													{...testId("portal-finish-email-add-button")}
												>
													{t`Add`}
												</Button>
											}
											rightSectionWidth="auto"
											{...testId("portal-finish-email-input")}
										/>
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
												size="lg"
												variant="filled"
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
										<Trans>Thank you!</Trans>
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
				{canShare &&
					!trayOpened &&
					receipt &&
					next.kind !== "map" &&
					!editor.editing &&
					project.data?.is_project_invite_enabled && (
						<Group justify="center" py="sm">
							<StartProjectLink
								projectId={projectId ?? ""}
								token={receipt.share_token}
								own
							/>
						</Group>
					)}
				{showQr &&
					!canShare &&
					!receiptLoading &&
					!project.isLoading &&
					!editor.editing && (
						<Group gap="xs" align="center" justify="space-between" py="sm">
							<Text size="sm" className="min-w-40 flex-1">
								<Trans>Invite someone else to join this project.</Trans>
							</Text>
							<Button
								variant="default"
								size="md"
								leftSection={<QrCodeIcon size={18} weight="light" />}
								onClick={openShare}
								{...testId("portal-finish-show-qr-button")}
							>
								<Trans id="participant.receipt.share.session_qr">
									Session QR
								</Trans>
							</Button>
						</Group>
					)}
			</Stack>
			{eventCta && !editor.editing && !receiptLoading && (
				<Box mt="auto" p="md">
					<EventLink projectId={projectId ?? ""} />
				</Box>
			)}
			{!receiptLoading &&
				!project.isLoading &&
				(editor.editing || showRecord || next.kind === "map") && (
					<Box
						bg="var(--app-background)"
						className={`sticky bottom-0 z-10 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${!eventCta || editor.editing ? "mt-auto" : ""}`}
						style={{ borderColor: "var(--app-rule-color)" }}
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
								<Group data-steps gap="sm" justify="space-between">
									<Button
										size="md"
										variant="subtle"
										color="gray"
										disabled={editor.busy}
										onClick={editor.cancel}
										{...testId("portal-finish-cancel-button")}
									>
										<Trans id="participant.receipt.action.cancel">Cancel</Trans>
									</Button>
									<Button
										size="md"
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
						) : (
							<Group data-steps gap="sm" justify="space-between">
								{next.kind === "map" ? (
									<>
										{recordAnother("subtle")}
										<MapEntryButton to={next.to} own />
									</>
								) : (
									recordAnother("filled")
								)}
							</Group>
						)}
					</Box>
				)}
		</div>
	);
};
