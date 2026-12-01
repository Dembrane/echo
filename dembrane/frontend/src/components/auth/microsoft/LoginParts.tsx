import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group, Loader, Text } from "@mantine/core";
import { useSignInCatalog } from "@/components/organisation/microsoft/i18n";
import { testId } from "@/lib/testUtils";
import { type SsoError, signInErrorText } from "./ssoErrors";

// What Microsoft sign-in adds to the log in and reset pages. Its words are the sign-in
// catalog's, so each part waits for them before it draws.

/** The log in page's button, with what it says back under it. */
export const MicrosoftButton = ({
	loading,
	onClick,
	emailWanted,
	error,
}: {
	loading: boolean;
	onClick: () => void;
	/** Pressed before an address was typed. */
	emailWanted: boolean;
	error: string;
}) =>
	useSignInCatalog() ? (
		<>
			<Button
				size="md"
				fullWidth
				loading={loading}
				onClick={onClick}
				{...testId("auth-login-microsoft")}
			>
				<Trans>Log in with Microsoft</Trans>
			</Button>
			{/* Beside the button that asked, not at the top of the page. */}
			{emailWanted && (
				<Alert>
					<Trans>
						Enter your work email above, then choose Log in with Microsoft.
					</Trans>
				</Alert>
			)}
			{error && <Alert color="red">{error}</Alert>}
		</>
	) : null;

export const LogInWithMicrosoft = () =>
	useSignInCatalog() ? <Trans>Log in with Microsoft</Trans> : null;

/** In the password field's place when the address's organisation requires Microsoft. */
export const MicrosoftOnlyNotice = () =>
	useSignInCatalog() ? (
		<Alert {...testId("auth-microsoft-required")}>
			<Trans>Your organisation logs in with Microsoft.</Trans>
		</Alert>
	) : null;

export const OwnerPasswordButton = ({ onClick }: { onClick: () => void }) =>
	useSignInCatalog() ? (
		<Button
			variant="subtle"
			color="gray"
			onClick={onClick}
			{...testId("auth-login-owner-password")}
			// The Dutch label is wider than a phone.
			h="auto"
			mih="var(--button-height)"
			maw="100%"
			py={6}
			styles={{ label: { lineHeight: 1.35, whiteSpace: "normal" } }}
		>
			<Trans>Organisation owner? Use your password</Trans>
		</Button>
	) : null;

/** Why Microsoft sent the person back without signing them in. */
export const SsoErrorAlert = ({ error }: { error: SsoError }) =>
	useSignInCatalog() ? (
		<Alert color="red" {...testId("auth-login-sso-error")}>
			{signInErrorText(error)}
		</Alert>
	) : null;

export const ReturnFailedAlert = () =>
	useSignInCatalog() ? (
		<Alert color="red">
			<Trans>
				We could not log you in. Choose Log in with Microsoft to try again.
			</Trans>
		</Alert>
	) : null;

export const FinishingSignIn = () => {
	const ready = useSignInCatalog();
	return (
		<Group gap="sm" {...testId("auth-login-finishing")}>
			<Loader size="sm" />
			{ready && (
				<Text size="sm">
					<Trans>Logging you in</Trans>
				</Text>
			)}
		</Group>
	);
};

/** For a refused password: the same words for everyone, owner or not. */
export const refusedPasswordText = () =>
	t`Your organisation logs in with Microsoft. Owner with two-step verification? Check your password and try again.`;

/** What a reset request says for an address on a domain that requires Microsoft. */
export const MicrosoftResetSent = () =>
	useSignInCatalog() ? (
		<Trans>
			Your organisation logs in with Microsoft. If you are an owner with
			two-step verification, we sent you an email to reset your password.
		</Trans>
	) : null;
