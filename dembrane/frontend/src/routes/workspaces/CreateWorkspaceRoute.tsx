import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Center,
	Container,
	Group,
	Loader,
	MultiSelect,
	Paper,
	Radio,
	Select,
	SimpleGrid,
	Stack,
	Stepper,
	Text,
	TextInput,
	Title,
	UnstyledButton,
} from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import { Buildings, Lock, UsersThree } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import posthog from "posthog-js";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { UpgradeModal } from "@/components/workspace/FeatureGate";
import { FeatureGatePopover } from "@/components/workspace/FeatureGatePopover";
import type { WallKey } from "@/components/workspace/gateWalls";
import { API_BASE_URL } from "@/config";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { useWorkspace } from "@/hooks/useWorkspace";
import { ApiRequestError } from "@/lib/errors/read";
import { isFreeTierLimitError } from "@/lib/freeTier";
import { openConfirm } from "@/lib/openConfirm";
import type { Tier } from "@/lib/tiers";

interface CreatedWorkspace {
	id: string;
	name: string;
}

async function createWorkspace(payload: {
	name: string;
	org_id: string;
	visibility: "open_to_organisation" | "invite_only" | "private";
	// No bill_separately flag: naming a data owner (org + rep email) is what
	// makes the workspace external / separately billed (the server derives it).
	data_owner_org_name?: string;
	data_owner_email?: string;
	partner_agreement_accepted?: boolean;
}): Promise<CreatedWorkspace> {
	const res = await fetch(`${API_BASE_URL}/v2/workspaces`, {
		body: JSON.stringify(payload),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "POST",
	});
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		// Keeps the whole body, so isFreeTierLimitError and the error presenter read it.
		throw new ApiRequestError(res.status, data);
	}
	return res.json();
}

// Add an existing org member to the freshly-created workspace. Reuses the
// workspace invite endpoint, which adds existing users as members directly.
async function addWorkspaceMember(workspaceId: string, email: string) {
	const res = await fetch(
		`${API_BASE_URL}/v2/workspaces/${workspaceId}/invite`,
		{
			body: JSON.stringify({ email, role: "member" }),
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			method: "POST",
		},
	);
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
	return res.json();
}

interface OrgMemberRow {
	app_user_id: string;
	email: string;
	display_name: string;
	role: string;
	is_external?: boolean;
}

// "everyone" = open_to_organisation; "invite" = invite_only + hand-pick members;
// "just_me" = private (no one else added). invite_only and private are gated at
// Innovator+ on the backend; a free org gets a 402 surfaced as an error toast.
type Access = "everyone" | "invite" | "just_me";
type BillFor = "internal" | "client";

/**
 * Self-serve workspace creation.
 *
 * Steps: Name → Ownership → Access → Review. Org admins/owners create directly
 * (no staff approval). By default the workspace joins the org's billing
 * account ("internal"). Partners (org.is_partner) get a second choice — "for
 * another client" — which bills the workspace on its own account, handoff-ready;
 * they finish by subscribing it on its billing tab.
 *
 * Entry: `/w/new?organisationId=<org>`. Without it, falls back to the caller's
 * primary admin organisation.
 */
