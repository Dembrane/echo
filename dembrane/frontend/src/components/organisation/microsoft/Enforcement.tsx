import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Checkbox,
	Group,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { sectionClasses } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { type SignInState, useImpact, useSetEnforcement } from "./useSignIn";

/** The width the app lays out for a phone (rules.css). */
const PHONE = "(max-width: 639px)";

/** Whether the verified domains must use Microsoft, and the way back in if it breaks. */
export const Enforcement = ({
	orgId,
	state,
	reveal = false,
}: {
	orgId: string;
	state: SignInState;
	/** The page came back for this section, which a phone shows below the fold. */
	reveal?: boolean;
}) => {
	const section = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (reveal && window.matchMedia(PHONE).matches)
			section.current?.scrollIntoView({ block: "start" });
	}, [reveal]);
	const set = useSetEnforcement(orgId);
	const impact = useImpact(orgId);
	const [asking, setAsking] = useState<"require" | "stop" | "owners" | null>(
		null,
	);
	const connection = state.connection;
	if (!connection) return null;
	const domains = state.domains
		.filter((d) => d.verified)
		.map((d) => d.domain)
		.join(", ");
	const accounts = impact.data?.accounts ?? 0;
	const outside = impact.data?.outside_organisation ?? 0;
	const close = () => setAsking(null);
	const apply = (body: {
		enforced?: boolean;
		owners_keep_password?: boolean;
	}) => set.mutate(body, { onSettled: close });

	return (
		<div className={sectionClasses.part} ref={section}>
			<Title order={3} size="h5">
				<Trans>Require Microsoft sign-in</Trans>
			</Title>
			{connection.enforced ? (
				<Alert color="gray" data-testid="sso-enforced">
					<Trans>
						Required for {domains}. Passwords, emailed codes, sign-up and
						password reset are off for these addresses.
					</Trans>
				</Alert>
			) : (
				<Text size="sm">
					<Trans>
						People with an email address on your verified domains will only be
						able to log in with Microsoft.
					</Trans>
				</Text>
			)}
			<Checkbox
				label={t`Owners with two-step verification can still use their password`}
				checked={connection.owners_keep_password}
				disabled={set.isPending}
				onChange={(e) => {
					if (e.currentTarget.checked) apply({ owners_keep_password: true });
					else setAsking("owners");
				}}
			/>
			{!connection.enforced && !state.enforce.allowed && (
				<Stack gap={4} data-testid="sso-enforce-blocked">
					{state.enforce.needs_domain && (
						<Text size="sm">
							<Trans>First verify a domain.</Trans>
						</Text>
					)}
					{state.enforce.needs_test && (
						<Text size="sm">
							<Trans>First test the sign-in yourself.</Trans>
						</Text>
					)}
				</Stack>
			)}
			<Group gap="sm">
				{connection.enforced ? (
					<Button onClick={() => setAsking("stop")}>
						<Trans>Stop requiring Microsoft</Trans>
					</Button>
				) : (
					<Button
						// Blocked, it takes the box every other disabled button has.
						variant={state.enforce.allowed ? "filled" : "outline"}
						disabled={!state.enforce.allowed}
						loading={impact.isPending}
						onClick={() =>
							impact.mutate(undefined, {
								onSuccess: () => setAsking("require"),
							})
						}
						data-testid="sso-require"
						// The Dutch label is wider than the column on a phone.
						h="auto"
						mih="var(--button-height)"
						py={6}
						styles={{ label: { lineHeight: 1.35, whiteSpace: "normal" } }}
					>
						<Trans>Require Microsoft sign-in</Trans>
					</Button>
				)}
			</Group>
			{impact.error && <ErrorNotice error={impact.error} />}
			{set.error && <ErrorNotice error={set.error} />}

			<ConfirmModal
				opened={asking === "require" && impact.data !== undefined}
				onClose={close}
				title={t`Require Microsoft sign-in?`}
				data-testid="sso-impact"
				message={
					<Plural
						value={accounts}
						one="# account on your verified domains will have to log in with Microsoft."
						other="# accounts on your verified domains will have to log in with Microsoft."
					/>
				}
				detail={
					<Stack gap="xs">
						<Text size="sm">
							<Plural
								value={outside}
								one="# of them is not in this organisation."
								other="# of them are not in this organisation."
							/>
						</Text>
						<Text size="sm">
							<Trans>
								The dembrane mobile app logs in with a password, so these people
								cannot log in there.
							</Trans>
						</Text>
						<Text size="sm">
							{impact.data?.you_keep_password ? (
								<Trans>
									You keep your password and two-step verification code as a
									backup.
								</Trans>
							) : (
								<Trans>You will have to log in with Microsoft too.</Trans>
							)}
						</Text>
					</Stack>
				}
				confirmLabel={<Trans>Require Microsoft sign-in</Trans>}
				committing={set.isPending}
				onConfirm={() => apply({ enforced: true })}
			/>
			<ConfirmModal
				opened={asking === "stop"}
				onClose={close}
				title={t`Stop requiring Microsoft sign-in?`}
				message={
					<Trans>
						People on your domains can use their password or an emailed code
						again. Microsoft sign-in keeps working.
					</Trans>
				}
				confirmLabel={<Trans>Stop requiring Microsoft</Trans>}
				loading={set.isPending}
				onConfirm={() => apply({ enforced: false })}
			/>
			<ConfirmModal
				opened={asking === "owners"}
				onClose={close}
				title={t`Remove the owners' backup?`}
				message={
					<Trans>
						If the Microsoft setup stops working, nobody on your domains can log
						in until dembrane support turns the requirement off.
					</Trans>
				}
				confirmLabel={<Trans>Remove backup</Trans>}
				confirmColor="red"
				committing={set.isPending}
				onConfirm={() => apply({ owners_keep_password: false })}
			/>
		</div>
	);
};
