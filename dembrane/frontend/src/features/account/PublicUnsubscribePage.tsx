import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Container,
	Group,
	Loader,
	Stack,
	Switch,
	Text,
	Title,
} from "@mantine/core";
import {
	CheckCircle,
	EnvelopeSimple,
	LockSimple,
	Warning,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { API_BASE_URL } from "@/config";
import { ensureOk } from "@/lib/errors/read";
import {
	EMAIL_TOPICS,
	type EmailTopic,
	NO_TRUNCATE_BADGE_STYLES,
	topicDescription,
	topicLabel,
} from "./emailLabels";

interface PublicUnsubscribeValidState {
	readonly alreadyErased?: boolean;
	readonly valid: true;
	readonly maskedEmail: string;
	readonly targetTopic: EmailTopic | "*" | null;
	readonly globallyUnsubscribed: boolean;
	readonly topics: Record<EmailTopic, boolean>;
	readonly locale: string;
}

interface PublicUnsubscribeInvalidState {
	readonly alreadyErased?: boolean;
	readonly valid: false;
	readonly reason?: string;
	readonly message?: string;
}

type PublicUnsubscribeState =
	| PublicUnsubscribeValidState
	| PublicUnsubscribeInvalidState;

interface PublicUnsubscribeConfirmRequest {
	readonly mode: "topic" | "all" | "custom";
	readonly topics?: Partial<Record<EmailTopic, false>>;
}

interface PublicUnsubscribeConfirmResponse {
	readonly alreadyErased?: boolean;
	readonly ok: true;
	readonly globallyUnsubscribed: boolean;
	readonly topics: Record<EmailTopic, boolean>;
}

const PAGE_CANVAS = {
	background: "var(--app-background)",
	minHeight: "100vh",
	paddingBottom: "32px",
	paddingTop: "32px",
} as const;

const EDITORIAL_CARD = {
	background: "var(--app-surface)",
	borderBottom: "1px solid var(--app-quiet)",
	borderTop: "1px solid var(--app-quiet)",
} as const;

const HAIRLINE_TOP = { borderTop: "1px solid var(--app-quiet)" } as const;

function normalizeTopics(
	raw: Partial<Record<EmailTopic, boolean>> | undefined,
): Record<EmailTopic, boolean> {
	return {
		events_and_community: Boolean(raw?.events_and_community),
		onboarding_tips: Boolean(raw?.onboarding_tips),
		product_updates: Boolean(raw?.product_updates),
		usage_reviews: Boolean(raw?.usage_reviews),
	};
}

export function PublicUnsubscribePage() {
	const { token } = useParams<{ token: string }>();

	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [state, setState] = useState<PublicUnsubscribeState | null>(null);
	const [unsubscribeAll, setUnsubscribeAll] = useState(false);
	const [optedOutTopics, setOptedOutTopics] = useState<
		Partial<Record<EmailTopic, true>>
	>({});
	const [submitting, setSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [confirmedMode, setConfirmedMode] = useState<
		"topic" | "all" | "custom" | null
	>(null);

	// Strictly read-only GET on mount so corporate email scanners (Microsoft
	// Defender Safe Links, Proofpoint, Mimecast) can prefetch without mutating
	// user preferences.
	useEffect(() => {
		if (!token) {
			setLoading(false);
			setLoadError(t`Missing unsubscribe token.`);
			return;
		}
		const controller = new AbortController();
		setLoading(true);
		setLoadError(null);

		fetch(
			`${API_BASE_URL}/v2/public/email/unsubscribe/${encodeURIComponent(token)}`,
			{
				method: "GET",
				signal: controller.signal,
			},
		)
			.then(async (res) => {
				if (res.status === 400) {
					const invalidBody = (await res
						.json()
						.catch(() => null)) as PublicUnsubscribeInvalidState | null;
					if (invalidBody && invalidBody.valid === false) {
						return invalidBody;
					}
				}
				await ensureOk(res);
				return (await res.json()) as PublicUnsubscribeState;
			})
			.then((data) => {
				if (data.valid) {
					const normalizedData: PublicUnsubscribeValidState = {
						...data,
						topics: normalizeTopics(data.topics),
					};
					setState(normalizedData);
					const allOff =
						Boolean(normalizedData.alreadyErased) ||
						normalizedData.globallyUnsubscribed ||
						normalizedData.targetTopic === "*";
					setUnsubscribeAll(allOff);
					setOptedOutTopics({});
				} else {
					setState(data);
				}
				setLoading(false);
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				setLoadError(
					err instanceof Error
						? err.message
						: t`We could not verify this unsubscribe link.`,
				);
				setLoading(false);
			});

		return () => controller.abort();
	}, [token]);

	const handleToggleUnsubscribeAll = (checked: boolean) => {
		if (state?.valid && state.globallyUnsubscribed) return;
		setUnsubscribeAll(checked);
		if (checked) {
			setOptedOutTopics({});
		}
	};

	const handleToggleTopic = (topic: EmailTopic, checked: boolean) => {
		if (!state || !state.valid || state.globallyUnsubscribed) return;
		if (!state.topics[topic] || unsubscribeAll) return;
		setOptedOutTopics((prev) => {
			if (!checked) {
				return {
					...prev,
					[topic]: true,
				};
			}
			const { [topic]: _removed, ...rest } = prev;
			return rest;
		});
	};

	const submitChange = async (payload: PublicUnsubscribeConfirmRequest) => {
		if (!token || !state || !state.valid) return;
		setSubmitting(true);
		setSubmitError(null);
		try {
			const res = await fetch(
				`${API_BASE_URL}/v2/public/email/unsubscribe/${encodeURIComponent(token)}`,
				{
					body: JSON.stringify(payload),
					headers: { "Content-Type": "application/json" },
					method: "POST",
				},
			);
			await ensureOk(res);
			const updated = (await res.json()) as PublicUnsubscribeConfirmResponse;
			setState((prev) =>
				prev?.valid
					? {
							...prev,
							alreadyErased: updated.alreadyErased ?? prev.alreadyErased,
							globallyUnsubscribed: updated.globallyUnsubscribed,
							topics: normalizeTopics(updated.topics),
						}
					: prev,
			);
			setOptedOutTopics({});
			setUnsubscribeAll(updated.globallyUnsubscribed);
			setConfirmedMode(payload.mode);
		} catch (err) {
			setSubmitError(
				err instanceof Error
					? err.message
					: t`Could not update your email preference. Please try again.`,
			);
		} finally {
			setSubmitting(false);
		}
	};

	const customOptOutTopics: Partial<Record<EmailTopic, false>> = {};
	if (state?.valid && !state.globallyUnsubscribed) {
		for (const topic of EMAIL_TOPICS) {
			if (state.topics[topic] && optedOutTopics[topic]) {
				customOptOutTopics[topic] = false;
			}
		}
	}
	const hasCustomOptOuts = Object.keys(customOptOutTopics).length > 0;

	const handlePrimarySubmit = async () => {
		if (!state || !state.valid || state.globallyUnsubscribed) return;
		if (unsubscribeAll) {
			await submitChange({ mode: "all" });
			return;
		}
		if (hasCustomOptOuts) {
			await submitChange({ mode: "custom", topics: customOptOutTopics });
			return;
		}
		if (!state.targetTopic || state.targetTopic === "*") {
			await submitChange({ mode: "all" });
			return;
		}
		await submitChange({ mode: "topic" });
	};

	const targetTopicTitle =
		state?.valid && state.targetTopic
			? topicLabel(state.targetTopic)
			: t`Optional dembrane emails`;

	const isAlreadyErased = Boolean(state?.alreadyErased);

	const isInvalidOrExpired =
		state !== null && !state.valid && state.reason === "invalid_or_expired";

	const isCustomSave = hasCustomOptOuts && !unsubscribeAll;

	return (
		<Box style={PAGE_CANVAS}>
			<Container size="sm">
				<Stack gap="lg">
					<Group gap="xs" align="center">
						<EnvelopeSimple size={20} weight="light" />
						<Text size="md">
							<b>dembrane</b>
						</Text>
					</Group>

					<Box p="xl" style={EDITORIAL_CARD}>
						{loading ? (
							<Group gap="sm">
								<Loader size="xs" />
								<Text size="sm" c="dimmed">
									<Trans>Checking your unsubscribe link...</Trans>
								</Text>
							</Group>
						) : isAlreadyErased ? (
							<Stack gap="md">
								<Group gap="xs" align="center">
									<CheckCircle size={20} weight="light" />
									<Title order={2}>
										<Trans>Address already removed</Trans>
									</Title>
								</Group>
								<Text size="sm">
									{state?.valid && state.maskedEmail ? (
										<Trans>
											<b>{state.maskedEmail}</b> has already been removed from
											dembrane and will not receive non-essential emails.
										</Trans>
									) : (
										<Trans>
											This email address has already been removed from dembrane
											and will not receive non-essential emails.
										</Trans>
									)}
								</Text>
							</Stack>
						) : loadError || !state || !state.valid ? (
							<Stack gap="md">
								<Title order={2}>
									<Trans>This unsubscribe link is no longer valid</Trans>
								</Title>
								<Alert color="red" icon={<Warning size={16} weight="light" />}>
									<Text size="sm">
										{isInvalidOrExpired
											? t`This unsubscribe link is invalid or has expired. You can still update your email preferences from your dembrane account settings or by emailing privacy@dembrane.com.`
											: (loadError ??
												(!state?.valid ? state?.message : null) ??
												t`We could not verify this link. If you would like to stop receiving optional emails, contact privacy@dembrane.com.`)}
									</Text>
								</Alert>
							</Stack>
						) : confirmedMode !== null ? (
							<Stack gap="md">
								<Group gap="xs" align="center">
									<CheckCircle size={20} weight="light" />
									<Title order={2}>
										{confirmedMode === "custom" ? (
											<Trans>Email preferences updated</Trans>
										) : (
											<Trans>You have been unsubscribed</Trans>
										)}
									</Title>
								</Group>

								<Text size="sm">
									{confirmedMode === "all" || state.globallyUnsubscribed ? (
										<Trans>
											<b>{state.maskedEmail}</b> has been unsubscribed from all
											non-essential dembrane emails.
										</Trans>
									) : confirmedMode === "custom" ? (
										<Trans>
											Your topic preferences for <b>{state.maskedEmail}</b> have
											been saved.
										</Trans>
									) : (
										<Trans>
											<b>{state.maskedEmail}</b> has been unsubscribed from{" "}
											<b>{targetTopicTitle}</b>.
										</Trans>
									)}
								</Text>

								<Group gap="xs" wrap="wrap">
									{EMAIL_TOPICS.map((topic) => {
										const subscribed =
											!state.globallyUnsubscribed &&
											Boolean(state.topics?.[topic]);
										return (
											<Badge
												key={topic}
												size="sm"
												variant="outline"
												color={subscribed ? "green" : "gray"}
												styles={NO_TRUNCATE_BADGE_STYLES}
											>
												{topicLabel(topic)}:{" "}
												{subscribed ? t`subscribed` : t`unsubscribed`}
											</Badge>
										);
									})}
								</Group>

								<Box pt="md" style={HAIRLINE_TOP}>
									<Group gap="xs" align="flex-start" wrap="nowrap">
										<LockSimple
											size={16}
											weight="light"
											style={{ flexShrink: 0, marginTop: 2 }}
										/>
										<Text size="xs" c="dimmed">
											<Trans>
												Essential service notices (security advisories, billing,
												and contractual legal notices such as DPA updates)
												remain active while you hold a dembrane account.
											</Trans>
										</Text>
									</Group>
								</Box>
							</Stack>
						) : (
							<Stack gap="lg">
								<Stack gap="xs">
									<Title order={2}>
										<Trans>Manage email subscription</Trans>
									</Title>
									<Text size="sm" c="dimmed">
										<Trans>
											Confirm below to unsubscribe from optional emails.
											Visiting this page alone has not changed your settings.
										</Trans>
									</Text>
								</Stack>

								<Stack gap="sm" pt="md" style={HAIRLINE_TOP}>
									<Group justify="space-between" wrap="wrap" gap="xs">
										<Text size="sm" c="dimmed">
											<Trans>Recipient</Trans>
										</Text>
										<Text size="sm">
											<b>{state.maskedEmail}</b>
										</Text>
									</Group>
									<Group justify="space-between" wrap="wrap" gap="xs">
										<Text size="sm" c="dimmed">
											<Trans>Email category</Trans>
										</Text>
										<Badge
											size="sm"
											variant="outline"
											color="primary"
											styles={NO_TRUNCATE_BADGE_STYLES}
										>
											{targetTopicTitle}
										</Badge>
									</Group>
								</Stack>

								<Box pt="md" style={HAIRLINE_TOP}>
									<Stack gap="md">
										<Switch
											label={t`Unsubscribe from all non-essential emails`}
											description={
												state.globallyUnsubscribed
													? t`Already unsubscribed. To re-subscribe, log in to your account settings.`
													: t`Stops product updates, onboarding tips, usage reviews, and event invitations.`
											}
											checked={unsubscribeAll}
											disabled={submitting || state.globallyUnsubscribed}
											onChange={(e) =>
												handleToggleUnsubscribeAll(e.currentTarget.checked)
											}
										/>

										<Stack gap="sm" pt="sm" style={HAIRLINE_TOP}>
											<Text size="xs" c="dimmed">
												<Trans>
													Or turn off specific optional email topics:
												</Trans>
											</Text>
											{EMAIL_TOPICS.map((topic) => {
												const label = topicLabel(topic);
												const isServerSubscribed =
													!state.globallyUnsubscribed &&
													Boolean(state.topics[topic]);
												const isAlreadyUnsubscribed = !isServerSubscribed;
												const isOn =
													!unsubscribeAll &&
													isServerSubscribed &&
													!optedOutTopics[topic];
												const isTarget = state.targetTopic === topic;
												return (
													<Group
														key={topic}
														justify="space-between"
														align="flex-start"
														wrap="nowrap"
														gap="md"
													>
														<Stack gap="xs">
															<Group gap="xs" wrap="wrap">
																<Text size="sm">
																	<b>{label}</b>
																</Text>
																{isTarget && (
																	<Badge
																		size="xs"
																		variant="outline"
																		color="primary"
																		styles={NO_TRUNCATE_BADGE_STYLES}
																	>
																		<Trans>This email</Trans>
																	</Badge>
																)}
															</Group>
															<Text size="xs" c="dimmed">
																{topicDescription(topic)}
															</Text>
															{isAlreadyUnsubscribed && (
																<Text size="xs" c="dimmed">
																	<Trans>
																		Already unsubscribed. To re-subscribe, log
																		in to your account settings.
																	</Trans>
																</Text>
															)}
														</Stack>
														<Switch
															aria-label={label}
															checked={isOn}
															disabled={
																submitting ||
																isAlreadyUnsubscribed ||
																unsubscribeAll
															}
															onChange={(e) =>
																handleToggleTopic(
																	topic,
																	e.currentTarget.checked,
																)
															}
														/>
													</Group>
												);
											})}
										</Stack>
									</Stack>
								</Box>

								{submitError && (
									<Alert
										color="red"
										icon={<Warning size={16} weight="light" />}
									>
										{submitError}
									</Alert>
								)}

								<Group gap="sm" wrap="wrap">
									<Button
										variant="filled"
										loading={submitting}
										disabled={state.globallyUnsubscribed}
										onClick={handlePrimarySubmit}
									>
										{isCustomSave ? (
											<Trans>Save email preferences</Trans>
										) : (
											<Trans>Confirm unsubscribe</Trans>
										)}
									</Button>
									{isCustomSave &&
										state.targetTopic &&
										state.targetTopic !== "*" && (
											<Button
												variant="default"
												loading={submitting}
												onClick={() => submitChange({ mode: "topic" })}
											>
												{t`Unsubscribe from ${targetTopicTitle}`}
											</Button>
										)}
								</Group>

								<Box pt="md" style={HAIRLINE_TOP}>
									<Group gap="xs" align="flex-start" wrap="nowrap">
										<LockSimple
											size={16}
											weight="light"
											style={{ flexShrink: 0, marginTop: 2 }}
										/>
										<Text size="xs" c="dimmed">
											<Trans>
												Mandatory service, security, and contractual legal
												notices (such as DPA sub-processor changes) are not
												affected by unsubscribing.
											</Trans>
										</Text>
									</Group>
								</Box>
							</Stack>
						)}
					</Box>
				</Stack>
			</Container>
		</Box>
	);
}
