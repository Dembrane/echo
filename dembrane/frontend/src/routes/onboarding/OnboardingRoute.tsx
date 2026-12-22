import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Checkbox,
	Group,
	Loader,
	Radio,
	Stack,
	Stepper,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { useCurrentUser } from "@/components/auth/hooks";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { InviteEmailList } from "@/components/organisation/InviteEmailList";
import {
	latestRelease,
	rememberReleaseLocally,
	saveSeenRelease,
} from "@/components/release/releaseVideo";
import { useVoiceTranscription } from "@/components/voice/useVoiceTranscription";
import { VoiceInputError } from "@/components/voice/VoiceInputError";
import { VoiceTextField } from "@/components/voice/VoiceTextField";
import { mergeTranscriptIntoDraft } from "@/components/voice/voiceInput";
import { API_BASE_URL } from "@/config";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useMyInvites } from "@/hooks/useMyInvites";
import { useV2Me } from "@/hooks/useV2Me";
import { useWorkspace } from "@/hooks/useWorkspace";
import { track } from "@/lib/analytics/events";
import { ApiRequestError } from "@/lib/errors/read";
import { toastForEmail } from "@/lib/errors/toastForEmail";
import { isOutsiderRole } from "@/lib/roles";
import { postOnboardingPath } from "./landing";

async function completeOnboarding(orgName: string) {
	const response = await fetch(`${API_BASE_URL}/v2/onboarding/complete`, {
		body: JSON.stringify({ org_name: orgName }),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "POST",
	});
	if (!response.ok) {
		const data = await response.json().catch(() => ({}));
		throw new ApiRequestError(response.status, data);
	}
	return response.json();
}

async function sendInvite(workspaceId: string, email: string) {
	const response = await fetch(
		`${API_BASE_URL}/v2/workspaces/${workspaceId}/invite`,
		{
			body: JSON.stringify({ email, role: "member" }),
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			method: "POST",
		},
	);
	if (!response.ok) {
		const data = await response.json().catch(() => ({}));
		throw new ApiRequestError(response.status, data);
	}
	return response.json();
}

// The same ceiling as the feedback box; the server cuts at it too.
const MAX_PROBLEM_CHARS = 5000;
const ANSWERS_VERSION = "26-nov-26";

// The workspace this visit created and the step reached, so a reload mid-flow keeps both.
const VISIT_KEY = "onboarding_visit";
type Visit = { workspaceId: string; step: "invite" | "questions" };
const readVisit = (): Visit | null => {
	try {
		return JSON.parse(window.sessionStorage.getItem(VISIT_KEY) ?? "null");
	} catch {
		return null;
	}
};
const writeVisit = (visit: Visit | null) => {
	try {
		if (visit) window.sessionStorage.setItem(VISIT_KEY, JSON.stringify(visit));
		else window.sessionStorage.removeItem(VISIT_KEY);
	} catch {}
};

