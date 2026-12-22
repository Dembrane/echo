import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Checkbox,
	Group,
	Radio,
	Skeleton,
	Stack,
	Text,
} from "@mantine/core";
import { CheckIcon } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useSignInCatalog } from "@/components/organisation/microsoft/i18n";
import { words } from "@/components/organisation/microsoft/RemoveOrTurnOff";
import { ImpactDialog } from "@/components/organisation/microsoft/setup/ImpactDialog";
import {
	useImpact,
	useImpactNow,
	useSetEnforcement,
	useSignInQuery,
} from "@/components/organisation/microsoft/useSignIn";
import { RiskyDialog } from "@/components/risky/RiskyDialog";
import { useRisky } from "@/components/risky/useRisky";
import { signInSetupPath } from "@/components/security/paths";
import { testId } from "@/lib/testUtils";
import { type OrgTwoStep, orgTwoStepKey } from "./api";

/**
 * How members meet the requirement: an authenticator app or Microsoft, or Microsoft only.
 * "Microsoft only" is the organisation's sign-in requirement, set and lifted through the
 * same calls and guards. Without the two-step requirement this shows only what is there.
 */
export const HowMet = ({
	orgId,
	required,
	microsoft,
	confirmation,
}: {
	orgId: string;
	required: boolean;
	microsoft: OrgTwoStep["providers"][number] | undefined;
	/** The admin's word that their Microsoft asks for a second step. */
	confirmation: ReactNode;
}) => {
	const queryClient = useQueryClient();
	const signInWords = useSignInCatalog();
	const signIn = useSignInQuery(orgId);
	const set = useSetEnforcement(orgId);
	const impact = useImpact(orgId);
	const risky = useRisky(`two-step-way:${orgId}`);
	const stopping = risky.risk?.action === "stop-microsoft";
	const stopImpact = useImpactNow(orgId, stopping);
	const [asking, setAsking] = useState(false);

	if (signIn.isLoading) return <Skeleton height={60} />;
	if (signIn.error)
		return (
			<ErrorNotice error={signIn.error} onRetry={() => signIn.refetch()} />
		);
	const state = signIn.data;
	const connection = state?.connection ?? null;
	const only = connection?.enforced === true;

	if (!state || !connection) {
		if (!required) return null;
		return (
			<Stack gap="xs" align="flex-start">
				<Text size="sm" fw={500}>
					<Trans>How members meet it</Trans>
				</Text>
				<Text size="sm">
					<Trans>Authenticator app, with recovery codes.</Trans>
				</Text>
				<Anchor
					component={I18nLink}
					to={signInSetupPath(orgId)}
					size="sm"
					underline="always"
				>
					<Trans>Set up Microsoft sign-in to require it</Trans>
				</Anchor>
			</Stack>
		);
	}

	const confirmed = Boolean(microsoft?.confirmed);
	const grounds = confirmed || microsoft?.token_says === true;
	const needsDomain = state.enforce.needs_domain;
	const needsTest = state.enforce.needs_test;
	const blocked = !only && (needsDomain || needsTest || !grounds);
	const domains = state.domains
		.filter((d) => d.verified)
		.map((d) => d.domain)
		.join(", ");

	const settled = () =>
		queryClient.invalidateQueries({ queryKey: orgTwoStepKey(orgId) });
	const apply = (
		body: {
			enforced?: boolean;
			owners_keep_password?: boolean;
			confirm?: string;
		},
		done: () => void = () => {},
	) =>
		set.mutate(body, {
			onSettled: () => setAsking(false),
			onSuccess: () => {
				done();
				void settled();
			},
		});

	const choose = (way: string) => {
		set.reset();
		if (way === "only" && !only)
			impact.mutate(undefined, { onSuccess: () => setAsking(true) });
		if (way === "any" && only) risky.ask("stop-microsoft");
	};

	const said =
		stopping &&
		signInWords &&
		words("stop", "", false, stopImpact.data ?? undefined);

	return (
		<Stack gap="sm" align="flex-start" {...testId("two-step-how")}>
			{required ? (
				<Radio.Group
					label={t`How members meet it`}
					value={only ? "only" : "any"}
					onChange={choose}
				>
					<Stack gap="xs" mt="xs">
						<Radio
							value="any"
							label={t`Authenticator app or Microsoft`}
							description={
								confirmed
									? t`Every Microsoft login counts.`
									: t`A Microsoft login counts when it reports a second step.`
							}
							{...testId("two-step-way-any")}
						/>
						<Radio
							value="only"
							label={t`Microsoft only`}
							disabled={blocked || set.isPending || impact.isPending}
							{...testId("two-step-way-only")}
						/>
					</Stack>
				</Radio.Group>
			) : (
				only && (
					<Text size="sm" fw={500}>
						<Trans>Microsoft sign-in is required</Trans>
					</Text>
				)
			)}
			{required && blocked && (
				<Stack gap={4} {...testId("two-step-only-blocked")}>
					{needsDomain && (
						<Text size="sm" c="dimmed">
							<Trans>For Microsoft only, first verify a domain.</Trans>
						</Text>
					)}
					{needsTest && (
						<Text size="sm" c="dimmed">
							<Trans>
								For Microsoft only, first test the sign-in yourself.
							</Trans>
						</Text>
					)}
					{!grounds && (
						<Text size="sm" c="dimmed">
							<Trans>
								For Microsoft only, first confirm below that your Microsoft
								requires two-step sign-in.
							</Trans>
						</Text>
					)}
				</Stack>
			)}
			{only && (
				<Stack gap="xs" {...testId("two-step-only")}>
					<Text size="sm">
						<Trans>
							Required for {domains}. Passwords, emailed codes, sign-up and
							password reset are off for these addresses.
						</Trans>
					</Text>
					{required && (
						<Text size="sm">
							<Trans>
								Members with another email address use an authenticator app.
							</Trans>
						</Text>
					)}
					{required && !grounds && (
						<Text size="sm">
							<Trans>
								Members are asked for an authenticator code too, until you
								confirm below that your Microsoft requires two-step sign-in.
							</Trans>
						</Text>
					)}
					{connection.owners_keep_password ? (
						<Group gap="xs" wrap="nowrap" align="flex-start">
							<CheckIcon
								size={16}
								aria-hidden
								style={{ flex: "none", marginTop: 3 }}
							/>
							<Text size="sm">
								<Trans>
									Owners with two-step sign-in can still use their password
								</Trans>
							</Text>
						</Group>
					) : (
						// Turning the backup on protects the way back in: one step. Taking it
						// away is at the end of the page, guarded.
						<Checkbox
							label={t`Owners with two-step sign-in can still use their password`}
							checked={false}
							disabled={set.isPending}
							onChange={() => apply({ owners_keep_password: true })}
						/>
					)}
				</Stack>
			)}
			{confirmation}
			{impact.error && <ErrorNotice error={impact.error} />}
			{set.error && !asking && !stopping && <ErrorNotice error={set.error} />}

			{signInWords && (
				<ImpactDialog
					impact={impact.data}
					opened={asking}
					committing={set.isPending}
					onClose={() => setAsking(false)}
					onConfirm={() => apply({ enforced: true })}
				/>
			)}
			{said && (
				<RiskyDialog
					risky={risky}
					title={said.title}
					word={stopImpact.data ? state.confirm_word : null}
					domain={state.domains.filter((d) => d.verified).length === 1}
					confirmLabel={said.confirm}
					onConfirm={(confirm) =>
						apply({ confirm, enforced: false }, risky.close)
					}
					pending={set.isPending}
					error={stopImpact.error ?? set.error}
				>
					{stopImpact.data ? said.body : <Skeleton height={40} />}
				</RiskyDialog>
			)}
		</Stack>
	);
};
