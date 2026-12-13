import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Card,
	Group,
	Loader,
	Stack,
	Switch,
	Text,
	Title,
} from "@mantine/core";
import { CheckCircle, LockSimple, Warning } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { API_BASE_URL } from "@/config";
import { ensureOk } from "@/lib/errors/read";
import {
	type EmailLegalBasis,
	type EmailTopic,
	legalBasisLabel,
	NO_TRUNCATE_BADGE_STYLES,
	topicDescription,
	topicLabel,
} from "./emailLabels";

export type MandatoryNoticeKey =
	| "auth_and_transactional"
	| "security_advisories"
	| "legal_and_subprocessors"
	| "billing_and_account";

export interface EmailPreferenceTopicItem {
	readonly topic: EmailTopic;
	readonly subscribed: boolean;
	readonly legalBasis: EmailLegalBasis | null;
	readonly effectiveDefault: "soft_opt_in" | "opt_in_required";
	readonly wordingVersion: string | null;
	readonly updatedAt: string | null;
}

export interface MandatoryNoticeItem {
	readonly key: MandatoryNoticeKey | string;
	readonly alwaysOn: true;
}

export interface MyEmailPreferencesDto {
	readonly email: string;
	readonly isPaidOrgMember: boolean;
	readonly globallySuppressed: boolean;
	readonly topics: readonly EmailPreferenceTopicItem[];
	readonly mandatoryNotices: readonly MandatoryNoticeItem[];
}

interface UpdateEmailPreferencesPayload {
	readonly topics?: Partial<Record<EmailTopic, boolean>>;
	readonly unsubscribeAllOptional?: boolean;
	readonly wordingVersion?: string;
}

const EMAIL_PREFS_KEY = ["v2", "me", "email-preferences"] as const;
const HAIRLINE_TOP = { borderTop: "1px solid var(--app-quiet)" } as const;

const DEFAULT_MANDATORY_NOTICES: readonly MandatoryNoticeItem[] = [
	{ alwaysOn: true, key: "auth_and_transactional" },
	{ alwaysOn: true, key: "security_advisories" },
	{ alwaysOn: true, key: "legal_and_subprocessors" },
	{ alwaysOn: true, key: "billing_and_account" },
];

function mandatoryNoticeCopy(key: string): {
	readonly label: string;
	readonly description: string;
} {
	switch (key) {
		case "auth_and_transactional":
			return {
				description: t`Sign-in links, verification codes, password resets, and workspace invitations.`,
				label: t`Account access and invitations`,
			};
		case "security_advisories":
			return {
				description: t`Account security alerts, sign-in notices, and critical incident advisories.`,
				label: t`Security advisories`,
			};
		case "legal_and_subprocessors":
			return {
				description: t`DPA sub-processor changes, general terms updates, and statutory privacy notices.`,
				label: t`Legal and sub-processor notices`,
			};
		case "billing_and_account":
			return {
				description: t`Invoices, payment receipts, renewals, and contractual account updates.`,
				label: t`Billing and contract notices`,
			};
		default:
			return {
				description: t`Essential contractual or statutory notices for your dembrane account.`,
				label: t`Service notice`,
			};
	}
}

async function fetchMyEmailPreferences(): Promise<MyEmailPreferencesDto> {
	const res = await fetch(`${API_BASE_URL}/v2/me/email-preferences`, {
		credentials: "include",
	});
	await ensureOk(res);
	return (await res.json()) as MyEmailPreferencesDto;
}

async function patchMyEmailPreferences(
	payload: UpdateEmailPreferencesPayload,
): Promise<MyEmailPreferencesDto> {
	const res = await fetch(`${API_BASE_URL}/v2/me/email-preferences`, {
		body: JSON.stringify(payload),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "PATCH",
	});
	await ensureOk(res);
	return (await res.json()) as MyEmailPreferencesDto;
}

