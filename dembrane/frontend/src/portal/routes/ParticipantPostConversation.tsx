import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Box,
	Button,
	Chip,
	Divider,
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
	ArrowLeftIcon,
	ArrowRightIcon,
	CheckIcon,
	DownloadSimpleIcon,
	EnvelopeSimpleIcon,
	PencilSimpleIcon,
	QrCodeIcon,
	ShareNetworkIcon,
} from "@phosphor-icons/react";
import posthog from "posthog-js";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import {
	useLocation,
	useNavigate,
	useParams,
	useSearchParams,
} from "react-router";
import PaulineUnderstandArt from "@/assets/pauline-understand.webp";
import { I18nLink } from "@/components/common/i18nLink";
import { Markdown } from "@/components/common/Markdown";
import { useLanguage } from "@/hooks/useLanguage";
import type { ReceiptView } from "@/lib/api";
import { eventEnquiryUrl } from "@/lib/links";
import { clearParticipantToken } from "@/lib/participantToken";
import { testId } from "@/lib/testUtils";
import { DembraneEventCta } from "@/portal/components/finish/DembraneEventCta";
import { mapPath } from "@/portal/components/map/paths";
import { ParticipantShareModal } from "@/portal/components/ParticipantShareModal";
import { useReceipt } from "@/portal/components/verify/hooks/receipt";
import { ReceiptSection } from "@/portal/components/verify/ReceiptSection";
import { ReceiptShareTray } from "@/portal/components/verify/ReceiptShareTray";
import { useResumeVisits } from "@/portal/hooks/useCardVisit";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import {
	MapEntryButton,
	StartProjectLink,
	saveReceipt,
} from "@/portal/routes/ParticipantSharedReceipt";
import { useSubmitNotificationParticipant } from "@/portal/routes/useSubmitNotificationParticipant";

/** A receipt dock button: icon over its short label on a phone, beside it from sm up. */
const DockLabel = ({
	icon,
	children,
}: {
	icon: ReactNode;
	children: ReactNode;
}) => (
	<Box
		component="span"
		className="flex flex-col items-center gap-1 sm:flex-row sm:gap-2"
	>
		{icon}
		<Box component="span" className="text-xs sm:text-sm">
			{children}
		</Box>
	</Box>
);

/** Room for an icon over its label; the row stretches the pill to match. */
const DOCK_BUTTON = {
	className: "flex-1",
	h: "auto",
	px: "xs",
	py: "xs",
} as const;

/**
 * The offer to run an event with dembrane, as a quiet link under the dock's buttons. The
 * same offer as `DembraneEventCta`, which is the full-width card the page without a
 * receipt shows.
 */