export const OnboardingRoute = () => {
	const navigate = useI18nNavigate();
	const { language } = useParams();
	const queryClient = useQueryClient();
	const user = useCurrentUser();
	const { data: meV2, isLoading: meLoading } = useV2Me();
	const { setWorkspace } = useWorkspace();

	// Invited users see a different flow — they're not creating a organisation,
	// they're joining one (or several). Pull the invite list so we can
	// show them which workspaces they're about to land in.
	// Fixed when the flow starts: onboarding accepts the invites, which flips the live flag.
	const [startedWithInvites, setStartedWithInvites] = useState<boolean | null>(
		null,
	);
	const hasInvites = startedWithInvites ?? meV2?.has_pending_invites === true;
	const { data: pendingInvites } = useMyInvites({
		enabled: hasInvites,
	});
	const displayName = (user.data as Record<string, string>)?.first_name || "";
	const inviteOrganisations = Array.from(
		new Set(
			(pendingInvites ?? [])
				.map((i) => i.org_name?.trim())
				.filter((name): name is string => Boolean(name)),
		),
	);
	const isOnlyOutsiderInvite =
		pendingInvites &&
		pendingInvites.length > 0 &&
		pendingInvites.every((i) => isOutsiderRole(i.role));
	// The designer's onboarding split:
	// users with projects from before workspaces existed see the "migration"
	// copy; users with no legacy projects see the fresh-setup copy. hasInvites
	// takes precedence over both (they're here to join a organisation, not set one up).
	const isLegacyUser = meV2?.has_legacy_projects === true;
	const defaultOrgName = displayName ? `${displayName}'s Organisation` : "";

	const [orgName, setOrgName] = useState(defaultOrgName);
	const [inviteEmails, setInviteEmails] = useState<string[]>([""]);
	const [step, setStep] = useState<"loading" | "org" | "invite" | "questions">(
		"loading",
	);
	const [workspaceId, setWorkspaceId] = useState<string | null>(
		() => readVisit()?.workspaceId ?? null,
	);
	const [sendingInvites, setSendingInvites] = useState(false);
	const [ready, setReady] = useState(false);
	// ISSUE-012 questionnaire. Required but non-blocking — the user can skip
	// and still reach /o. q1 is select-many; q2/q3 are yes/no.
	const [q1, setQ1] = useState<string[]>([]);
	const [q2, setQ2] = useState<string | null>(null);
	const [q3, setQ3] = useState<string | null>(null);
	// Step 3 asks one question at a time. The training question (q3) only
	// appears when the high-risk answer (q2) is "yes", so the ordered list of
	// sub-questions is derived from q2. qSubStep indexes into it.
	const [qSubStep, setQSubStep] = useState(0);
	// The open question comes last: two quick clicks first, then the one that takes effort.
	const questionFlow =
		q2 === "yes"
			? ["risk", "training", "usage", "problem"]
			: ["risk", "usage", "problem"];
	const [problem, setProblem] = useState("");
	const [problemVoiceUsed, setProblemVoiceUsed] = useState(false);
	// A voice note becomes text to read over; the audio is not kept. No workspace is
	// sent: an invited person may have none, and this purpose is never budget-checked.
	const voice = useVoiceTranscription({
		language: (language ?? i18n.locale)?.split("-")[0],
		onTranscript: (transcript) => {
			setProblemVoiceUsed(true);
			setProblem((current) =>
				mergeTranscriptIntoDraft(current, transcript).slice(
					0,
					MAX_PROBLEM_CHARS,
				),
			);
		},
		purpose: "onboarding",
	});
	const isVoiceActive = voice.status !== "idle";
	const [submittingAnswers, setSubmittingAnswers] = useState(false);
	// Skip the questions step if the user already answered (re-onboarding).
	const alreadyAnswered = Boolean(meV2?.onboarding_answer_json);

	// Visible progress for the flow. Invited users skip the invite step
	// (they're joining, not building a organisation), so their stepper is
	// shorter. The stepper is a progress indicator only, not clickable: the
	// org-creation mutation has side effects, so we don't let users jump back.
	const flowSteps = hasInvites
		? [t`Welcome`, t`About you`]
		: [t`Organisation`, t`Invite`, t`About you`];
	const activeStep = hasInvites
		? step === "questions"
			? 1
			: 0
		: step === "invite"
			? 1
			: step === "questions"
				? 2
				: 0;

	// The general home /o after onboarding (ISSUE-015 / Founder decision D3), except a new
	// self-serve host, who goes straight to the template picker (ECHO-1042, landing.ts).
	// workspaceId is only set when the organisation step ran in this visit, so a returning
	// host still lands on /o. useCallback keeps the effect dep stable.
	const goToHome = useCallback(() => {
		writeVisit(null);
		navigate(
			postOnboardingPath({
				createdWorkspaceId: workspaceId,
				hasLegacyProjects: meV2?.has_legacy_projects === true,
				isInvited: meV2?.is_invited === true,
				startedWithInvites: startedWithInvites === true,
			}),
		);
	}, [
		navigate,
		workspaceId,
		meV2?.has_legacy_projects,
		meV2?.is_invited,
		startedWithInvites,
	]);

	// Advance to the questionnaire, or skip straight to /o when the user has
	// already answered it.
	const goToQuestionsOrHome = useCallback(() => {
		if (alreadyAnswered) {
			goToHome();
			return;
		}
		if (workspaceId) writeVisit({ step: "questions", workspaceId });
		setReady(false);
		setTimeout(() => {
			setStep("questions");
			requestAnimationFrame(() => setReady(true));
		}, 150);
	}, [alreadyAnswered, goToHome, workspaceId]);

	useDocumentTitle(t`Set up your workspace | dembrane`);

	// One view per step shown; going back to a step counts it again.
	const lastViewedStep = useRef<string | null>(null);
	useEffect(() => {
		if (step === "loading" || lastViewedStep.current === step) return;
		lastViewedStep.current = step;
		track("onboarding_step_viewed", { step });
	}, [step]);

	useEffect(() => {
		// Only run the "already onboarded → bounce" check while the page
		// is still in the loading gate. Otherwise this effect re-fires
		// after submit (when we invalidate ["v2","me"] in onSuccess) and
		// the freshly-true onboarding_completed flag punts the user
		// straight to workspace home, silently skipping the invite step.
		if (step !== "loading") return;
		if (meLoading) return;

		setStartedWithInvites(meV2?.has_pending_invites === true);

		if (meV2?.onboarding_completed === true) {
			// Onboarded already. If they never answered the questionnaire
			// (ISSUE-012, required but non-blocking), nudge them through it;
			// otherwise straight to /o.
			if (meV2?.onboarding_answer_json) {
				goToHome();
			} else {
				const visit = readVisit();
				setStep(visit?.step === "invite" ? "invite" : "questions");
				requestAnimationFrame(() => setReady(true));
			}
			return;
		}

		const timer = setTimeout(() => {
			setStep("org");
			requestAnimationFrame(() => setReady(true));
		}, 1200);

		return () => clearTimeout(timer);
	}, [meV2, meLoading, step, goToHome]);

	const onboardingMutation = useMutation({
		mutationFn: () => completeOnboarding(orgName.trim() || defaultOrgName),
		onError: (error: Error) => {
			void notifyError(error);
		},
		onSuccess: (data) => {
			track("onboarding_step_completed", { step: "org" });
			// A new account starts with the current release as seen: What's new waits for the next one.
			const version = latestRelease()?.version;
			if (version && meV2?.directus_user_id) {
				rememberReleaseLocally(meV2.directus_user_id, version);
				saveSeenRelease(version).catch(() => {});
			}
			queryClient.invalidateQueries({ queryKey: ["v2", "me"] });
			queryClient.invalidateQueries({ queryKey: ["v2", "workspaces-context"] });
			// Onboarding's auto-accept loop can fire personal notifications
			// at the new user — INVITE_PENDING_AT_CAP when their invite was
			// blocked by a full workspace. Without this invalidation the
			// bell polls every 60s, so the row only appears after a refresh
			// or page nav. Invalidate both the list and the unread badge so
			// the icon goes red immediately when there's something to act on.
			queryClient.invalidateQueries({ queryKey: ["v2", "notifications"] });
			queryClient.invalidateQueries({
				queryKey: ["v2", "notifications", "unread-count"],
			});
			// Pending invites query too — the dropdown / inbox uses this.
			queryClient.invalidateQueries({ queryKey: ["v2", "me", "invites"] });
			// Org-only invitees return workspace_id=""; only set the active workspace when there's a real id.
			if (data.workspace_id) {
				setWorkspaceId(data.workspace_id);
				setWorkspace(data.workspace_id);
				if (!hasInvites)
					writeVisit({ step: "invite", workspaceId: data.workspace_id });
			}

			// Invited users skip the invite step — they don't have a organisation
			// to invite. They still see the questionnaire (unless answered).
			if (hasInvites) {
				goToQuestionsOrHome();
				return;
			}

			setReady(false);
			setTimeout(() => {
				setStep("invite");
				requestAnimationFrame(() => setReady(true));
			}, 150);
		},
	});

	const handleSendInvites = async () => {
		if (!workspaceId) return;

		const validEmails = inviteEmails.filter((e) => e.trim() && e.includes("@"));

		if (validEmails.length === 0) {
			track("onboarding_step_completed", { skipped: true, step: "invite" });
			goToQuestionsOrHome();
			return;
		}

		setSendingInvites(true);
		let sent = 0;
		for (const email of validEmails) {
			try {
				await sendInvite(workspaceId, email.trim());
				sent++;
			} catch (err) {
				toastForEmail(email, err, i18n);
			}
		}
		setSendingInvites(false);

		if (sent > 0) {
			toast.success(sent === 1 ? t`Invite sent` : t`${sent} invites sent`);
		}
		track("onboarding_step_completed", { skipped: sent === 0, step: "invite" });
		goToQuestionsOrHome();
	};

	// ISSUE-012: persist the questionnaire answers, then route to /o. Required
	// but non-blocking — a submit failure must not trap the user on this screen.
	// A skip persists too (skipped=true): the login gate re-nudges anyone with
	// no onboarding_answer_json, so a skip that wrote nothing looped every login.
	// "closed" is Skip on the open question: the earlier answers still count.
	const submitAnswers = async (send: "all" | "closed" | "skip") => {
		const skip = send === "skip";
		const answer = send === "all" ? problem.trim() : "";
		voice.cancel();
		track("onboarding_step_completed", {
			skipped: skip,
			step: "questions",
			// Whether, never what: the text stays out of analytics.
			...(skip
				? {}
				: {
						problem_answered: answer.length > 0,
						problem_voice_used: problemVoiceUsed,
					}),
		});
		const closed = [{ q1 }, { q2: q2 ?? "" }, { q3: q3 ?? "" }];
		setSubmittingAnswers(true);
		try {
			await fetch(`${API_BASE_URL}/v2/onboarding/answers`, {
				body: JSON.stringify({
					data: skip ? [] : answer ? [...closed, { q4: answer }] : closed,
					skipped: skip,
					version: ANSWERS_VERSION,
				}),
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				method: "POST",
			});
			queryClient.invalidateQueries({ queryKey: ["v2", "me"] });
		} catch {
			// Non-blocking: never trap the user. They reach /o regardless.
		} finally {
			setSubmittingAnswers(false);
		}
		goToHome();
	};

	// ── Loading ──
	if (step === "loading") {
		return (
			<div
				style={{
					alignItems: "center",
					background: "var(--app-background)",
					display: "flex",
					flexDirection: "column",
					gap: 16,
					justifyContent: "center",
					minHeight: "100dvh",
				}}
			>
				<Loader size="sm" color="gray" />
				<Text size="sm" c="dimmed">
					<Trans>Setting things up for you</Trans>
				</Text>
			</div>
		);
	}

	// ── Invite step ──
	if (step === "invite") {
		return (
			<div
				style={{
					alignItems: "center",
					background: "var(--app-background)",
					display: "flex",
					justifyContent: "center",
					minHeight: "100dvh",
					overflow: "hidden",
					padding: "40px 24px",
					position: "relative",
				}}
			>
				<div
					style={{
						opacity: ready ? 1 : 0,
						position: "relative",
						transform: ready ? "translateY(0)" : "translateY(12px)",
						transition: "opacity 0.5s ease, transform 0.5s ease",
						width: "min(400px, 100%)",
					}}
				>
					<Stack gap="lg">
						<FlowStepper steps={flowSteps} active={activeStep} />
						<Stack gap="xs">
							<Title order={2}>
								<Trans>Invite your team</Trans>
							</Title>
							<Text size="sm" c="dimmed" lh={1.6}>
								<Trans>
									Colleagues you invite can explore conversations, share
									insights, and build reports with you.
								</Trans>
							</Text>
						</Stack>

						<InviteEmailList
							emails={inviteEmails}
							onChange={setInviteEmails}
							autoFocusFirst
						/>

						{/* A row of steps: Skip on the left, the pill on the right (rules.css). */}
						<Group data-steps gap="sm">
							<Button
								data-testid="onboarding-skip-button"
								size="md"
								variant="subtle"
								color="gray"
								onClick={() => goToQuestionsOrHome()}
							>
								<Trans>Skip</Trans>
							</Button>
							<Button
								data-testid="onboarding-send-invites-button"
								variant="filled"
								flex={1}
								loading={sendingInvites}
								disabled={
									!inviteEmails.some((e) => e.trim() && e.includes("@"))
								}
								size="md"
								onClick={handleSendInvites}
							>
								<Trans>Send invites</Trans>
							</Button>
						</Group>
					</Stack>
				</div>
			</div>
		);
	}

	// ── Questions step (ISSUE-012) ──
	if (step === "questions") {
		const currentQ = questionFlow[Math.min(qSubStep, questionFlow.length - 1)];
		const isLastQ = qSubStep >= questionFlow.length - 1;
		const canContinue =
			currentQ === "risk"
				? q2 !== null
				: currentQ === "training"
					? q3 !== null
					: currentQ === "usage"
						? q1.length > 0
						: problem.trim().length > 0 && !isVoiceActive;

		const goNext = () => {
			if (isLastQ) {
				submitAnswers("all");
				return;
			}
			setQSubStep((i) => i + 1);
		};
		const goBack = () => {
			voice.cancel();
			if (qSubStep > 0) {
				setQSubStep((i) => i - 1);
				return;
			}
			// First question: step back to the previous onboarding screen
			// (invite for a new organisation, the welcome screen for invitees).
			setReady(false);
			setTimeout(() => {
				setStep(hasInvites ? "org" : "invite");
				requestAnimationFrame(() => setReady(true));
			}, 150);
		};

		return (
			<div
				style={{
					alignItems: "center",
					background: "var(--app-background)",
					display: "flex",
					justifyContent: "center",
					minHeight: "100dvh",
					overflow: "hidden",
					padding: "40px 24px",
					position: "relative",
				}}
			>
				<div
					style={{
						opacity: ready ? 1 : 0,
						position: "relative",
						transform: ready ? "translateY(0)" : "translateY(12px)",
						transition: "opacity 0.5s ease, transform 0.5s ease",
						width: "min(440px, 100%)",
					}}
				>
					<Stack gap="lg">
						<Button
							data-testid="onboarding-back-button"
							variant="subtle"
							color="gray"
							size="sm"
							leftSection={<ArrowLeftIcon size={20} />}
							onClick={goBack}
							px={4}
							style={{ alignSelf: "flex-start" }}
						>
							<Trans>Back</Trans>
						</Button>

						<FlowStepper steps={flowSteps} active={activeStep} />

						{/* A reassuring title so users who land here unexpectedly
						    (e.g. existing users nudged through the questionnaire)
						    aren't surprised. */}
						<Stack gap="xs">
							<Title order={2}>
								<Trans>Almost ready</Trans>
							</Title>
							<Text size="sm" lh={1.5}>
								<Trans>A couple of quick questions and you're in.</Trans>
							</Text>
						</Stack>

						{currentQ === "risk" && (
							<Stack key="risk" gap="sm">
								<Text size="md" lh={1.4}>
									{t`Do you plan to use dembrane in health, education, recruitment, critical infrastructure management, law enforcement or justice contexts?`}
								</Text>
								<Radio.Group
									value={q2}
									onChange={(v) => {
										setQ2(v);
										// Dropping out of high-risk hides the training question,
										// so clear any stale answer to it.
										if (v === "no") setQ3(null);
									}}
								>
									<Group gap="md">
										<Radio
											data-testid="onboarding-yes-radio"
											size="md"
											value="yes"
											label={t`Yes`}
										/>
										<Radio
											data-testid="onboarding-no-radio"
											size="md"
											value="no"
											label={t`No`}
										/>
									</Group>
								</Radio.Group>
							</Stack>
						)}

						{currentQ === "training" && (
							<Stack key="training" gap="sm">
								<Text size="md" lh={1.4}>
									{t`Have you completed a training?`}
								</Text>
								<Radio.Group value={q3} onChange={setQ3}>
									<Group gap="md">
										<Radio
											data-testid="onboarding-yes-radio-2"
											size="md"
											value="yes"
											label={t`Yes`}
										/>
										<Radio
											data-testid="onboarding-no-radio-2"
											size="md"
											value="no"
											label={t`No`}
										/>
									</Group>
								</Radio.Group>
							</Stack>
						)}

						{currentQ === "usage" && (
							<Stack key="usage" gap="sm">
								<Text size="md" lh={1.4}>
									{t`What do you plan to use dembrane for?`}
								</Text>
								<Checkbox.Group value={q1} onChange={setQ1}>
									<Stack gap="sm">
										<Checkbox
											data-testid="onboarding-within-my-organisation-checkbox"
											size="md"
											value="within my organisation"
											label={t`Within my organisation`}
										/>
										<Checkbox
											data-testid="onboarding-with-external-clients-checkbox"
											size="md"
											value="with external clients"
											label={t`With external clients`}
										/>
									</Stack>
								</Checkbox.Group>
							</Stack>
						)}

						{currentQ === "problem" && (
							<Stack key="problem" gap="sm">
								<Text size="md" lh={1.4}>
									{t`What problem are you trying to solve with dembrane?`}
								</Text>
								<VoiceTextField
									value={problem}
									onChange={setProblem}
									voice={voice}
									ariaLabel={t`Your answer`}
									placeholder={t`A sentence or two is plenty. Type it or record it.`}
									maxLength={MAX_PROBLEM_CHARS}
									minRows={4}
									maxRows={12}
									testIdPrefix="onboarding-problem"
								/>
								{/* Under the box, next to the Voice button it is about, so the
								    question stays attached to its box. */}
								{voice.errorKind && (
									<VoiceInputError
										kind={voice.errorKind}
										onDismiss={voice.dismissError}
									/>
								)}
							</Stack>
						)}

						{/* A row of steps: Skip on the left, the pill on the right (rules.css). */}
						<Group data-steps gap="sm">
							<Button
								data-testid="onboarding-skip-submit-answers-button"
								size="md"
								variant="subtle"
								color="gray"
								disabled={submittingAnswers}
								onClick={() =>
									submitAnswers(currentQ === "problem" ? "closed" : "skip")
								}
							>
								<Trans>Skip</Trans>
							</Button>
							<Button
								data-testid="onboarding-done-button"
								variant="filled"
								flex={1}
								size="md"
								loading={submittingAnswers}
								disabled={!canContinue}
								onClick={goNext}
							>
								{isLastQ ? <Trans>Done</Trans> : <Trans>Continue</Trans>}
							</Button>
						</Group>
					</Stack>
				</div>
			</div>
		);
	}

	// ── Org name step ──
	return (
		<div
			style={{
				background: "var(--app-background)",
				display: "flex",
				flexDirection: "column",
				minHeight: "100dvh",
				overflow: "hidden",
				position: "relative",
			}}
		>
			{/* Compact layout (2026-04-24): illustration removed, form
			    centered like /login. The previous full-bleed banner pushed
			    the form to the bottom of the viewport with a large dead
			    space between — users read it as "wait, is the form below
			    the fold?" */}
			<div
				style={{
					alignItems: "center",
					display: "flex",
					flex: "1 1 auto",
					justifyContent: "center",
					padding: "24px",
					position: "relative",
				}}
			>
				<div
					style={{
						maxWidth: 400,
						opacity: ready ? 1 : 0,
						transform: ready ? "translateY(0)" : "translateY(12px)",
						transition: "opacity 0.5s ease 0.3s, transform 0.5s ease 0.3s",
						width: "100%",
					}}
				>
					<Stack gap="lg">
						<FlowStepper steps={flowSteps} active={activeStep} />
						<Stack gap="xs">
							<Title order={2}>
								{hasInvites ? (
									displayName ? (
										<Trans>Welcome, {displayName}</Trans>
									) : (
										<Trans>Welcome to dembrane</Trans>
									)
								) : isLegacyUser && displayName ? (
									<Trans>Welcome back, {displayName}</Trans>
								) : displayName ? (
									<Trans>Welcome, {displayName}</Trans>
								) : (
									<Trans>Set up your organisation</Trans>
								)}
							</Title>
							<Text size="sm" lh={1.6}>
								{hasInvites ? (
									isOnlyOutsiderInvite ? (
										inviteOrganisations.length === 1 ? (
											<Trans>
												You've been invited to collaborate with{" "}
												<em>{inviteOrganisations[0]}</em>. We'll take you there
												in a moment.
											</Trans>
										) : inviteOrganisations.length > 1 ? (
											<Trans>
												You've been invited to collaborate with{" "}
												{inviteOrganisations.length} organisations. We'll take
												you in once you continue.
											</Trans>
										) : (
											<Trans>
												Your workspace is waiting for you. Click continue to
												collaborate.
											</Trans>
										)
									) : inviteOrganisations.length === 1 ? (
										<Trans>
											You've been invited to join{" "}
											<em>{inviteOrganisations[0]}</em>. We'll take you there in
											a moment.
										</Trans>
									) : inviteOrganisations.length > 1 ? (
										<Trans>
											You've been invited to join {inviteOrganisations.length}{" "}
											organisations. We'll take you in once you continue.
										</Trans>
									) : (
										<Trans>
											Your organisation is waiting for you. Click continue to
											join.
										</Trans>
									)
								) : isLegacyUser ? (
									<Trans>
										We've added organisations so you can organise projects and
										share them with colleagues. Everything you had before is
										still here. We just need a name for your organisation.
									</Trans>
								) : (
									<Trans>
										Name your organisation to get started. You can invite
										members right after, or join other organisations later from
										settings.
									</Trans>
								)}
							</Text>
						</Stack>

						{/* Invited users don't create a organisation — they're joining
						    existing ones. Swap the "Organisation name" form for a single
						    Continue button so the copy ("Your organisation is waiting")
						    matches the action. The backend /onboarding/complete
						    call still runs; it just skips the personal-org
						    branch when has_pending_invites is true. */}
						{hasInvites ? (
							<Stack gap="sm">
								<Button
									data-testid="onboarding-continue-button"
									variant="filled"
									fullWidth
									loading={onboardingMutation.isPending}
									size="md"
									onClick={() => onboardingMutation.mutate()}
								>
									<Trans>Continue</Trans>
								</Button>
							</Stack>
						) : (
							<form
								onSubmit={(e) => {
									e.preventDefault();
									onboardingMutation.mutate();
								}}
							>
								<Stack gap="md">
									<TextInput
										autoFocus
										description={t`You can change this anytime in settings.`}
										label={t`Organisation name`}
										placeholder={
											defaultOrgName || t`Your organisation or company`
										}
										size="md"
										value={orgName}
										onChange={(e) => setOrgName(e.currentTarget.value)}
									/>

									<Button
										data-testid="onboarding-get-started-button"
										variant="filled"
										fullWidth
										loading={onboardingMutation.isPending}
										size="md"
										type="submit"
									>
										<Trans>Get started</Trans>
									</Button>

									{isLegacyUser && (
										<Text size="xs" c="dimmed" mt="xs">
											<Trans>
												You'll find all your projects waiting for you.
											</Trans>
										</Text>
									)}
								</Stack>
							</form>
						)}
					</Stack>
				</div>
			</div>
		</div>
	);
};

function FlowStepper({ steps, active }: { steps: string[]; active: number }) {
	return (
		<Stepper active={active} size="sm" iconSize={28} mb="sm">
			{steps.map((label) => (
				<Stepper.Step key={label} label={label} />
			))}
		</Stepper>
	);
}
