import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Badge, Button, Text } from "@mantine/core";
import { I18nLink } from "@/components/common/i18nLink";
import { KeyValue } from "@/components/common/KeyValues";
import { securityPath } from "@/components/security/paths";
import { formatDay } from "@/lib/formatDate";
import { Intro } from "./Intro";
import { SecretAlert } from "./SecretAlert";
import { StatusBadge } from "./StatusBadge";
import type { SignInState } from "./useSignIn";

/** The one thing to do about Microsoft sign-in now, if there is one. */
export const MicrosoftNextStep = ({
	orgId,
	state,
}: {
	orgId: string;
	state: SignInState;
}) =>
	state.connection ? (
		<SecretAlert
			connection={state.connection}
			action={
				<Button
					component={I18nLink}
					to={`${securityPath(orgId, "sign-in")}?edit=connection`}
					variant="outline"
				>
					<Trans>Edit details</Trans>
				</Button>
			}
		/>
	) : (
		<Alert color="gray" data-testid="sso-not-set-up">
			<Intro />
		</Alert>
	);

/** Rows of the overview's list: what is set for Microsoft sign-in now. */
export const MicrosoftRows = ({
	state,
	twoStepRequired = false,
}: {
	state: SignInState;
	/** The two-step row then says how it is met, Microsoft only included. */
	twoStepRequired?: boolean;
}) => {
	const { connection, domains } = state;
	if (!connection) return null;
	const tester = connection.last_tested_by;
	const testedOn = connection.last_tested_at
		? formatDay(connection.last_tested_at)
		: null;
	return (
		<>
			<KeyValue label={t`Microsoft sign-in`}>
				<StatusBadge status={connection.status} />
				{tester && testedOn && (
					<Text size="xs" c="dimmed">
						<Trans>
							Tested by {tester} on {testedOn}
						</Trans>
					</Text>
				)}
			</KeyValue>
			{connection.enforced && !twoStepRequired && (
				<KeyValue label={t`Require Microsoft sign-in`}>{t`On`}</KeyValue>
			)}
			{domains.length > 0 && (
				<KeyValue label={t`Email domains`}>
					{domains.map((d) => (
						<span
							key={d.id}
							className="flex flex-wrap items-center gap-x-3 gap-y-1"
						>
							{d.domain}
							<Badge color="gray">
								{d.verified ? (
									<Trans>Verified</Trans>
								) : (
									<Trans>Waiting for DNS</Trans>
								)}
							</Badge>
						</span>
					))}
				</KeyValue>
			)}
		</>
	);
};