export function EmailPreferencesCard() {
	const queryClient = useQueryClient();
	const [savedNotice, setSavedNotice] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const prefsQuery = useQuery({
		queryFn: fetchMyEmailPreferences,
		queryKey: EMAIL_PREFS_KEY,
		staleTime: 30_000,
	});

	const updateMutation = useMutation({
		mutationFn: patchMyEmailPreferences,
		onError: (err) => {
			setSavedNotice(null);
			setErrorMsg(
				err instanceof Error
					? err.message
					: t`Could not update your email preferences.`,
			);
		},
		onSuccess: (updated) => {
			queryClient.setQueryData(EMAIL_PREFS_KEY, updated);
			setErrorMsg(null);
			setSavedNotice(t`Email preferences saved.`);
		},
	});

	const data = prefsQuery.data;
	const mandatoryNotices =
		data?.mandatoryNotices && data.mandatoryNotices.length > 0
			? data.mandatoryNotices
			: DEFAULT_MANDATORY_NOTICES;

	const handleToggleTopic = (topic: EmailTopic, checked: boolean) => {
		setSavedNotice(null);
		updateMutation.mutate({ topics: { [topic]: checked } });
	};

	const handleUnsubscribeAll = () => {
		setSavedNotice(null);
		updateMutation.mutate({ unsubscribeAllOptional: true });
	};

	return (
		<Card withBorder p="lg">
			<Stack gap="md">
				<Stack gap="xs">
					<Title order={4}>
						<Trans>Email preferences</Trans>
					</Title>
					<Text size="sm" c="dimmed">
						<Trans>
							Choose which optional dembrane emails you receive. Essential
							security, billing, and legal notices cannot be turned off.
						</Trans>
					</Text>
				</Stack>

				{prefsQuery.isLoading ? (
					<Group gap="sm">
						<Loader size="xs" />
						<Text size="sm" c="dimmed">
							<Trans>Loading email preferences...</Trans>
						</Text>
					</Group>
				) : prefsQuery.isError || !data ? (
					<Alert color="red" icon={<Warning size={16} weight="light" />}>
						<Trans>Could not load your email preferences.</Trans>
					</Alert>
				) : (
					<Stack gap="md">
						{data.globallySuppressed && (
							<Alert color="limeYellow">
								<Text size="sm">
									<Trans>
										You are currently unsubscribed from all non-essential
										dembrane emails. Toggle any topic on below to re-subscribe.
									</Trans>
								</Text>
							</Alert>
						)}

						<Stack gap="sm">
							{data.topics.map((item) => {
								const label = topicLabel(item.topic);
								const isSubscribed =
									item.subscribed && !data.globallySuppressed;
								return (
									<Group
										key={item.topic}
										justify="space-between"
										align="flex-start"
										wrap="nowrap"
										pt="sm"
										style={HAIRLINE_TOP}
									>
										<Stack gap="xs">
											<Group gap="xs" wrap="wrap">
												<Text size="sm">
													<b>{label}</b>
												</Text>
												{isSubscribed ? (
													item.legalBasis && (
														<Badge
															size="xs"
															variant="outline"
															color="gray"
															styles={NO_TRUNCATE_BADGE_STYLES}
														>
															{legalBasisLabel(item.legalBasis)}
														</Badge>
													)
												) : (
													<Badge
														size="xs"
														variant="outline"
														color="gray"
														styles={NO_TRUNCATE_BADGE_STYLES}
													>
														<Trans>Opted out</Trans>
													</Badge>
												)}
											</Group>
											<Text size="xs" c="dimmed">
												{topicDescription(item.topic)}
											</Text>
										</Stack>
										<Switch
											aria-label={label}
											checked={isSubscribed}
											disabled={updateMutation.isPending}
											onChange={(e) =>
												handleToggleTopic(item.topic, e.currentTarget.checked)
											}
										/>
									</Group>
								);
							})}
						</Stack>

						{!data.globallySuppressed && (
							<Group gap="sm" pt="xs">
								<Button
									size="xs"
									variant="default"
									loading={updateMutation.isPending}
									onClick={handleUnsubscribeAll}
									styles={{
										label: {
											overflow: "visible",
											textAlign: "left",
											whiteSpace: "normal",
										},
										root: {
											height: "auto",
											minHeight: 30,
											paddingBlock: 8,
										},
									}}
								>
									<Trans>Unsubscribe from all optional emails</Trans>
								</Button>
							</Group>
						)}

						{/* Read-only mandatory service/contract notices */}
						<Box pt="md" style={HAIRLINE_TOP}>
							<Stack gap="sm">
								<Title order={5}>
									<Trans>Essential service and legal notices</Trans>
								</Title>
								{mandatoryNotices.map((item) => {
									const copy = mandatoryNoticeCopy(item.key);
									return (
										<Group
											key={item.key}
											justify="space-between"
											align="flex-start"
											wrap="nowrap"
										>
											<Stack gap={0}>
												<Text size="sm">{copy.label}</Text>
												<Text size="xs" c="dimmed">
													{copy.description}
												</Text>
											</Stack>
											<Badge
												size="sm"
												variant="outline"
												color="gray"
												styles={NO_TRUNCATE_BADGE_STYLES}
												leftSection={<LockSimple size={16} weight="light" />}
											>
												<Trans>Always on</Trans>
											</Badge>
										</Group>
									);
								})}
							</Stack>
						</Box>

						{errorMsg && (
							<Alert color="red" icon={<Warning size={16} weight="light" />}>
								{errorMsg}
							</Alert>
						)}

						{savedNotice && (
							<Alert
								color="green"
								icon={<CheckCircle size={16} weight="light" />}
							>
								{savedNotice}
							</Alert>
						)}
					</Stack>
				)}
			</Stack>
		</Card>
	);
}
