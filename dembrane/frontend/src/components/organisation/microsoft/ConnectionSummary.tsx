import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text } from "@mantine/core";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import {
	asSsoError,
	type SsoError,
} from "@/components/auth/microsoft/ssoErrors";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { KeyValue, KeyValues } from "@/components/common/KeyValues";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { startOrgSignIn } from "@/lib/auth";
import { formatDay } from "@/lib/formatDate";
import { StatusBadge } from "./StatusBadge";
import { testErrorText } from "./testErrors";
import { type SignInConnection, useRemoveConnection } from "./useSignIn";

/** The saved connection, whether it works, and what can be done with it. */
export const ConnectionSummary = ({
	orgId,
	connection,
	setUp,
	testError,
	onEdit,
	onRemoved,
}: {
	orgId: string;
	connection: SignInConnection;
	/** A set-up connection is removed at the end of the page, behind its guard. */
	setUp: boolean;
	/** What the test this page just came back from failed on. */
	testError: SsoError | null;
	onEdit: () => void;
	onRemoved: () => void;
}) => {
	const remove = useRemoveConnection(orgId);
	const [removing, setRemoving] = useState(false);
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

	const lastCharacters = connection.secret_last4;
	const secret = lastCharacters ? t`Ends in ${lastCharacters}` : t`Saved`;
	const tester = connection.last_tested_by;
	const expiry = connection.secret_expires_on
		? formatDay(connection.secret_expires_on)
		: t`No date entered`;
	// Some failures (a cancelled test) leave the connection as it was, so the one the page
	// came back with goes before the saved one. An expired secret has its own warning.
	const failure =
		testError ??
		(connection.status === "failed" ? asSsoError(connection.last_error) : null);
	const error =
		failure === "secret_expired" && connection.secret_state === "expired"
			? null
			: failure;
	const testedOn = connection.last_tested_at
		? formatDay(connection.last_tested_at)
		: null;

	return (
		<Stack gap="md" data-testid="sso-connection">
			<KeyValues>
				<KeyValue label={t`Directory (tenant) ID`}>
					{connection.tenant_id}
				</KeyValue>
				<KeyValue label={t`Application (client) ID`}>
					{connection.client_id}
				</KeyValue>
				<KeyValue label={t`Client secret`}>{secret}</KeyValue>
				<KeyValue label={t`Secret expiry date`}>{expiry}</KeyValue>
				<KeyValue label={t`Test`}>
					<StatusBadge status={connection.status} />
					{testedOn && tester && (
						<Text size="xs" c="dimmed">
							<Trans>
								Tested by {tester} on {testedOn}
							</Trans>
						</Text>
					)}
				</KeyValue>
			</KeyValues>
			{error && (
				<Text size="sm" role="status" data-testid="sso-test-error">
					{testErrorText(error)}
				</Text>
			)}
			<Group gap="sm" wrap="wrap">
				<Button
					variant={connection.status === "ok" ? "outline" : "filled"}
					loading={test.isPending}
					onClick={() => test.mutate()}
					data-testid="sso-test"
				>
					<Trans>Test sign-in</Trans>
				</Button>
				<Button variant="subtle" onClick={onEdit}>
					<Trans>Edit details</Trans>
				</Button>
				{!setUp && (
					<Button
						variant="subtle"
						color="red"
						onClick={() => setRemoving(true)}
					>
						<Trans>Remove connection</Trans>
					</Button>
				)}
			</Group>
			{remove.error && <ErrorNotice error={remove.error} />}
			<ConfirmModal
				opened={removing}
				onClose={() => setRemoving(false)}
				title={t`Remove the Microsoft connection?`}
				message={
					<Trans>
						Nobody can log in with Microsoft until you set it up again, and the
						requirement turns off. Each domain needs verifying again.
					</Trans>
				}
				confirmLabel={<Trans>Remove connection</Trans>}
				confirmColor="red"
				loading={remove.isPending}
				onConfirm={() =>
					remove.mutate(undefined, {
						onSettled: () => setRemoving(false),
						onSuccess: onRemoved,
					})
				}
			/>
		</Stack>
	);
};
