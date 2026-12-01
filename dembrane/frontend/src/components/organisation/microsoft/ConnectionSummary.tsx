import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Badge, Button, Group, Stack, Text } from "@mantine/core";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import {
	asSsoError,
	type SsoError,
} from "@/components/auth/microsoft/ssoErrors";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { startOrgSignIn } from "@/lib/auth";
import { formatDay } from "./format";
import { testErrorText } from "./testErrors";
import {
	type SignInConnection,
	type SignInStatus,
	useRemoveConnection,
} from "./useSignIn";

const StatusBadge = ({ status }: { status: SignInStatus }) => {
	const [color, label] = {
		failed: ["red", t`Test failed`],
		ok: ["green", t`Test passed`],
		secret_expired: ["red", t`Secret expired`],
		untested: ["gray", t`Not tested`],
	}[status] as [string, string];
	return (
		<Badge color={color} variant="light" data-testid="sso-status">
			{label}
		</Badge>
	);
};

/** Beside each other where they fit, else the value close under its label. */
const Row = ({ label, value }: { label: string; value: string }) => (
	<Group gap="var(--mantine-spacing-xs) var(--mantine-spacing-sm)" wrap="wrap">
		<Text size="sm" w={200}>
			{label}
		</Text>
		<Text size="sm" style={{ overflowWrap: "anywhere" }}>
			{value}
		</Text>
	</Group>
);

/** The saved connection, whether it works, and what can be done with it. */
export const ConnectionSummary = ({
	orgId,
	connection,
	testError,
	onEdit,
	onRemoved,
}: {
	orgId: string;
	connection: SignInConnection;
	/** What the test this page just came back from failed on. */
	testError: SsoError | null;
	onEdit: () => void;
	onRemoved: () => void;
}) => {
	const { i18n } = useLingui();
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
		? formatDay(connection.secret_expires_on, i18n.locale)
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
		? formatDay(connection.last_tested_at, i18n.locale)
		: null;

	return (
		<Stack gap="sm" data-testid="sso-connection">
			{/* Wider between pairs than inside one, where the rows stack. */}
			<div className="flex flex-col gap-2 lg:gap-1">
				<Row label={t`Directory (tenant) ID`} value={connection.tenant_id} />
				<Row label={t`Application (client) ID`} value={connection.client_id} />
				<Row label={t`Client secret`} value={secret} />
				<Row label={t`Secret expiry date`} value={expiry} />
			</div>
			<Group gap="sm" wrap="wrap">
				<StatusBadge status={connection.status} />
				{testedOn && tester && (
					<Text size="sm">
						<Trans>
							Tested by {tester} on {testedOn}
						</Trans>
					</Text>
				)}
			</Group>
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
				<Button variant="subtle" color="gray" onClick={onEdit}>
					<Trans>Edit details</Trans>
				</Button>
				<Button variant="subtle" color="red" onClick={() => setRemoving(true)}>
					<Trans>Remove connection</Trans>
				</Button>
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
