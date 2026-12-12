import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Container,
	Loader,
	Paper,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import {
	useAuthenticated,
	useCurrentUser,
	useLogoutMutation,
} from "@/components/auth/hooks";
import { toast } from "@/components/common/Toaster";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	useAcceptInviteByHash,
	useInviteByHash,
	usePublicInviteStatus,
} from "@/hooks/useMyInvites";
import { presentError } from "@/lib/errors/present";

import { displayRole, roleLevel } from "@/lib/roles";

// Only the server can confirm the role and destination. Email is a sign-in hint.
export const AcceptInviteRoute = () => {
	const [searchParams] = useSearchParams();
	const navigate = useI18nNavigate();
	const { isAuthenticated, loading: authLoading } = useAuthenticated();
	const { data: currentUser } = useCurrentUser({ enabled: isAuthenticated });
	const acceptMutation = useAcceptInviteByHash();
	const logoutMutation = useLogoutMutation();
	const [errorMsg, setErrorMsg] = useState<string>("");
	// 402 = cap reached → yellow retry; anything else stays red.
	// Status-based instead of substring-matching the i18n'd copy.
	const [errorStatus, setErrorStatus] = useState<number | null>(null);

	const hash = searchParams.get("h") || "";
	const invitedEmail = (searchParams.get("email") || "").toLowerCase();
	const myEmail = (currentUser?.email || "").toLowerCase();
	const emailMismatch =
		isAuthenticated && !!invitedEmail && !!myEmail && invitedEmail !== myEmail;

	// Authenticated inspect only fires when email matches; the other
	// branches render their own UI without hitting this endpoint.
	const canInspect = isAuthenticated && !!hash && !emailMismatch;
	const inspect = useInviteByHash(hash, { enabled: canInspect });

	// Public probe gates the unauth path so a cancelled/expired hash
	// doesn't bounce visitors into register → stray personal org.
	const canProbePublic = !authLoading && !isAuthenticated && !!hash;
	const probe = usePublicInviteStatus(invitedEmail, hash, {
		enabled: canProbePublic,
	});

	const { data: inviteState, isLoading: inspectLoading } = inspect;
	const { data: publicInviteState, isLoading: publicInspectLoading } = probe;
	const lookup = isAuthenticated ? inspect : probe;
	const invite = emailMismatch ? undefined : lookup.data;
	const resolvedWorkspaceName = invite?.workspace_name || invite?.org_name;
	const roleName = displayRole(invite?.role);
	const deadline = invite?.expires_at
		? new Date(invite.expires_at).toISOString().slice(0, 16).replace("T", " ")
		: null;
	const roleChange =
		inviteState?.status === "pending" &&
		inviteState.type === "org" &&
		inviteState.is_member &&
		inviteState.current_role &&
		roleLevel(inviteState.role) > roleLevel(inviteState.current_role);
	const title = resolvedWorkspaceName
		? t`Invitation to ${resolvedWorkspaceName}`
		: t`Invitation`;
	useDocumentTitle(`${title} | dembrane`);

	// Onboarding handles ordinary Members and workspace invitations.
	const needsOnboarding = canInspect && inviteState?.status === "not_onboarded";
	useEffect(() => {
		if (needsOnboarding) navigate("/onboarding", { replace: true });
	}, [needsOnboarding, navigate]);

	// Preserve invite URL through login/register. Pass the invited email
	// as a separate query param so /register pre-fills the form.
	const query = new URLSearchParams({ h: hash });
	if (invitedEmail) query.set("email", invitedEmail);
	const currentUrl = `${window.location.pathname}?${query}`;
	const emailQs = invitedEmail
		? `&email=${encodeURIComponent(invitedEmail)}`
		: "";
	const loginUrl = `/login?next=${encodeURIComponent(currentUrl)}${emailQs}`;
	const registerUrl = `/register?next=${encodeURIComponent(currentUrl)}${emailQs}`;

	const handleAccept = async () => {
		if (!hash) {
			toast.error(t`Invalid invite link`);
			return;
		}
		setErrorMsg("");
		setErrorStatus(null);
		try {
			const data = await acceptMutation.mutateAsync({
				claimedRole: inviteState?.role,
				hash,
			});
			// already_member / healed shouldn't toast "Joined!" —
			// the user was already in.
			if (data.status === "success" || !data.status) {
				toast.success(t`You're in`);
			}
			setTimeout(() => {
				// Org-only acceptance lands on /o (WorkspaceSelectorRoute surfaces DiscoverableWorkspaces per-org).
				if (data.type === "org") {
					navigate("/o");
				} else if (data.workspace_id) {
					navigate(`/w/${data.workspace_id}/home`);
				} else {
					navigate("/o");
				}
			}, 800);
		} catch (err) {
			const msg = (await presentError(err, i18n)).message;
			const status =
				err instanceof Error
					? ((err as Error & { status?: number }).status ?? null)
					: null;
			setErrorMsg(msg);
			setErrorStatus(status);
			if (status === 400 || status === 404 || status === 409)
				await inspect.refetch();
		}
	};

	const handleLogoutAndRetry = () => {
		// Drop the session; ?next= brings them back here after auth so
		// the inspect path agrees on email.
		logoutMutation.mutate({
			doRedirect: true,
			next: currentUrl,
		});
	};

	if (authLoading) {
		return (
			<Container size="sm" py="xl">
				<Stack align="center" mt="20vh">
					<Loader size="sm" color="gray" />
				</Stack>
			</Container>
		);
	}

	return (
		<Container size="xs" py="xl" px="lg">
			<Stack gap="lg" mt="10vh">
				<Paper p="xl" radius="md" withBorder>
					<Stack gap="md">
						<Stack gap="xs">
							<Title order={2}>{title}</Title>
							{invite?.status === "pending" &&
								!lookup.isError &&
								(!isAuthenticated || !inviteState?.is_member || roleChange) && (
									<>
										{roleName && (
											<Text size="sm">
												{roleChange ? (
													<Trans>
														Your organisation role will change to {roleName}.
													</Trans>
												) : (
													<Trans>You have been invited as {roleName}.</Trans>
												)}
											</Text>
										)}
										{invite.type === "org" && invite.role === "billing" && (
											<Text size="sm">
												{roleChange ? (
													<Trans>
														You will lose access to workspaces you can only open
														as a Member. You keep any direct workspace access.
													</Trans>
												) : (
													<Trans>
														Billing lets you manage invoices and sign unassigned
														documents. It does not give you workspace access.
													</Trans>
												)}
											</Text>
										)}
										{!roleChange && invite.role !== "billing" && (
											<Text size="sm" c="dimmed" lh={1.5}>
												{invite.type === "org" ? (
													<Trans>
														Join this organisation to discover workspaces and
														collaborate with your team.
													</Trans>
												) : (
													<Trans>
														Join this workspace to collaborate on conversations,
														share insights, and build reports together.
													</Trans>
												)}
											</Text>
										)}
										{deadline && (
											<Text size="sm">
												<Trans>
													This invitation expires on {deadline} UTC.
												</Trans>
											</Text>
										)}
									</>
								)}
						</Stack>
						{hash && !emailMismatch && lookup.isError && (
							<Alert color="red" variant="light">
								<Stack gap="xs">
									<Text size="sm">
										<Trans>We could not check this invitation.</Trans>
									</Text>
									<Button
										loading={lookup.isFetching}
										onClick={() => void lookup.refetch()}
									>
										<Trans>Try again</Trans>
									</Button>
								</Stack>
							</Alert>
						)}

						{/* Missing hash → can't identify the invite; copy stays
						    generic to avoid leaking link structure. */}
						{!hash && (
							<Alert color="red" variant="light">
								<Stack gap="xs">
									<Text size="sm">
										<Trans>This invite link isn't valid</Trans>
									</Text>
									<Text size="xs">
										<Trans>
											Open the original invitation email and click the link from
											there, or ask the inviter to send a new invite.
										</Trans>
									</Text>
								</Stack>
							</Alert>
						)}

						{/* Unauth path — register/login only show on `pending`,
						    so dead hashes can't fall through into signup. */}
						{hash && !isAuthenticated && !probe.isError && (
							<>
								{publicInspectLoading && (
									<Stack align="center" py="md">
										<Loader size="sm" color="gray" />
									</Stack>
								)}

								{!publicInspectLoading &&
									publicInviteState?.status === "not_found" && (
										<Alert color="red" variant="light">
											<Stack gap="xs">
												<Text size="sm">
													<Trans>This invite is no longer valid</Trans>
												</Text>
												<Text size="xs">
													<Trans>
														The admin may have cancelled it, or the link was
														tampered with. Ask the inviter to send a new one.
													</Trans>
												</Text>
											</Stack>
										</Alert>
									)}

								{!publicInspectLoading &&
									publicInviteState?.status === "expired" && (
										<Alert color="yellow" variant="light">
											<Stack gap="xs">
												<Text size="sm">
													<Trans>This invite has expired</Trans>
												</Text>
												<Text size="xs">
													<Trans>
														Ask the person who invited you to send a new link.
													</Trans>
												</Text>
											</Stack>
										</Alert>
									)}

								{!publicInspectLoading &&
									publicInviteState?.status === "workspace_deleted" && (
										<Alert color="red" variant="light">
											<Stack gap="xs">
												<Text size="sm">
													<Trans>This workspace no longer exists</Trans>
												</Text>
												<Text size="xs">
													<Trans>
														The workspace this invite was for has been deleted.
														There's nothing to join.
													</Trans>
												</Text>
											</Stack>
										</Alert>
									)}

								{!publicInspectLoading &&
									publicInviteState?.status === "org_deleted" && (
										<Alert color="red" variant="light">
											<Stack gap="xs">
												<Text size="sm">
													<Trans>This organisation no longer exists</Trans>
												</Text>
												<Text size="xs">
													<Trans>
														The organisation this invite was for has been
														deleted. There's nothing to join.
													</Trans>
												</Text>
											</Stack>
										</Alert>
									)}

								{/* Already accepted — offer login (registering would
								    duplicate an existing account). */}
								{!publicInspectLoading &&
									publicInviteState?.status === "accepted" && (
										<Stack gap="sm">
											<Alert color="primary" variant="light">
												<Stack gap="xs">
													<Text size="sm">
														<Trans>This invite has already been used</Trans>
													</Text>
													<Text size="xs">
														<Trans>
															Log in to {resolvedWorkspaceName} to continue.
														</Trans>
													</Text>
												</Stack>
											</Alert>
											<Button
												variant="filled"
												size="md"
												fullWidth
												onClick={() => navigate(loginUrl)}
											>
												<Trans>Log in</Trans>
											</Button>
										</Stack>
									)}

								{!invitedEmail && (
									<Button onClick={() => navigate(loginUrl)}>
										<Trans>Log in</Trans>
									</Button>
								)}
								{!publicInspectLoading &&
									publicInviteState?.status === "pending" && (
										<Stack gap="sm">
											<Button
												variant="filled"
												size="md"
												fullWidth
												onClick={() => navigate(registerUrl)}
											>
												<Trans>Create an account to join</Trans>
											</Button>
											<Button
												size="md"
												fullWidth
												onClick={() => navigate(loginUrl)}
											>
												<Trans>Already have an account? Log in</Trans>
											</Button>
										</Stack>
									)}
							</>
						)}

						{/* Email mismatch — accept would 404; offer logout + retry. */}
						{hash && isAuthenticated && emailMismatch && (
							<Stack gap="sm">
								<Alert color="yellow" variant="light">
									<Stack gap="xs">
										<Text size="sm">
											<Trans>This invite isn't for this account</Trans>
										</Text>
										<Text size="xs">
											<Trans>
												The invite was sent to {invitedEmail}, but you're signed
												in as {myEmail}. Log out and sign up with the right
												address, or ask the admin to re-invite {myEmail}.
											</Trans>
										</Text>
									</Stack>
								</Alert>
								<Button
									variant="filled"
									size="md"
									fullWidth
									loading={logoutMutation.isPending}
									onClick={handleLogoutAndRetry}
								>
									<Trans>Log out and use the invited email</Trans>
								</Button>
								<Button
									size="md"
									fullWidth
									variant="subtle"
									color="gray"
									onClick={() => navigate("/o")}
								>
									<Trans>Back to my workspaces</Trans>
								</Button>
							</Stack>
						)}

						{/* Auth + email match — inspect drives the rest. */}
						{hash && isAuthenticated && !emailMismatch && !inspect.isError && (
							<>
								{(inspectLoading || needsOnboarding) && (
									<Stack align="center" py="md">
										<Loader size="sm" color="gray" />
									</Stack>
								)}

								{!inspectLoading && inviteState?.status === "not_found" && (
									<Alert color="red" variant="light">
										<Stack gap="xs">
											<Text size="sm">
												<Trans>
													This invite link isn't valid for this account
												</Trans>
											</Text>
											<Text size="xs">
												<Trans>
													The link may have been removed, or it was sent to a
													different email address. Ask the inviter to send a new
													one.
												</Trans>
											</Text>
										</Stack>
									</Alert>
								)}

								{!inspectLoading && inviteState?.status === "expired" && (
									<Alert color="yellow" variant="light">
										<Stack gap="xs">
											<Text size="sm">
												<Trans>This invite has expired</Trans>
											</Text>
											<Text size="xs">
												<Trans>
													Ask the person who invited you to send a new link.
												</Trans>
											</Text>
										</Stack>
									</Alert>
								)}

								{!inspectLoading &&
									inviteState?.status === "workspace_deleted" && (
										<Alert color="red" variant="light">
											<Stack gap="xs">
												<Text size="sm">
													<Trans>This workspace no longer exists</Trans>
												</Text>
												<Text size="xs">
													<Trans>
														The workspace this invite was for has been deleted.
														There's nothing to join.
													</Trans>
												</Text>
											</Stack>
										</Alert>
									)}

								{!inspectLoading && inviteState?.status === "org_deleted" && (
									<Alert color="red" variant="light">
										<Stack gap="xs">
											<Text size="sm">
												<Trans>This organisation no longer exists</Trans>
											</Text>
											<Text size="xs">
												<Trans>
													The organisation this invite was for has been deleted.
													There's nothing to join.
												</Trans>
											</Text>
										</Stack>
									</Alert>
								)}

								{/* Consumed. No "Accept and join" — jump-to-workspace
								    if they're a member, ask-admin if they're not. */}
								{!inspectLoading && inviteState?.status === "accepted" && (
									<Stack gap="sm">
										<Alert color="primary" variant="light">
											<Stack gap="xs">
												<Text size="sm">
													<Trans>This invite has already been used</Trans>
												</Text>
												{inviteState.is_member ? (
													<Text size="xs">
														<Trans>
															You're already a member of {resolvedWorkspaceName}
															.
														</Trans>
													</Text>
												) : (
													<Text size="xs">
														<Trans>
															Your invite was already accepted, but you're no
															longer a member of {resolvedWorkspaceName}. Ask
															the admin to re-invite you.
														</Trans>
													</Text>
												)}
											</Stack>
										</Alert>
										{inviteState.is_member &&
											(inviteState.type === "org"
												? inviteState.org_id
												: inviteState.workspace_id) && (
												<Button
													variant="filled"
													size="md"
													fullWidth
													onClick={() =>
														navigate(
															inviteState.type === "org"
																? "/o"
																: `/w/${inviteState.workspace_id}/home`,
														)
													}
												>
													<Trans>Take me to {resolvedWorkspaceName}</Trans>
												</Button>
											)}
										<Button
											size="md"
											fullWidth
											variant="subtle"
											color="gray"
											onClick={() => navigate("/o")}
										>
											<Trans>Back to my workspaces</Trans>
										</Button>
									</Stack>
								)}

								{/* An independent Members invitation can still offer a higher role. */}
								{!inspectLoading &&
									inviteState?.status === "pending" &&
									inviteState.is_member &&
									!roleChange && (
										<Stack gap="sm">
											<Alert color="primary" variant="light">
												<Text size="sm">
													<Trans>
														You're already in {resolvedWorkspaceName}.
													</Trans>
												</Text>
											</Alert>
											{(inviteState.type === "org"
												? inviteState.org_id
												: inviteState.workspace_id) && (
												<Button
													variant="filled"
													size="md"
													fullWidth
													onClick={() =>
														navigate(
															inviteState.type === "org"
																? "/o"
																: `/w/${inviteState.workspace_id}/home`,
														)
													}
												>
													<Trans>Take me to {resolvedWorkspaceName}</Trans>
												</Button>
											)}
										</Stack>
									)}

								{!inspectLoading &&
									inviteState?.status === "pending" &&
									(!inviteState.is_member || roleChange) && (
										<>
											<Stack gap="sm">
												<Button
													variant="filled"
													size="md"
													fullWidth
													loading={acceptMutation.isPending}
													onClick={handleAccept}
												>
													{errorMsg ? (
														<Trans>Try again</Trans>
													) : roleChange ? (
														<Trans>Accept {roleName} role</Trans>
													) : (
														<Trans>Accept and join</Trans>
													)}
												</Button>
												<Button
													size="md"
													fullWidth
													variant="subtle"
													color="gray"
													onClick={() => navigate("/o")}
												>
													<Trans>Not now</Trans>
												</Button>
											</Stack>

											{errorMsg && (
												<Alert
													color={errorStatus === 402 ? "yellow" : "red"}
													variant="light"
												>
													<Stack gap="xs">
														<Text size="sm">
															<Trans>Couldn't join right now</Trans>
														</Text>
														<Text size="xs">{errorMsg}</Text>
														{errorStatus === 402 && (
															<Text size="xs" c="dimmed">
																<Trans>
																	Your invite is still pending. Try again once
																	the admin frees a seat or upgrades the
																	workspace.
																</Trans>
															</Text>
														)}
													</Stack>
												</Alert>
											)}
										</>
									)}
							</>
						)}
					</Stack>
				</Paper>

				<Text size="xs" c="dimmed" ta="center">
					<Trans>Didn't expect this? You can safely ignore this page.</Trans>
				</Text>
			</Stack>
		</Container>
	);
};