export const CreateWorkspaceRoute = () => {
	const navigate = useI18nNavigate();
	const queryClient = useQueryClient();
	const { setWorkspace } = useWorkspace();
	const [searchParams] = useSearchParams();
	const organisationIdFromQuery = searchParams.get("organisationId") ?? null;
	const { data: meV2, isLoading: meLoading } = useV2Me();

	const [step, setStep] = useState(0);
	const [name, setName] = useState("");
	const [access, setAccess] = useState<Access>("everyone");
	const [memberEmails, setMemberEmails] = useState<string[]>([]);
	const [billFor, setBillFor] = useState<BillFor>("internal");
	// External-client (ISSUE-026): owning-org name + data owner rep.
	const [dataOwnerOrgName, setDataOwnerOrgName] = useState("");
	const [dataOwnerEmail, setDataOwnerEmail] = useState("");
	const [upgradeOpened, upgradeHandlers] = useDisclosure(false);
	// The access wall gets its own disclosure. The one above belongs to the
	// workspace cap and opens from a 402, so sharing it would report that wall
	// for every gate on the page and the funnel would count the wrong one.
	const [upgradeFeature, setUpgradeFeature] = useState<{
		requiredTier: Tier;
		wallKey: WallKey;
	} | null>(null);

	useDocumentTitle(t`Create workspace | dembrane`);

	// Funnel entry for the create-workspace wizard (pairs with workspace_created
	// and workspace_ownership_changed to show drop-off and internal/external
	// backtracking).
	// biome-ignore lint/correctness/useExhaustiveDependencies: fire once on open
	useEffect(() => {
		posthog.capture("workspace_create_started");
	}, []);

	const adminOrganisations = useMemo(
		() =>
			(meV2?.orgs ?? []).filter(
				(o) => o.role === "owner" || o.role === "admin",
			),
		[meV2],
	);

	useEffect(() => {
		if (meLoading) return;
		if (meV2 && meV2.onboarding_completed === false) {
			navigate("/onboarding");
		}
	}, [meLoading, meV2, navigate]);

	const targetOrganisationId =
		organisationIdFromQuery || adminOrganisations[0]?.id || null;
	const targetOrganisation =
		adminOrganisations.find((o) => o.id === targetOrganisationId) ?? null;

	// Existing org members the creator can hand-pick for an invite-only
	// workspace. The caller is an org admin/owner here, so emails are visible.
	const { data: orgMembers } = useQuery({
		enabled: Boolean(targetOrganisationId),
		queryFn: async (): Promise<OrgMemberRow[]> => {
			const res = await fetch(
				`${API_BASE_URL}/v2/orgs/${targetOrganisationId}/members`,
				{ credentials: "include" },
			);
			if (!res.ok) return [];
			const rows = await res.json();
			return Array.isArray(rows) ? rows : [];
		},
		queryKey: ["v2", "orgs", targetOrganisationId, "members"],
		staleTime: 60_000,
	});

	// Pooled org tier gates non-open visibility at create time, mirroring the
	// server gate in create_workspace. A new internal workspace inherits the
	// org's plan; a client workspace starts on its own free account, so non-open
	// is gated there regardless of the org's plan.
	const { data: orgBilling } = useQuery({
		enabled: Boolean(targetOrganisationId),
		queryFn: async (): Promise<{ tier?: string } | null> => {
			const res = await fetch(
				`${API_BASE_URL}/v2/orgs/${targetOrganisationId}/billing`,
				{ credentials: "include" },
			);
			if (!res.ok) return null;
			return res.json();
		},
		queryKey: ["v2", "orgs", targetOrganisationId, "billing"],
		staleTime: 60_000,
	});
	const orgTier = orgBilling?.tier ?? "free";
	const canGoPrivate =
		["innovator", "changemaker", "guardian"].includes(orgTier) &&
		billFor !== "client";
	// The tier the access wall measures, which is the tier of the account that
	// would pay for THIS workspace. A client workspace starts on its own free
	// account, so a paid organisation does not clear the wall on one, and the
	// gate must not read the organisation's plan and suppress itself.
	const accessGateTier: Tier =
		billFor === "client" ? "free" : (orgTier as Tier);

	// Never leave a gated visibility selected (e.g. after switching to a client
	// workspace) — it would 402 on submit.
	useEffect(() => {
		if (!canGoPrivate && access !== "everyone") setAccess("everyone");
	}, [canGoPrivate, access]);

	const memberOptions = useMemo(() => {
		const selfEmail = (meV2?.email ?? "").toLowerCase();
		return (orgMembers ?? [])
			.filter(
				(m) => !m.is_external && m.email && m.email.toLowerCase() !== selfEmail,
			)
			.map((m) => ({
				label: m.display_name ? `${m.display_name} (${m.email})` : m.email,
				value: m.email,
			}));
	}, [orgMembers, meV2]);

	const backDestination = targetOrganisationId
		? `/o/${targetOrganisationId}/overview`
		: "/o";

	// Single source for the three-state visibility the workspace is created with,
	// shared by the create payload and the analytics event.
	const visibilityForCreate:
		| "open_to_organisation"
		| "invite_only"
		| "private" =
		access === "everyone"
			? "open_to_organisation"
			: access === "invite"
				? "invite_only"
				: "private";

	const mutation = useMutation({
		mutationFn: async () => {
			if (!targetOrganisationId) {
				throw new Error(t`Choose an organisation first`);
			}
			const isClient = billFor === "client";
			const ws = await createWorkspace({
				name: name.trim(),
				org_id: targetOrganisationId,
				visibility: visibilityForCreate,
				// Sending a data owner is what makes the workspace external/separate.
				...(isClient
					? {
							data_owner_email: dataOwnerEmail.trim(),
							data_owner_org_name: dataOwnerOrgName.trim(),
							partner_agreement_accepted: true,
						}
					: {}),
			});
			// Invite-only: add the hand-picked members now. The workspace already
			// exists, so a per-member failure is surfaced but never unwinds it.
			if (access === "invite" && memberEmails.length > 0) {
				let failed = 0;
				for (const email of memberEmails) {
					try {
						await addWorkspaceMember(ws.id, email);
					} catch {
						failed++;
					}
				}
				if (failed > 0) {
					toast.error(
						failed === 1
							? t`Couldn't add 1 member. Add them from workspace settings.`
							: t`Couldn't add ${failed} members. Add them from workspace settings.`,
					);
				}
			}
			return ws;
		},
		onError: (error: Error) => {
			// Free tier: one workspace per org. Backend returns 402; route to upgrade.
			if (isFreeTierLimitError(error) === "workspaces") {
				upgradeHandlers.open();
				return;
			}
			void notifyError(error);
		},
		onSuccess: async (ws) => {
			posthog.capture("workspace_created", {
				bill_separately: billFor === "client",
				member_adds: access === "invite" ? memberEmails.length : 0,
				visibility: visibilityForCreate,
			});
			toast.success(t`Workspace created.`);
			// useWorkspace's context list is keyed ["v2","workspaces-context",...],
			// not ["v2","workspaces"]; refresh both and pre-select so /w/<id>/home
			// resolves the new workspace instead of falling back to the default.
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: ["v2", "workspaces"] }),
				queryClient.invalidateQueries({
					queryKey: ["v2", "workspaces-context"],
				}),
			]);
			setWorkspace(ws.id);
			// A separately-billed (client) workspace lands on its billing tab to
			// subscribe. An org-billed one has no projects yet, so it lands on Create
			// project: the first thing to do there (Jor, 27 Nov 2026). Cancel on that
			// page goes to the workspace's empty overview.
			if (billFor === "client") {
				navigate(`/w/${ws.id}/settings/billing`);
			} else {
				navigate(`/w/${ws.id}/projects/new`);
			}
		},
	});

	const handleCancel = () => {
		if (name.trim()) {
			openConfirm({
				children: (
					<Text size="sm">
						<Trans>Your draft won't be saved.</Trans>
					</Text>
				),
				danger: true,
				labels: { cancel: t`Keep editing`, confirm: t`Discard` },
				onConfirm: () => navigate(backDestination),
				title: t`Discard this workspace?`,
			});
		} else {
			navigate(backDestination);
		}
	};

	if (meLoading || meV2?.onboarding_completed === false) {
		return (
			<Center style={{ height: "60vh" }}>
				<Loader size="sm" color="gray" />
			</Center>
		);
	}

	if (adminOrganisations.length === 0) {
		return (
			<Container size="xs" py="xl" px="lg">
				<Stack gap="md">
					<Title order={2}>
						<Trans>You can't create a workspace yet</Trans>
					</Title>
					<Text size="sm" c="dimmed">
						<Trans>
							Only organisation admins and owners can create workspaces. Ask an
							admin on your organisation to create one, or to promote you first.
						</Trans>
					</Text>
					<Group>
						<Button
							data-testid="create-workspace-back-button"
							variant="subtle"
							color="gray"
							onClick={() => navigate(backDestination)}
						>
							<Trans>Back</Trans>
						</Button>
					</Group>
				</Stack>
			</Container>
		);
	}

	const accessOptions: {
		value: Access;
		title: string;
		description: string;
		icon: typeof Buildings;
	}[] = [
		{
			description: t`Everyone can find it. Admins join directly; members can ask.`,
			icon: Buildings,
			title: t`Everyone in your organisation`,
			value: "everyone",
		},
		{
			description: t`Only the people you add or invite can see it.`,
			icon: UsersThree,
			title: t`Invite only`,
			value: "invite",
		},
		{
			description: t`Only you can see this workspace.`,
			icon: Lock,
			title: t`Private`,
			value: "just_me",
		},
	];

	const accessLabel =
		accessOptions.find((o) => o.value === access)?.title ?? "";

	const canAdvanceFromName = name.trim().length > 0;
	// External-client billing step (ISSUE-026): require a data owner email
	// before leaving the Billing step / submitting.
	const isClientWorkspace = billFor === "client";
	const dataOwnerValid = /.+@.+\..+/.test(dataOwnerEmail.trim());
	const ownerOrgValid = dataOwnerOrgName.trim().length > 0;
	const canAdvanceFromBilling =
		!isClientWorkspace || (ownerOrgValid && dataOwnerValid);
	const canSubmit =
		canAdvanceFromName &&
		canAdvanceFromBilling &&
		Boolean(targetOrganisationId);

	return (
		<Container size="xl" py="xl" px="lg">
			<Stack gap="lg">
				<Stack gap="xs">
					<Title order={2}>
						<Trans>Create workspace</Trans>
					</Title>
					{targetOrganisation && (
						<Text size="sm" c="dimmed">
							<Trans>
								For <em>{targetOrganisation.name}</em>
							</Trans>
						</Text>
					)}
				</Stack>

				{organisationIdFromQuery && !targetOrganisation && (
					<Alert color="gray" variant="light">
						<Trans>
							You don't have permission to create workspaces in that
							organisation. Falling back to your primary organisation instead.
						</Trans>
					</Alert>
				)}

				<Stepper
					active={step}
					onStepClick={(i) => {
						if (i <= step) setStep(i);
					}}
					size="sm"
					iconSize={28}
				>
					<Stepper.Step label={t`Name`}>
						<Stack gap="md" mt="md">
							<Text size="sm" c="dimmed">
								<Trans>Name your workspace.</Trans>
							</Text>
							<TextInput
								autoFocus
								label={t`Workspace name`}
								description={t`Name it after the client, engagement, or purpose.`}
								placeholder={t`e.g. Client Alpha, Q1 Research`}
								value={name}
								onChange={(e) => setName(e.currentTarget.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && canAdvanceFromName) {
										e.preventDefault();
										setStep(1);
									}
								}}
							/>

							{!organisationIdFromQuery && adminOrganisations.length > 1 && (
								<Select
									label={t`Organisation`}
									description={t`Which organisation does this workspace belong to?`}
									data={adminOrganisations.map((o) => ({
										label: o.name,
										value: o.id,
									}))}
									value={targetOrganisationId}
									onChange={(v) => {
										if (v)
											navigate(`/w/new?organisationId=${v}`, { replace: true });
									}}
									size="sm"
								/>
							)}
						</Stack>
					</Stepper.Step>

					<Stepper.Step label={t`Ownership`}>
						<Stack gap="md" mt="md">
							{
								<>
									<Text size="sm" c="dimmed">
										<Trans>
											Is this for your organisation's internal use, or for an
											external organisation?
										</Trans>
									</Text>
									<Radio.Group
										value={billFor}
										onChange={(v) => {
											posthog.capture("workspace_ownership_changed", {
												from: billFor,
												to: v,
											});
											setBillFor(v as BillFor);
										}}
									>
										<Stack gap="sm" mt="sm">
											<Radio
												data-testid="create-workspace-for-internal-use-radio"
												value="internal"
												label={
													<Stack gap={2}>
														<Text size="sm">
															<Trans>For internal use</Trans>
														</Text>
														<Text size="xs" c="dimmed">
															<Trans>
																Billed under your organisation's plan, alongside
																your other workspaces.
															</Trans>
														</Text>
													</Stack>
												}
											/>
											<Radio
												data-testid="create-workspace-for-an-external-organisation-radio"
												value="client"
												label={
													<Stack gap={2}>
														<Text size="sm">
															<Trans>For an external organisation</Trans>
														</Text>
														<Text size="xs" c="dimmed">
															<Trans>
																A separate data-ownership and billing context.
																It can be handed off to that organisation later
																with no data movement.
															</Trans>
														</Text>
													</Stack>
												}
											/>
										</Stack>
									</Radio.Group>

									{billFor === "client" && (
										<Stack gap="sm" mt={4}>
											<TextInput
												required
												label={<Trans>Owning organisation</Trans>}
												description={
													<Trans>
														Which organisation owns this workspace's data? This
														sets the data and compliance context.
													</Trans>
												}
												placeholder="Acme Organisation"
												value={dataOwnerOrgName}
												onChange={(e) =>
													setDataOwnerOrgName(e.currentTarget.value)
												}
												data-testid="create-workspace-data-owner-org"
											/>
											<TextInput
												type="email"
												required
												label={<Trans>Data owner email</Trans>}
												description={
													<Trans>
														Their representative who owns this data. They are
														added as a free observer and emailed that they are
														the data owner, and become the handoff contact.
													</Trans>
												}
												placeholder="jane.doe@acme.org"
												value={dataOwnerEmail}
												onChange={(e) =>
													setDataOwnerEmail(e.currentTarget.value)
												}
												data-testid="create-workspace-data-owner"
											/>
										</Stack>
									)}
								</>
							}
						</Stack>
					</Stepper.Step>

					<Stepper.Step label={t`Access`}>
						<Stack gap="md" mt="md">
							<Text size="sm" c="dimmed">
								<Trans>Set who can see and join.</Trans>
							</Text>
							<SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
								{accessOptions.map((opt) => {
									const Icon = opt.icon;
									const selected = access === opt.value;
									// invite_only / private need Innovator+ (mirrors the
									// server gate). The blocked option is not disabled and
									// carries no standing line: it stays enabled looking, and
									// the click opens the popover that names the wall rather
									// than moving the selection.
									const gated = opt.value !== "everyone" && !canGoPrivate;
									// `key` only where the card is the array element itself.
									// The gated branch is keyed on the popover around it.
									const card = (onClick: () => void, key?: string) => (
										<UnstyledButton
											key={key}
											onClick={onClick}
											aria-pressed={selected}
											data-testid={`create-workspace-access-${opt.value}`}
											className="app-do"
											data-selected={selected || undefined}
											p="md"
											h="100%"
										>
											<Stack gap="xs">
												<Group gap="sm" wrap="nowrap">
													<Icon size={16} />
													<Text size="sm">{opt.title}</Text>
												</Group>
												<Text size="xs" c="dimmed">
													{opt.description}
												</Text>
											</Stack>
										</UnstyledButton>
									);
									if (!gated) {
										return card(() => setAccess(opt.value), opt.value);
									}
									return (
										<FeatureGatePopover
											key={opt.value}
											// Only organisation admins and owners reach this
											// route at all, so the person meeting the wall can
											// always ask for the upgrade themselves.
											canRequestUpgrade
											onStart={() =>
												setUpgradeFeature({
													requiredTier: "innovator",
													wallKey: "private_workspace",
												})
											}
											requiredTier="innovator"
											wallKey="private_workspace"
										>
											{({ onClick }) => card(onClick)}
										</FeatureGatePopover>
									);
								})}
							</SimpleGrid>

							{access === "invite" && (
								<MultiSelect
									label={t`Add people from your organisation`}
									description={t`They'll be added as members. You can add more later.`}
									placeholder={
										memberOptions.length > 0
											? t`Search people`
											: t`No one else in this organisation yet`
									}
									data={memberOptions}
									value={memberEmails}
									onChange={setMemberEmails}
									searchable
									clearable
									disabled={memberOptions.length === 0}
									nothingFoundMessage={t`No matches`}
								/>
							)}

							<Text size="xs" c="dimmed">
								{canGoPrivate ? (
									<Trans>
										You can change this later in workspace settings.
									</Trans>
								) : (
									<Trans>
										You can change this later in workspace settings after you
										add billing details.
									</Trans>
								)}
							</Text>
						</Stack>
					</Stepper.Step>

					<Stepper.Step label={t`Review`}>
						<Stack gap="md" mt="md">
							<Text size="sm" c="dimmed">
								<Trans>Review before creating.</Trans>
							</Text>
							<Paper withBorder p="md">
								<Stack gap="sm">
									<Group gap="sm" align="baseline">
										<Text size="xs" c="dimmed" w={90}>
											<Trans>Name</Trans>
										</Text>
										<Text size="sm">{name.trim() || t`(missing)`}</Text>
									</Group>
									<Group gap="sm" align="baseline">
										<Text size="xs" c="dimmed" w={90}>
											<Trans>Organisation</Trans>
										</Text>
										<Text size="sm">
											{targetOrganisation?.name || t`(unknown)`}
										</Text>
									</Group>
									<Group gap="sm" align="baseline">
										<Text size="xs" c="dimmed" w={90}>
											<Trans>Ownership</Trans>
										</Text>
										<Text size="sm">
											{billFor === "client" ? (
												<Trans>Separate (client)</Trans>
											) : (
												<Trans>Under your organisation</Trans>
											)}
										</Text>
									</Group>
									<Group gap="sm" align="baseline">
										<Text size="xs" c="dimmed" w={90}>
											<Trans>Access</Trans>
										</Text>
										<Text size="sm">{accessLabel}</Text>
									</Group>
									{access === "invite" && (
										<Group gap="sm" align="baseline">
											<Text size="xs" c="dimmed" w={90}>
												<Trans>People</Trans>
											</Text>
											<Text size="sm">
												{memberEmails.length > 0 ? (
													<Trans>
														{memberEmails.length} added from your organisation
													</Trans>
												) : (
													<Trans>No one added yet</Trans>
												)}
											</Text>
										</Group>
									)}
								</Stack>
							</Paper>
						</Stack>
					</Stepper.Step>
				</Stepper>

				{/* A row of steps: Cancel or Back on the left, the pill on the right
				    (rules.css). */}
				<Group data-steps justify="space-between" mt="sm">
					<Button
						data-testid="create-workspace-cancel-button"
						variant="subtle"
						color="gray"
						size="md"
						onClick={step === 0 ? handleCancel : () => setStep(step - 1)}
					>
						{step === 0 ? <Trans>Cancel</Trans> : <Trans>Back</Trans>}
					</Button>
					{step < 3 ? (
						<Button
							data-testid="create-workspace-continue-button"
							variant="filled"
							size="md"
							px="xl"
							disabled={
								(step === 0 && !canAdvanceFromName) ||
								(step === 1 && !canAdvanceFromBilling)
							}
							onClick={() => setStep(step + 1)}
						>
							<Trans>Continue</Trans>
						</Button>
					) : (
						<Button
							data-testid="create-workspace-create-workspace-button"
							variant="filled"
							size="md"
							px="xl"
							// isSuccess keeps the button locked through the async onSuccess
							// window (refetch + navigate) so it can't double-submit.
							loading={mutation.isPending || mutation.isSuccess}
							disabled={!canSubmit || mutation.isSuccess}
							onClick={() => mutation.mutate()}
						>
							<Trans>Create workspace</Trans>
						</Button>
					)}
				</Group>
			</Stack>
			<UpgradeModal
				opened={upgradeOpened}
				onClose={upgradeHandlers.close}
				currentTier={orgTier as Tier}
				requiredTier="changemaker"
				canRequestUpgrade
				workspaceId=""
				wallKey="workspace_cap"
			/>
			<UpgradeModal
				opened={upgradeFeature !== null}
				onClose={() => setUpgradeFeature(null)}
				currentTier={accessGateTier}
				requiredTier={upgradeFeature?.requiredTier ?? "innovator"}
				canRequestUpgrade
				workspaceId=""
				wallKey={upgradeFeature?.wallKey ?? "private_workspace"}
				// The popover named the feature one click earlier and fired
				// gate_viewed there, so this must not fire it a second time.
				entry="popover_link"
			/>
		</Container>
	);
};