const EventLink = ({ projectId }: { projectId: string }) => {
	const { language } = useLanguage();
	return (
		<Anchor
			href={eventEnquiryUrl({ language, projectId })}
			target="_blank"
			rel="noopener noreferrer"
			size="sm"
			c="dimmed"
			className="inline-flex items-center gap-1"
			onClick={() =>
				posthog.capture("portal_event_cta_clicked", {
					project_id: projectId,
				})
			}
			{...testId("portal-finish-event-cta")}
		>
			<Trans>dembrane at your event?</Trans>
			<ArrowRightIcon size={16} weight="light" aria-hidden />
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
	const [editMode, { toggle: toggleEdit }] = useDisclosure(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const { mutate, isPending } = useSubmitNotificationParticipant();
	const verifyOn = Boolean(project.data?.is_verify_enabled);
	const { data: receipt, isLoading: receiptLoading } = useReceipt(
		conversationId,
		verifyOn,
	);
	const hasReceipt = (receipt?.items.length ?? 0) > 0;
	const approved = receipt?.items.filter((i) => i.status === "approved") ?? [];
	const titleItem = approved.find((i) => i.block === "title");
	const receiptTitle = titleItem?.block === "title" ? titleItem.text : null;
	const next = receiptNextStep(projectId ?? "", receipt);
	const recordTo = `/${projectId}/start`;
	const eventCta =
		!!project.data && project.data.is_dembrane_event_cta_enabled !== false;

	// With a receipt the page has two steps: the thank-you, then the receipt on its own. The
	// step is in the URL (?step=receipt, or ?view=receipt), so a return lands on the receipt.
	const [params, setParams] = useSearchParams();
	const navigate = useNavigate();
	const location = useLocation();
	const asksReceipt =
		params.get("step") === "receipt" || params.get("view") === "receipt";
	const onReceipt = hasReceipt && asksReceipt;
	const fromThankYou = Boolean(
		(location.state as { fromThankYou?: boolean } | null)?.fromThankYou,
	);
	const viewReceipt = () =>
		setParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				next.set("step", "receipt");
				return next;
			},
			{ state: { fromThankYou: true } },
		);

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

	const recordAnother = (
		variant: "filled" | "subtle",
		h?: "auto",
		className?: string,
	) => (
		<Button
			component={I18nLink}
			to={recordTo}
			variant={variant}
			color={variant === "subtle" ? "gray" : undefined}
			size="md"
			h={h}
			mih="var(--button-height)"
			className={className ?? (variant === "subtle" ? "app-flush" : undefined)}
			rightSection={
				variant === "filled" && <ArrowRightIcon size={16} weight="light" />
			}
			{...testId("portal-finish-record-another-button")}
		>
			<Trans id="participant.finish.record_another">Record another</Trans>
		</Button>
	);

	// A link to the receipt waits for it rather than showing the thank-you first.
	if (asksReceipt && (project.isLoading || receiptLoading))
		return (
			<Stack align="center" className="px-4 py-8">
				<Loader size="sm" />
			</Stack>
		);

	return (
		<div
			className="container mx-auto flex min-h-full max-w-2xl flex-col"
			{...testId("portal-finish-container")}
		>
			<ParticipantShareModal
				opened={shareOpened}
				onClose={closeShare}
				project={project.data}
			/>
			{receipt && approved.length > 0 && (
				<ReceiptShareTray
					opened={trayOpened}
					onClose={closeTray}
					project={project.data}
					shareToken={receipt.share_token}
					title={receiptTitle}
					onSessionQr={() => {
						closeTray();
						openShare();
					}}
				/>
			)}
			{onReceipt && conversationId ? (
				<Stack gap="xs" className="px-4 pt-4 pb-8">
					{fromThankYou && (
						<Button
							variant="subtle"
							color="gray"
							size="sm"
							className="app-flush self-start"
							leftSection={<ArrowLeftIcon size={16} weight="light" />}
							onClick={() => navigate(-1)}
							{...testId("portal-finish-back-button")}
						>
							<Trans id="participant.finish.back">Back</Trans>
						</Button>
					)}
					<ReceiptSection
						conversationId={conversationId}
						enabled={verifyOn}
						editMode={editMode}
					/>
				</Stack>
			) : (
				<Stack className="px-4 pt-8 pb-8">
					{!!text && text !== "" ? (
						<>
							<div {...testId("portal-finish-custom-message")}>
								{/* The host's headings read at the app's light heading weight. */}
								<Markdown
									content={text}
									className="prose-headings:[font-weight:var(--app-heading-font-weight)]"
								/>
							</div>
							<Divider />
						</>
					) : (
						<Title order={2}>
							<Trans>Thank you for participating!</Trans>
						</Title>
					)}
					{hasReceipt ? (
						<Text size="lg" {...testId("portal-finish-recorded")}>
							<Trans id="participant.finish.recorded">
								Your response has been recorded.
							</Trans>
						</Text>
					) : (
						<Text size="lg">
							<Trans>
								Your response has been recorded. You may now close this tab. You
								may also share the QR code so others can contribute, or record
								another conversation.
							</Trans>
						</Text>
					)}
					<Box className="relative">
						{project.data?.default_conversation_ask_for_participant_email && (
							<Stack
								className="mt-12 md:mt-20"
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
																	{...testId(
																		`portal-finish-email-chip-${index}`,
																	)}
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
										<Text
											c="green"
											size="md"
											className="flex items-center gap-2"
										>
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
											report, we never share your details with anyone. You can
											opt out at any time.
										</Trans>
									</Text>
								)}
							</Stack>
						)}
					</Box>
					{hasReceipt && eventCta && (
						<img
							src={PaulineUnderstandArt}
							alt=""
							className="mx-auto mt-2 h-auto w-full max-w-lg"
							{...testId("portal-finish-event-cta-art")}
						/>
					)}
				</Stack>
			)}
			{!hasReceipt && eventCta && (
				<DembraneEventCta projectId={projectId ?? ""} />
			)}
			<Box
				bg="var(--app-background)"
				className="sticky bottom-0 mt-auto border-t px-4 py-2"
				style={{ borderColor: "var(--app-rule-color)" }}
				{...testId("portal-finish-bar")}
			>
				{!hasReceipt || !receipt ? (
					<Group data-steps wrap="nowrap" gap="sm">
						<Button
							variant="subtle"
							color="gray"
							size="md"
							leftSection={<QrCodeIcon size={16} weight="light" />}
							onClick={openShare}
							disabled={project.isLoading}
							{...testId("portal-finish-show-qr-button")}
						>
							<Trans id="participant.receipt.share.session_qr">
								Session QR
							</Trans>
						</Button>
						{recordAnother("filled")}
					</Group>
				) : onReceipt ? (
					// On a phone Share, Save and Edit fill their own row and the pill takes the next,
					// so their labels fit in every language.
					<Group data-steps gap="sm" align="stretch">
						<Button.Group className="flex-1 max-sm:basis-full">
							{approved.length > 0 ? (
								<>
									<Button
										{...DOCK_BUTTON}
										onClick={openTray}
										{...testId("portal-finish-share-button")}
									>
										<DockLabel
											icon={<ShareNetworkIcon size={20} weight="light" />}
										>
											<Trans id="participant.receipt.share">Share</Trans>
										</DockLabel>
									</Button>
									<Button
										{...DOCK_BUTTON}
										onClick={() =>
											void saveReceipt(receipt.markdown, receiptTitle)
										}
										{...testId("portal-finish-save-button")}
									>
										<DockLabel
											icon={<DownloadSimpleIcon size={20} weight="light" />}
										>
											<Trans id="participant.receipt.save">Save</Trans>
										</DockLabel>
									</Button>
								</>
							) : (
								<Button
									{...DOCK_BUTTON}
									onClick={openShare}
									disabled={project.isLoading}
									{...testId("portal-finish-show-qr-button")}
								>
									<DockLabel icon={<QrCodeIcon size={20} weight="light" />}>
										<Trans id="participant.receipt.share.session_qr">
											Session QR
										</Trans>
									</DockLabel>
								</Button>
							)}
							<Button
								{...DOCK_BUTTON}
								onClick={toggleEdit}
								aria-pressed={editMode}
								{...testId("portal-finish-edit-button")}
							>
								<DockLabel
									icon={
										editMode ? (
											<CheckIcon size={20} weight="light" />
										) : (
											<PencilSimpleIcon size={20} weight="light" />
										)
									}
								>
									{editMode ? <Trans>Done</Trans> : <Trans>Edit</Trans>}
								</DockLabel>
							</Button>
						</Button.Group>
						{next.kind === "map" ? (
							<>
								{/* Opens the phone's second row, so flush there only. */}
								{recordAnother(
									"subtle",
									"auto",
									"max-sm:ms-[calc(-1*var(--button-padding-x)-var(--app-stroke))]",
								)}
								<MapEntryButton
									to={next.to}
									own
									fallback={recordAnother("filled", "auto", "max-sm:flex-1")}
								/>
							</>
						) : (
							recordAnother("filled", "auto", "max-sm:flex-1")
						)}
					</Group>
				) : (
					<Group data-steps gap="sm">
						{recordAnother("subtle")}
						<Button
							variant="filled"
							size="md"
							rightSection={<ArrowRightIcon size={16} weight="light" />}
							onClick={viewReceipt}
							{...testId("portal-finish-view-receipt-button")}
						>
							<Trans id="participant.finish.view_receipt">
								View your receipt
							</Trans>
						</Button>
					</Group>
				)}
				{hasReceipt && eventCta && (
					<Group justify="center" gap="md" mt="xs">
						{onReceipt &&
							next.kind === "record_another" &&
							approved.length > 0 && (
								<StartProjectLink
									projectId={projectId ?? ""}
									token={receipt?.share_token ?? ""}
									own
								/>
							)}
						<EventLink projectId={projectId ?? ""} />
					</Group>
				)}
			</Box>
		</div>
	);
};
