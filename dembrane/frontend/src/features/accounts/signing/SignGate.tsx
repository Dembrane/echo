import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Box,
	Button,
	Group,
	Paper,
	PinInput,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { useAuthenticated } from "@/components/auth/hooks";
import { SignedInElsewhere } from "@/components/auth/SignedInElsewhere";
import { useResendCooldown } from "@/components/auth/useResendCooldown";
import {
	authErrorCode,
	describeAuthError,
} from "@/components/auth/utils/errorUtils";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { I18nLink } from "@/components/common/i18nLink";
import { Logo } from "@/components/common/Logo";
import { Protected } from "@/components/common/Protected";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { resetSupportRequestSeen } from "@/components/workspace/supportRequestPromptState";
import { LEGAL_PRIVACY_URL } from "@/config";
import { resetPromptSeen } from "@/features/accounts/help/tasksPromptState";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import {
	type OtherDevice,
	otherSessions,
	replaceOtherDevice,
	sendSignInCode,
	signInWithCode,
	signOut,
} from "@/lib/auth";
import { emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import { AccountsApiError, call, type ResponseOf } from "../api/client";
import { DpaHint } from "../DpaHint";
import { AccountsI18n } from "../i18n";
import { SignRoute } from "./SignRoute";
import { LogInButton, signPath as signPathOf } from "./signInLink";
import { clearAllDrafts } from "./signingDraft";

type Invite = Extract<ResponseOf<"signerInvite">, { status: "open" }>;
type RoomInvitation = Extract<ResponseOf<"roomInvite">, { status: "open" }>;

/**
 * The door to signing. A signing link from an invitation (`?invite=`) opens a page made for
 * the person it was sent to: who asked, for which document, their name and address filled
 * in, and a code to their inbox instead of a password. Someone new gets an account that
 * reaches only what they were asked to sign; nothing asks them to set up a workspace. A
 * person signed in under another address is stopped before the document, never dropped into
 * someone else's signing. Without a token it is the plain sign route behind sign-in.
 */
export const SignGate = () => (
	<AccountsI18n signing>
		<Gate />
	</AccountsI18n>
);

const Gate = () => {
	const [searchParams] = useSearchParams();
	const invite = searchParams.get("invite");
	const { loading, isAuthenticated } = useAuthenticated(false);
	// The loading screen is for the first answer only. The session is checked again when the
	// tab regains focus (the signer leaves to read the code in their mail), and for a signer
	// with no session yet that check counts as loading again: showing the loading screen then
	// would unmount the invitation and lose the step and the code typed into it.
	const answered = useRef(false);
	if (!loading) answered.current = true;
	if (!invite)
		return (
			<Protected>
				<SignRoute />
			</Protected>
		);
	if (loading && !answered.current) return <BeautifulLoading />;
	return <InvitePage token={invite} signedIn={isAuthenticated} />;
};

const useRouteIds = () => {
	const { organisationId = "", docId = "" } = useParams<{
		organisationId: string;
		docId: string;
	}>();
	return { docId, orgId: organisationId };
};

const useInvite = (token: string) => {
	const { orgId, docId } = useRouteIds();
	return useQuery({
		gcTime: 0,
		queryFn: () =>
			call("signerInvite", {
				params: { docId, orgId },
				query: { invite: token },
			}),
		queryKey: ["accounts", "invite", orgId, docId, token],
		retry: false,
	});
};

function InviteUnavailable({ retry }: { retry: () => void }) {
	return (
		<Frame>
			<Stack gap="md" data-testid="invite-unavailable">
				<Title order={2}>
					<Trans>This invitation could not be loaded</Trans>
				</Title>
				<Text>
					<Trans>Check your connection and try again.</Trans>
				</Text>
				<Button onClick={retry}>
					<Trans>Try again</Trans>
				</Button>
			</Stack>
		</Frame>
	);
}

/** Signed in under another address: a stop before anything opens or is accepted. */
function NotYou({ invitee, email }: { invitee: string | null; email: string }) {
	const queryClient = useQueryClient();
	const [leaving, setLeaving] = useState(false);
	const [failed, setFailed] = useState(false);
	const switchAccount = async () => {
		if (leaving) return;
		setFailed(false);
		setLeaving(true);
		try {
			await signOut();
			clearAllDrafts();
			emitAuthCacheBoundary();
			// Reset, not clear: the gate's own session query must refetch to show the invitation.
			await queryClient.resetQueries();
		} catch {
			setFailed(true);
		} finally {
			setLeaving(false);
		}
	};
	return (
		<Frame>
			<Stack gap="md" data-testid="invite-not-you">
				<Title order={2} style={{ overflowWrap: "anywhere" }}>
					{invitee ? (
						<Trans>This invitation is for {invitee}</Trans>
					) : (
						<Trans>Use the address that received this invitation</Trans>
					)}
				</Title>
				<Text>
					{invitee ? (
						<Trans>
							You're signed in as {email}. Sign out to open it as {invitee}.
						</Trans>
					) : (
						<Trans>You're signed in as {email}.</Trans>
					)}
				</Text>
				{failed && (
					<Alert color="red" role="alert">
						<Trans>We could not sign you out. Try again.</Trans>
					</Alert>
				)}
				<Button
					size="md"
					variant="filled"
					loading={leaving}
					onClick={switchAccount}
					data-testid="invite-switch-account"
				>
					<Trans>Sign out and continue</Trans>
				</Button>
				<Group justify="center">
					<Anchor component={I18nLink} to="/o" size="sm">
						<Trans>Stay signed in as {email}</Trans>
					</Anchor>
				</Group>
			</Stack>
		</Frame>
	);
}

/** An invalid token must not silently open the ordinary signing route. */
function InvitePage({ token, signedIn }: { token: string; signedIn: boolean }) {
	const { orgId, docId } = useRouteIds();
	const invite = useInvite(token);
	const me = useV2Me({ enabled: signedIn });
	useDocumentTitle(
		invite.data?.status === "open"
			? `${invite.data.document.title} | dembrane`
			: t`Sign | dembrane`,
	);
	if (invite.isLoading) return <BeautifulLoading />;
	if (!invite.data || invite.isError) {
		if (
			invite.error instanceof AccountsApiError &&
			[404, 422].includes(invite.error.status)
		)
			return <RoomGone />;
		return <InviteUnavailable retry={() => void invite.refetch()} />;
	}
	if (invite.data.status !== "open") {
		const signed = invite.data.status === "signed";
		const path = signPathOf(orgId, docId);
		return (
			<Frame>
				<Stack gap="md" data-testid="invite-closed">
					<Title order={2}>
						{signed ? (
							<Trans>Signing is complete for this link</Trans>
						) : invite.data.status === "expired" ? (
							<Trans>This offer has expired</Trans>
						) : (
							<Trans>This document is no longer open for signing</Trans>
						)}
					</Title>
					{signed ? (
						signedIn ? (
							<Button component={I18nLink} to={path}>
								<Trans>Open the document</Trans>
							</Button>
						) : (
							<LogInButton next={path} />
						)
					) : (
						<Text>
							<Trans>
								Ask the person who invited you for the current document.
							</Trans>
						</Text>
					)}
				</Stack>
			</Frame>
		);
	}
	if (signedIn) {
		if (me.isLoading) return <BeautifulLoading />;
		if (!me.data || me.isError)
			return <InviteUnavailable retry={() => void me.refetch()} />;
		const invitee = invite.data.signer.email.toLowerCase();
		const mine =
			invite.data.for_viewer ?? me.data.email.toLowerCase() === invitee;
		return mine ? (
			<SignRoute />
		) : (
			<NotYou invitee={invitee} email={me.data.email} />
		);
	}
	return <SignerInvite invite={invite.data} token={token} />;
}

/** The signer's invitation, as the shared invitation flow shows it. */
function SignerInvite({ invite, token }: { invite: Invite; token: string }) {
	const { orgId, docId } = useRouteIds();
	const queryClient = useQueryClient();
	const inviter = invite.inviter?.name;
	const org = invite.organisation.name;
	return (
		<OpenInvite
			person={invite.signer}
			hasAccount={invite.has_account}
			banner={
				inviter ? (
					<Trans>
						{inviter} from {org} invited you to sign
					</Trans>
				) : (
					<Trans>You have been asked to sign for {org}</Trans>
				)
			}
			title={invite.document.title}
			reference={invite.document.reference}
			signs
			onAccept={async (names) => {
				await call("acceptSignerInvite", {
					body: { ...names, invite: token },
					params: { docId, orgId },
				});
				resetPromptSeen();
				resetSupportRequestSeen();
				clearAllDrafts();
				emitAuthCacheBoundary();
				// Reset, not clear: nothing of a previous session survives, and the gate's
				// own session query refetches and opens the document.
				await queryClient.resetQueries();
			}}
		/>
	);
}

/**
 * An invitation's page before sign-in, the same for a signer and for someone brought into
 * the data room: who invited them, their names to confirm, a code to their inbox instead
 * of a password, then `onAccept` with the confirmed names. Only signing says that the
 * signature is electronic.
 */
function OpenInvite({
	person,
	hasAccount,
	banner,
	title,
	reference,
	roomExpiry,
	signs,
	onAccept,
}: {
	person: { email: string; first_name: string; last_name: string };
	hasAccount: boolean;
	banner: ReactNode;
	title: ReactNode;
	reference: string | null;
	roomExpiry?: string | undefined;
	/** An invitation to sign: says how it signs, and opens "the document". */
	signs: boolean;
	onAccept: (names: {
		first_name: string;
		last_name: string | null;
	}) => Promise<void>;
}) {
	const email = person.email;
	const [first, setFirst] = useState(person.first_name.slice(0, 100));
	const [last, setLast] = useState(person.last_name.slice(0, 100));
	const [step, setStep] = useState<"details" | "code">("details");
	const [code, setCode] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [entryError, setEntryError] = useState<unknown>(null);
	const [elsewhere, setElsewhere] = useState<{ devices: OtherDevice[] } | null>(
		null,
	);
	const [replacementError, setReplacementError] = useState("");
	const resendCooldown = useResendCooldown();

	const sendCode = async () => {
		if (!hasAccount && !first.trim()) {
			setError(t`Fill in your first name.`);
			return;
		}
		const resend = step === "code";
		if (busy || (resend && resendCooldown.wait > 0)) return;
		setBusy(true);
		setError("");
		try {
			await sendSignInCode(email);
			setStep("code");
			setCode("");
			resendCooldown.start();
			if (resend) toast.success(t`We sent a new code to ${email}.`);
		} catch (e) {
			setError(describeAuthError(e));
		} finally {
			setBusy(false);
		}
	};

	// Once a code is used, an acceptance failure needs a fresh invitation check, not another code.
	const enter = async () => {
		try {
			await onAccept({
				first_name: first.trim() || email.slice(0, 100),
				last_name: last.trim() || null,
			});
		} catch (e) {
			setEntryError(e);
		}
	};

	const submitCode = async (value: string) => {
		if (busy || value.length < 6) return;
		setBusy(true);
		setError("");
		try {
			await signInWithCode(email, value);
			const state = await otherSessions();
			if (state.held) {
				setReplacementError("");
				setElsewhere({ devices: state.devices });
				return;
			}
			await enter();
		} catch (e) {
			setError(
				e instanceof AccountsApiError
					? t`Something went wrong`
					: describeAuthError(e),
			);
			setCode("");
		} finally {
			setBusy(false);
		}
	};

	if (entryError) return <EntryFailed error={entryError} />;
	return (
		<Frame>
			{elsewhere && (
				<SignedInElsewhere
					devices={elsewhere.devices}
					loading={busy}
					error={replacementError}
					onConfirm={async (sessionId) => {
						setBusy(true);
						setReplacementError("");
						try {
							await replaceOtherDevice(sessionId);
							await enter();
						} catch (error) {
							const state = await otherSessions().catch(() => null);
							if (state?.held) setElsewhere({ devices: state.devices });
							const code = authErrorCode(error);
							setReplacementError(
								code === "HTTP_409" || code === "CONFLICT"
									? t`Your active devices changed. Choose a device again.`
									: t`Something went wrong`,
							);
						} finally {
							setBusy(false);
						}
					}}
					onCancel={async () => {
						setElsewhere(null);
						await signOut().catch(() => {});
					}}
				/>
			)}
			<Stack gap="lg" data-testid="invite-page">
				<Stack gap={4}>
					<Text c="dimmed" data-testid="invite-banner">
						{banner}
					</Text>
					<Title order={2}>{title}</Title>
					{reference && (
						<Text size="sm" c="dimmed">
							{reference}
						</Text>
					)}
				</Stack>

				{!signs && <RoomScope expires={roomExpiry} />}
				{error && (
					<Alert color="red" role="alert">
						{error}
					</Alert>
				)}

				{step === "details" ? (
					<Stack gap="md">
						{hasAccount ? (
							<Text>
								{signs ? (
									<Trans>
										You already have a dembrane account with {email}. We'll
										email you a code to open the document.
									</Trans>
								) : (
									<Trans>
										You already have a dembrane account with {email}. We'll
										email you a code to log in.
									</Trans>
								)}
							</Text>
						) : (
							<>
								<Text>
									{signs ? (
										<Trans>
											Check your name, and we'll email you a code to open the
											document. You don't need a password.
										</Trans>
									) : (
										<Trans>
											Check your name, and we'll email you a code to log in. You
											don't need a password.
										</Trans>
									)}
								</Text>
								<Group grow gap="sm" align="flex-start">
									<TextInput
										size="md"
										label={<Trans>First name</Trans>}
										maxLength={100}
										autoComplete="given-name"
										value={first}
										onChange={(e) => setFirst(e.currentTarget.value)}
										data-testid="invite-first-name"
									/>
									<TextInput
										size="md"
										label={<Trans>Last name</Trans>}
										maxLength={100}
										autoComplete="family-name"
										value={last}
										onChange={(e) => setLast(e.currentTarget.value)}
										data-testid="invite-last-name"
									/>
								</Group>
							</>
						)}
						<Stack gap="xs" data-testid="invite-email">
							<Text size="sm" c="dimmed">
								<Trans>The invitation was sent to</Trans>
							</Text>
							<Text style={{ overflowWrap: "anywhere" }}>{email}</Text>
						</Stack>
						<Button
							size="md"
							variant="filled"
							mt={8}
							loading={busy}
							onClick={sendCode}
							data-testid="invite-send-code"
						>
							<Trans>Email me a code</Trans>
						</Button>
					</Stack>
				) : (
					<Stack gap="md">
						<Text>
							<Trans>Enter the six-digit code we sent to {email}.</Trans>
						</Text>
						<PinInput
							length={6}
							type="number"
							size="md"
							oneTimeCode
							inputMode="numeric"
							value={code}
							onChange={setCode}
							onComplete={signs ? submitCode : undefined}
							aria-label={t`Six-digit code`}
							data-testid="invite-code"
						/>
						<Button
							size="md"
							variant="filled"
							mt={8}
							loading={busy}
							disabled={code.length < 6}
							onClick={() => submitCode(code)}
							data-testid="invite-open"
						>
							{signs ? (
								<Trans>Open the document</Trans>
							) : (
								<Trans>Join the room</Trans>
							)}
						</Button>
						{/* Same for every address, so it never says whether one is known. */}
						<Stack gap={4} align="center">
							<Button
								variant="subtle"
								color="gray"
								disabled={resendCooldown.wait > 0}
								onClick={sendCode}
							>
								{resendCooldown.wait > 0 ? (
									<Trans>Send a new code in {resendCooldown.wait}s</Trans>
								) : (
									<Trans>Send a new code</Trans>
								)}
							</Button>
							<Text
								size="sm"
								c="dimmed"
								ta="center"
								style={{ textWrap: "balance" }}
								data-testid="invite-no-code"
							>
								<Trans>
									No code after a minute? Check your spam folder, or ask the
									person who shared this with you to add you.
								</Trans>
							</Text>
						</Stack>
					</Stack>
				)}

				<Text size="sm" c="dimmed" data-testid="invite-consent">
					{signs && (
						<>
							<Trans>
								You'll sign electronically. Your electronic signature is as
								binding as one made by hand.
							</Trans>{" "}
						</>
					)}
					<Anchor
						href={LEGAL_PRIVACY_URL}
						target="_blank"
						rel="noreferrer"
						size="sm"
					>
						<Trans>How we handle your details</Trans>
					</Anchor>
				</Text>
			</Stack>
		</Frame>
	);
}

/** One card on parchment, as the emails that lead here look; works on a phone. */
function Frame({ children }: { children: ReactNode }) {
	return (
		<Box
			mih="100dvh"
			px="md"
			py={{ base: 32, sm: 64 }}
			style={{ background: "var(--app-background)" }}
		>
			<Box maw={480} mx="auto" style={{ overflowWrap: "anywhere" }}>
				<Box mb="lg">
					<Logo hideTitle={false} alwaysDembrane hideEnvBadge />
				</Box>
				<Paper p={{ base: "lg", sm: "xl" }} radius={0} withBorder>
					{children}
				</Paper>
			</Box>
		</Box>
	);
}

// ── the data room's invitation ─────────────────────────────────────────

/**
 * The page the room invitation email links to (/o/:orgId/account/join?invite=): who
 * invited them to which organisation, their names, the same code sign-in as the signer's
 * page, then accept once and land on the organisation's overview, in the room. An
 * accepted invitation offers to log in; a closed or withdrawn one says so; someone signed
 * in under another address is stopped before anything is accepted.
 */
export const RoomJoinGate = () => (
	<AccountsI18n signing>
		<RoomGate />
	</AccountsI18n>
);

const ROOM_HOME = (orgId: string) => `/o/${orgId}/overview`;

const useRoomInvite = (token: string) => {
	const { orgId } = useRouteIds();
	return useQuery({
		gcTime: 0,
		queryFn: () =>
			call("roomInvite", { params: { orgId }, query: { invite: token } }),
		queryKey: ["accounts", "room-invite", orgId, token],
		retry: false,
	});
};

const RoomGate = () => {
	const [searchParams] = useSearchParams();
	const token = searchParams.get("invite") ?? "";
	const { loading, isAuthenticated } = useAuthenticated(false);
	// As the signer's gate: the loading screen only for the first answer, so a focus
	// check while the code is being read does not unmount the page.
	const answered = useRef(false);
	if (!loading) answered.current = true;
	if (loading && !answered.current) return <BeautifulLoading />;
	return <RoomInvitePage token={token} signedIn={isAuthenticated} />;
};

function RoomScope({ expires }: { expires?: string | undefined }) {
	const { i18n } = useLingui();
	const deadline =
		expires &&
		new Intl.DateTimeFormat(i18n.locale, {
			dateStyle: "medium",
			hourCycle: "h23",
			timeStyle: "short",
			timeZone: "UTC",
		}).format(new Date(expires));
	return (
		<Stack gap={4} data-testid="room-scope">
			<Text>
				<Trans>
					If you are new to this organisation, joining the room also makes you a
					member. This can give you access to shared workspaces.
				</Trans>
			</Text>
			<Text size="sm">
				<Trans>
					This invitation does not give you signing rights or access to
					invoices.
				</Trans>
			</Text>
			{deadline && (
				<Text size="sm">
					<Trans>This invitation expires on {deadline} UTC.</Trans>
				</Text>
			)}
		</Stack>
	);
}

function EntryFailed({ error }: { error: unknown }) {
	return (
		<Frame>
			<Stack gap="md" data-testid="invite-failed">
				<ErrorNotice error={error} />
				<Button onClick={() => window.location.reload()}>
					<Trans>Check invitation again</Trans>
				</Button>
			</Stack>
		</Frame>
	);
}

/** Following a link, returning to a tab or refreshing it never joins an organisation. */
function RoomSignedIn({
	token,
	invite,
}: {
	token: string;
	invite: RoomInvitation;
}) {
	const { orgId } = useRouteIds();
	const queryClient = useQueryClient();
	const navigate = useI18nNavigate();
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<unknown>(null);
	const accept = async () => {
		if (busy) return;
		setBusy(true);
		try {
			await call("acceptRoomInvite", {
				body: {
					first_name:
						invite.person.first_name || invite.person.email.slice(0, 100),
					invite: token,
					last_name: invite.person.last_name || null,
				},
				params: { orgId },
			});
			await queryClient.resetQueries();
			navigate(ROOM_HOME(orgId), { replace: true });
		} catch (error) {
			setFailed(error);
		}
	};
	if (failed) return <EntryFailed error={failed} />;
	const org = invite.organisation.name;
	const email = invite.person.email;
	return (
		<Frame>
			<Stack gap="md" data-testid="invite-confirm">
				<Title order={2}>
					<Trans>You are invited to {org}</Trans>
				</Title>
				<Text>
					<Trans>You're signed in as {email}.</Trans>
				</Text>
				<RoomScope expires={invite.expires_at} />
				<Button loading={busy} onClick={accept} data-testid="invite-join">
					<Trans>Join the room</Trans>
				</Button>
				<Anchor component={I18nLink} to="/o">
					<Trans>Not now</Trans>
				</Anchor>
			</Stack>
		</Frame>
	);
}

function RoomInvitePage({
	token,
	signedIn,
}: {
	token: string;
	signedIn: boolean;
}) {
	const { orgId } = useRouteIds();
	const invite = useRoomInvite(token);
	const me = useV2Me({ enabled: signedIn });
	const navigate = useI18nNavigate();
	const queryClient = useQueryClient();
	useDocumentTitle(
		invite.data?.status === "open"
			? `${invite.data.organisation.name} | dembrane`
			: t`Invitation | dembrane`,
	);
	if (invite.isLoading) return <BeautifulLoading />;
	if (!invite.data || invite.isError) {
		if (
			invite.error instanceof AccountsApiError &&
			[404, 422].includes(invite.error.status)
		)
			return <RoomGone />;
		return <InviteUnavailable retry={() => void invite.refetch()} />;
	}
	if (invite.data.status === "closed" || invite.data.status === "expired")
		return <RoomClosed expired={invite.data.status === "expired"} />;
	if (invite.data.status === "accepted") {
		if (signedIn && invite.data.for_viewer === false)
			return <NotYou invitee={null} email={me.data?.email ?? ""} />;
		return (
			<Frame>
				<Stack gap="md" data-testid="invite-accepted">
					<Title order={2}>
						<Trans>This invitation has already been accepted</Trans>
					</Title>
					{signedIn ? (
						<Button component={I18nLink} to={ROOM_HOME(orgId)}>
							<Trans>Open the room</Trans>
						</Button>
					) : (
						<>
							<Text>
								<Trans>Log in to read the offer and the DPA.</Trans>
							</Text>
							<LogInButton next={ROOM_HOME(orgId)} />
						</>
					)}
				</Stack>
			</Frame>
		);
	}
	if (invite.data.status !== "open") return <RoomClosed expired={false} />;
	if (signedIn) {
		if (me.isLoading) return <BeautifulLoading />;
		if (!me.data || me.isError)
			return <InviteUnavailable retry={() => void me.refetch()} />;
		const invitee = invite.data.person.email.toLowerCase();
		const mine =
			invite.data.for_viewer ?? me.data.email.toLowerCase() === invitee;
		return mine ? (
			<RoomSignedIn token={token} invite={invite.data} />
		) : (
			<NotYou invitee={invitee} email={me.data.email} />
		);
	}
	const inviter = invite.data.inviter?.name;
	const org = invite.data.organisation.name;
	return (
		<OpenInvite
			person={invite.data.person}
			hasAccount={invite.data.has_account}
			banner={
				inviter ? (
					<Trans>
						{inviter} invited you to {org}
					</Trans>
				) : (
					<Trans>You are invited to {org}</Trans>
				)
			}
			title={
				<DpaHint>
					<span>
						<Trans>Read the offer and the DPA with your team</Trans>
					</span>
				</DpaHint>
			}
			reference={null}
			roomExpiry={invite.data.expires_at}
			signs={false}
			onAccept={async (names) => {
				await call("acceptRoomInvite", {
					body: { ...names, invite: token },
					params: { orgId },
				});
				resetPromptSeen();
				resetSupportRequestSeen();
				emitAuthCacheBoundary();
				await queryClient.resetQueries();
				navigate(ROOM_HOME(orgId), { replace: true });
			}}
		/>
	);
}

function RoomGone() {
	return (
		<Frame>
			<Stack gap="md" data-testid="invite-gone">
				<Title order={2}>
					<Trans>This link no longer works</Trans>
				</Title>
				<Text>
					<Trans>
						The invitation was withdrawn, or a newer one replaced it. Ask the
						person who invited you to send it again.
					</Trans>
				</Text>
			</Stack>
		</Frame>
	);
}

function RoomClosed({ expired }: { expired: boolean }) {
	return (
		<Frame>
			<Stack gap="md" data-testid="invite-closed">
				<Title order={2}>
					{expired ? (
						<Trans>This invitation has expired</Trans>
					) : (
						<Trans>This invitation has closed</Trans>
					)}
				</Title>
				<Text>
					<Trans>Ask the person who invited you to send a new one.</Trans>
				</Text>
			</Stack>
		</Frame>
	);
}
