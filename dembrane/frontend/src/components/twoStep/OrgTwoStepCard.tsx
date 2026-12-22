import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Button,
	Checkbox,
	Group,
	Modal,
	Select,
	Skeleton,
	Stack,
	Switch,
	Text,
} from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { Section } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useSignInQuery } from "@/components/organisation/microsoft/useSignIn";
import { RiskyDialog } from "@/components/risky/RiskyDialog";
import { useRisky } from "@/components/risky/useRisky";
import { useV2Me } from "@/hooks/useV2Me";
import { formatDay } from "@/lib/formatDate";
import { testId } from "@/lib/testUtils";
import {
	type OrgTwoStep,
	orgTwoStepKey,
	resetMemberTwoStep,
	saveOrgTwoStep,
	saveProviderConfirmation,
	type TwoStepMember,
	useOrgTwoStep,
	useTwoStepStatus,
} from "./api";
import { CodeStep } from "./CodeStep";
import { HowMet } from "./HowMet";
import { useTwoStepCatalog } from "./i18n";
import { SetupStep } from "./SetupStep";

const SKIP_CHOICES = [0, 1, 2, 3, 4, 5];
/** A list longer than this starts with the people who still need something. */
const SHOWN = 8;

const setUp = (m: TwoStepMember) =>
	m.status === "app" || m.status === "provider";

const MemberStatus = ({ member }: { member: TwoStepMember }) => {
	if (member.status === "app")
		return <Trans context="two-step status">On</Trans>;
	if (member.status === "provider") return <Trans>Set up with Microsoft</Trans>;
	if (member.status === "skipping")
		return (
			<Plural
				value={member.skips_left ?? 0}
				one="# skip left"
				other="# skips left"
			/>
		);
	return <Trans>Not set up</Trans>;
};

/** What is being asked in a plain confirmation: nothing here lowers anyone's security much. */
type Weighty =
	| { kind: "require" }
	| { kind: "fewer"; skips: number }
	| { kind: "unconfirm" };

