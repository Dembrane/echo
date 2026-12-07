import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Badge, Button, Group, Text } from "@mantine/core";
import { CheckCircleIcon } from "@phosphor-icons/react";
import { I18nLink } from "@/components/common/i18nLink";
import { KeyValue, KeyValues } from "@/components/common/KeyValues";
import { signInSetupPath } from "@/components/security/paths";
import { formatDay } from "@/lib/formatDate";
import type { SignInState } from "./useSignIn";

const Tag = ({ children, red }: { children: string; red?: boolean }) => (
	<Badge color={red ? "red" : "gray"}>{children}</Badge>
);

/** The Sign-in page before Microsoft is set up, and while it is being set up. */
export const SetupEntry = ({
	orgId,
	state,
}: {
	orgId: string;
	state: SignInState;
}) => {
	const { connection, setup } = state;
	const go = (label: string) => (
		<Group gap="sm">
			<Button component={I18nLink} to={signInSetupPath(orgId)} variant="filled">
				{label}
			</Button>
		</Group>
	);

	if (!setup)
		return (
			<div className="flex flex-col gap-6" data-testid="sso-setup-start">
				<Text size="sm" maw={520}>
					<Trans>
						You need someone who can register an app in Microsoft Entra, and
						someone who can add a DNS record for your email domain.
					</Trans>
				</Text>
				{go(t`Set up Microsoft sign-in`)}
			</div>
		);

	const name = setup.started_by ?? "";
	const date = formatDay(setup.started_at);
	const domain = state.domains[0];
	return (
		<div className="flex flex-col gap-6" data-testid="sso-setup-progress">
			<Text size="sm" c="dimmed">
				<Trans>
					Started by {name} on {date}
				</Trans>
			</Text>
			<KeyValues>
				<KeyValue label={t`Email domain`}>
					{domain ? (
						<>
							{domain.domain}
							<Tag>
								{domain.verified
									? t`Verified`
									: domain.check_stopped
										? t`Record not found`
										: t`Waiting for DNS`}
							</Tag>
						</>
					) : (
						<Tag>{t`Not added yet`}</Tag>
					)}
				</KeyValue>
				<KeyValue label={t`App in Microsoft Entra`}>
					<Tag>
						{setup.link?.state === "open"
							? t`Waiting for Entra admin`
							: connection
								? t`Saved`
								: t`Not added yet`}
					</Tag>
				</KeyValue>
				<KeyValue label={t`Test`}>
					<Tag
						red={
							connection?.status === "failed" ||
							connection?.status === "secret_expired"
						}
					>
						{connection?.status === "ok"
							? t`Test passed`
							: connection?.status === "failed" ||
									connection?.status === "secret_expired"
								? t`Test failed`
								: t`Not tested`}
					</Tag>
				</KeyValue>
			</KeyValues>
			{go(t`Continue setup`)}
		</div>
	);
};

/** Said where the admin lands when set-up is finished. */
export const SetUpNotice = ({ state }: { state: SignInState }) => {
	const domains = state.domains
		.filter((d) => d.verified)
		.map((d) => d.domain)
		.join(", ");
	return (
		<Alert
			color="gray"
			icon={<CheckCircleIcon size={20} />}
			data-testid="sso-set-up"
		>
			{state.connection?.enforced ? (
				<Trans>Microsoft sign-in is set up and required.</Trans>
			) : (
				<Trans>
					Microsoft sign-in is set up. People on {domains} can use it.
				</Trans>
			)}
		</Alert>
	);
};
