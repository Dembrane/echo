import { Trans } from "@lingui/react/macro";
import { Alert, Badge, Button, Group, Text } from "@mantine/core";
import { WarningIcon } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import {
	asSsoError,
	type SsoError,
} from "@/components/auth/microsoft/ssoErrors";
import { notifyError } from "@/components/error/notifyError";
import { startOrgSignIn } from "@/lib/auth";
import { formatDay } from "@/lib/formatDate";
import { testErrorText } from "../testErrors";
import type { SignInState } from "../useSignIn";
import classes from "./Setup.module.css";
import { Step } from "./Step";

/** Step 3: the admin signs in at Microsoft once. Nothing changes for anyone yet. */
export const TestStep = ({
	orgId,
	state,
	testError,
	onEditApp,
}: {
	orgId: string;
	state: SignInState;
	/** What the test this page just came back from failed on. */
	testError: SsoError | null;
	onEditApp: () => void;
}) => {
	const { connection } = state;
	const domain = state.domains.find((d) => d.verified)?.domain;
	// Leaves for Microsoft and comes back to this page with the result in the address.
	const test = useMutation({
		meta: { errorToast: false },
		mutationFn: async () => {
			const here = `${window.location.origin}${window.location.pathname}`;
			window.location.assign(
				await startOrgSignIn({
					callbackURL: here,
					errorCallbackURL: here,
					orgId,
					test: true,
				}),
			);
		},
		onError: (e) => void notifyError(e),
	});
	const props = {
		number: 3,
		title: <Trans>Test it yourself</Trans>,
		who: <Trans>You</Trans>,
	};

	if (!connection || !domain)
		return (
			<Step {...props} state="todo" collapsed>
				<Text size="sm" c="dimmed">
					{!connection && !domain ? (
						<Trans>First verify a domain and save the app details.</Trans>
					) : !connection ? (
						<Trans>First save the app details.</Trans>
					) : (
						<Trans>First verify a domain.</Trans>
					)}
				</Text>
			</Step>
		);

	const failure =
		testError ??
		(connection.status === "failed" || connection.status === "secret_expired"
			? asSsoError(connection.last_error)
			: null);
	const tester = connection.last_tested_by;
	const date = connection.last_tested_at
		? formatDay(connection.last_tested_at)
		: null;
	const tested =
		tester && date ? (
			<Text size="sm" c="dimmed">
				<Trans>
					Tested by {tester} on {date}
				</Trans>
			</Text>
		) : null;
	const passed = connection.status === "ok" && !failure;
	const passedTag = (
		<Badge color="gray">
			<Trans>Test passed</Trans>
		</Badge>
	);

	if (passed && !state.enforce.needs_test)
		return (
			<Step {...props} state="done" collapsed tag={passedTag}>
				{tested}
			</Step>
		);

	const button = (
		<Button
			variant="filled"
			loading={test.isPending}
			onClick={() => test.mutate()}
			data-testid="sso-test"
		>
			<Trans>Test sign-in</Trans>
		</Button>
	);
	const lead = (
		<Text size="sm">
			<Trans>
				Log in at Microsoft with your account on {domain}. Nothing changes for
				anyone yet.
			</Trans>
		</Text>
	);

	if (passed)
		return (
			<Step {...props} state="current" tag={passedTag}>
				<div className={classes.stack}>
					{tested}
					<Text size="sm">
						<Trans>To make it required, test it yourself too.</Trans>
					</Text>
					<Group gap="sm">{button}</Group>
				</div>
			</Step>
		);

	return (
		<Step
			{...props}
			state="current"
			tag={
				failure ? (
					<Badge color="red">
						<Trans>Test failed</Trans>
					</Badge>
				) : (
					<Badge color="gray">
						<Trans>Not tested</Trans>
					</Badge>
				)
			}
		>
			<div className={classes.stack}>
				{failure && (
					<Alert
						color="red"
						icon={<WarningIcon size={20} />}
						data-testid="sso-test-error"
					>
						{testErrorText(failure)}
					</Alert>
				)}
				{lead}
				<Group gap="sm">
					{button}
					{failure && (
						<Button variant="subtle" onClick={onEditApp}>
							<Trans>Edit app details</Trans>
						</Button>
					)}
				</Group>
			</div>
		</Step>
	);
};