const Card = ({ orgId, data }: { orgId: string; data: OrgTwoStep }) => {
	const queryClient = useQueryClient();
	const risky = useRisky(`two-step:${orgId}`);
	const { data: me } = useV2Me();
	const status = useTwoStepStatus();
	const [weighty, setWeighty] = useState<Weighty | null>(null);
	// The admin's own two-step comes first; this is that step.
	const [ownFirst, setOwnFirst] = useState(false);
	const [all, setAll] = useState(false);

	const isOwner = me?.orgs.find((o) => o.id === orgId)?.role === "owner";
	const microsoft = data.providers.find((p) => p.provider === "microsoft");
	const total = data.members.length;
	const done = total - data.lacking;
	const needy = data.members.filter((m) => !setUp(m));
	const sorted = [...needy, ...data.members.filter(setUp)];
	const members = all ? sorted : sorted.slice(0, SHOWN);
	const asked = risky.risk;
	// An owner resets others who use an app, where no other organisation is concerned.
	const canReset = (m: TwoStepMember) =>
		isOwner && m.status === "app" && m.email !== me?.email;
	const resetBySupport = (m: TwoStepMember) => canReset(m) && !m.resettable;
	const signIn = useSignInQuery(orgId).data;
	const onlyDomains = signIn?.connection?.enforced
		? signIn.domains
				.filter((d) => d.verified)
				.map((d) => d.domain)
				.join(", ")
		: "";
	const target = data.members.find((m) => m.user_id === asked?.id);

	const saved = (next: OrgTwoStep) => {
		queryClient.setQueryData(orgTwoStepKey(orgId), next);
		setWeighty(null);
		risky.close();
	};
	const policy = useMutation({
		meta: { errorToast: false },
		mutationFn: (v: { required: boolean; skips: number; confirm?: string }) =>
			saveOrgTwoStep(
				orgId,
				{ required: v.required, skips_allowed: v.skips },
				v.confirm,
			),
		onSuccess: saved,
	});
	const provider = useMutation({
		meta: { errorToast: false },
		mutationFn: (v: { confirmed: boolean; confirm?: string }) =>
			saveProviderConfirmation(orgId, v.confirmed, v.confirm),
		onSuccess: saved,
	});
	const reset = useMutation({
		meta: { errorToast: false },
		mutationFn: (v: { userId: string; confirm: string }) =>
			resetMemberTwoStep(orgId, v.userId, v.confirm),
		onSuccess: () => {
			risky.close();
			void queryClient.invalidateQueries({ queryKey: orgTwoStepKey(orgId) });
		},
	});
	const clear = () => {
		policy.reset();
		provider.reset();
		reset.reset();
	};

	const toggle = (required: boolean) => {
		clear();
		if (!required) return risky.ask("stop");
		if (!data.me.meets) return setOwnFirst(true);
		setWeighty({ kind: "require" });
	};

	const chooseSkips = (value: string | null) => {
		if (value === null) return;
		const skips = Number(value);
		clear();
		if (!data.required || skips === data.skips_allowed)
			return policy.mutate({ required: data.required, skips });
		if (skips > data.skips_allowed)
			return risky.ask("more-skips", null, 1, { skips: value });
		setWeighty({ kind: "fewer", skips });
	};

	const ownDone = async () => {
		setOwnFirst(false);
		await queryClient.invalidateQueries({ queryKey: orgTwoStepKey(orgId) });
		void status.refetch();
		setWeighty({ kind: "require" });
	};

	const confirmedOn = microsoft?.confirmed
		? formatDay(microsoft.confirmed.at)
		: "";
	const confirmedBy = microsoft?.confirmed?.by_name ?? "";
	const askedSkips = Number(asked?.draft?.skips ?? data.skips_allowed);
	const targetName = target?.name ?? "";
	const error = policy.error ?? provider.error;

	return (
		<Stack gap="lg" align="flex-start">
			<Switch
				label={t`Two-step sign-in is required`}
				checked={data.required}
				onChange={(e) => toggle(e.currentTarget.checked)}
				{...testId("two-step-required")}
			/>
			<Select
				label={t`Times a member can skip setup`}
				description={t`Each skip lasts for the rest of that day.`}
				allowDeselect={false}
				value={String(data.skips_allowed)}
				data={SKIP_CHOICES.map((n) => ({
					label: n === 0 ? t`None` : String(n),
					value: String(n),
				}))}
				onChange={chooseSkips}
				w={{ base: "100%", sm: 280 }}
				{...testId("two-step-skips")}
			/>

			<HowMet
				orgId={orgId}
				required={data.required}
				microsoft={microsoft}
				confirmation={
					<Stack gap={4}>
						<Checkbox
							label={t`Our Microsoft requires two-step sign-in, so every Microsoft login counts`}
							checked={Boolean(microsoft?.confirmed)}
							onChange={(e) => {
								clear();
								if (e.currentTarget.checked) risky.ask("confirm-provider");
								else setWeighty({ kind: "unconfirm" });
							}}
							{...testId("two-step-confirm-microsoft")}
						/>
						{microsoft?.confirmed && (
							<Text size="sm" c="dimmed">
								<Trans>
									Confirmed by {confirmedBy} on {confirmedOn}.
								</Trans>
							</Text>
						)}
					</Stack>
				}
			/>

			{error && !weighty && !asked && <ErrorNotice error={error} />}

			<Stack gap="xs" w="100%">
				<Text size="sm" fw={500} {...testId("two-step-count")}>
					<Trans>
						{done} of {total} members have two-step sign-in
					</Trans>
				</Text>
				{members.map((m) => (
					<Group
						key={m.user_id}
						justify="space-between"
						wrap="nowrap"
						gap="sm"
						{...testId("two-step-member")}
					>
						<div style={{ minWidth: 0 }}>
							<Text size="sm" truncate>
								{m.name}
							</Text>
							{m.name !== m.email && (
								<Text size="xs" c="dimmed" truncate>
									{m.email}
								</Text>
							)}
							{resetBySupport(m) && (
								<Text
									size="xs"
									c="dimmed"
									{...testId("two-step-reset-support")}
								>
									<Trans>Only dembrane support can reset this</Trans>
								</Text>
							)}
						</div>
						<Group gap="sm" wrap="nowrap">
							<Text size="sm" c={setUp(m) ? undefined : "dimmed"}>
								<MemberStatus member={m} />
							</Text>
							{canReset(m) && m.resettable && (
								<Button
									variant="subtle"
									size="compact-sm"
									onClick={() => {
										clear();
										risky.ask("reset", m.user_id);
									}}
									{...testId("two-step-reset")}
								>
									<Trans>Reset</Trans>
								</Button>
							)}
						</Group>
					</Group>
				))}
				{sorted.length > SHOWN && !all && (
					<Button
						variant="subtle"
						size="compact-sm"
						w="fit-content"
						onClick={() => setAll(true)}
						{...testId("two-step-show-all")}
					>
						<Trans>Show all members</Trans>
					</Button>
				)}
			</Stack>

			<Modal
				opened={ownFirst}
				onClose={() => setOwnFirst(false)}
				title={t`Turn on two-step sign-in for yourself first`}
				centered
				{...testId("two-step-own-first")}
			>
				{ownFirst &&
					(data.me.set_up ? (
						<CodeStep onDone={ownDone} />
					) : status.data ? (
						<SetupStep
							hasPassword={status.data.has_password}
							onDone={ownDone}
						/>
					) : (
						<Skeleton height={80} />
					))}
			</Modal>

			<ConfirmModal
				opened={weighty !== null}
				onClose={() => setWeighty(null)}
				title={
					weighty?.kind === "require"
						? t`Require two-step sign-in?`
						: weighty?.kind === "fewer"
							? t`Allow fewer skips?`
							: t`Stop counting every Microsoft login?`
				}
				message={
					<Stack gap="sm">
						{weighty?.kind === "require" && (
							<>
								<Text size="sm">
									<Plural
										value={data.lacking}
										_0="Everyone already has two-step sign-in."
										one="# member doesn't have it yet."
										other="# members don't have it yet."
									/>
								</Text>
								{data.lacking > 0 && (
									<Text size="sm">
										{data.skips_allowed === 0 ? (
											<Trans>
												They set it up before they can open this organisation
												again.
											</Trans>
										) : (
											<Plural
												value={data.skips_allowed}
												one="They're asked to set it up and can skip # time."
												other="They're asked to set it up and can skip # times."
											/>
										)}
									</Text>
								)}
							</>
						)}
						{weighty?.kind === "fewer" && (
							<Text size="sm">
								<Trans>
									Members who have used up their skips set it up before they can
									open this organisation.
								</Trans>
							</Text>
						)}
						{weighty?.kind === "unconfirm" && (
							<Text size="sm">
								<Trans>
									Members whose Microsoft login reports no second step set up
									two-step sign-in in dembrane.
								</Trans>
							</Text>
						)}
						{error && <ErrorNotice error={error} />}
					</Stack>
				}
				confirmLabel={
					weighty?.kind === "require" ? (
						<Trans>Require two-step sign-in</Trans>
					) : weighty?.kind === "fewer" ? (
						<Trans>Allow fewer skips</Trans>
					) : (
						<Trans>Stop counting it</Trans>
					)
				}
				loading={policy.isPending || provider.isPending}
				onConfirm={() => {
					if (weighty?.kind === "require")
						policy.mutate({ required: true, skips: data.skips_allowed });
					else if (weighty?.kind === "fewer")
						policy.mutate({ required: true, skips: weighty.skips });
					else provider.mutate({ confirmed: false });
				}}
				data-testid="two-step-confirm"
			/>

			{asked?.action === "stop" && (
				<RiskyDialog
					risky={risky}
					title={t`Stop requiring two-step sign-in?`}
					word={data.confirm_word}
					confirmLabel={<Trans>Stop requiring it</Trans>}
					onConfirm={(confirm) =>
						policy.mutate({
							confirm,
							required: false,
							skips: data.skips_allowed,
						})
					}
					pending={policy.isPending}
					error={policy.error}
				>
					<Text size="sm">
						<Plural
							value={total}
							one="# member can open this organisation without it."
							other="# members can open this organisation without it."
						/>
					</Text>
					{onlyDomains && (
						<Text size="sm">
							<Trans>
								Members on {onlyDomains} still sign in with Microsoft.
							</Trans>
						</Text>
					)}
				</RiskyDialog>
			)}
			{asked?.action === "more-skips" && (
				<RiskyDialog
					risky={risky}
					title={t`Allow more skips?`}
					word={data.confirm_word}
					confirmLabel={<Trans>Allow more skips</Trans>}
					onConfirm={(confirm) =>
						policy.mutate({ confirm, required: true, skips: askedSkips })
					}
					pending={policy.isPending}
					error={policy.error}
				>
					<Text size="sm">
						<Plural
							value={data.lacking}
							one="# member can put setup off for longer."
							other="# members can put setup off for longer."
						/>
					</Text>
				</RiskyDialog>
			)}
			{asked?.action === "confirm-provider" && (
				<RiskyDialog
					risky={risky}
					title={t`Count every Microsoft login?`}
					word={data.confirm_word}
					confirmLabel={<Trans>Count every Microsoft login</Trans>}
					onConfirm={(confirm) => provider.mutate({ confirm, confirmed: true })}
					pending={provider.isPending}
					error={provider.error}
				>
					<Text size="sm">
						<Trans>
							Members who log in with Microsoft aren't asked for a second step
							by dembrane. Confirm only if your Microsoft asks every one of
							them.
						</Trans>
					</Text>
				</RiskyDialog>
			)}
			{asked?.action === "reset" && (
				<RiskyDialog
					risky={risky}
					title={t`Reset two-step sign-in?`}
					word={target?.name ?? null}
					confirmLabel={<Trans>Reset two-step sign-in</Trans>}
					onConfirm={(confirm) =>
						asked.id && reset.mutate({ confirm, userId: asked.id })
					}
					pending={reset.isPending}
					error={reset.error}
				>
					<Text size="sm">
						<Trans>
							{targetName} is logged out everywhere and sets it up again at
							their next login.
						</Trans>
					</Text>
				</RiskyDialog>
			)}
		</Stack>
	);
};

const Loaded = ({ orgId }: { orgId: string }) => {
	const { data, error, isLoading } = useOrgTwoStep(orgId);
	return (
		<Section
			title={<Trans>Two-step sign-in</Trans>}
			description={
				<Trans>For everyone in this organisation and its workspaces.</Trans>
			}
			data-testid="two-step-card"
		>
			{isLoading && <Skeleton height={160} />}
			{error && <ErrorNotice error={error} />}
			{data && <Card key={orgId} orgId={orgId} data={data} />}
		</Section>
	);
};

/** Security and privacy > Sign-in: whether two-step is required, and who has it. */
export const OrgTwoStepCard = ({ orgId }: { orgId: string }) =>
	useTwoStepCatalog() ? <Loaded orgId={orgId} /> : null;
