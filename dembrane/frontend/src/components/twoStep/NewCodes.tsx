import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, PasswordInput, Stack, Text } from "@mantine/core";
import { type FormEvent, type ReactNode, useState } from "react";
import { AuthError, newRecoveryCodes } from "@/lib/auth";
import { testId } from "@/lib/testUtils";
import { useTwoStepCatalog } from "./i18n";
import { loginAgain, RecoveryCodes } from "./RecoveryCodes";

interface NewCodesProps {
	/** Accounts with a password confirm it first. */
	hasPassword: boolean;
	onDone: () => void;
	/** A second, quieter way out, before any codes are made. */
	later?: ReactNode;
}

const Form = ({ hasPassword, onDone, later }: NewCodesProps) => {
	const [password, setPassword] = useState("");
	const [codes, setCodes] = useState<string[] | null>(null);
	const [error, setError] = useState("");
	const [stale, setStale] = useState(false);
	const [pending, setPending] = useState(false);

	const make = async (e: FormEvent) => {
		e.preventDefault();
		setPending(true);
		setError("");
		try {
			setCodes(await newRecoveryCodes(hasPassword ? password : undefined));
			setPassword("");
		} catch (failed) {
			const read =
				failed instanceof AuthError ? failed.errors[0]?.extensions.code : "";
			if (read === "TWO_STEP_SIGN_IN_AGAIN") setStale(true);
			else if (read === "INVALID_PASSWORD")
				setError(t`That password isn't right.`);
			else setError(t`Something went wrong`);
		} finally {
			setPending(false);
		}
	};

	if (stale)
		return (
			<Stack gap="md">
				<Text size="sm">
					<Trans>Log in again to get new recovery codes.</Trans>
				</Text>
				<Button
					variant="filled"
					size="md"
					onClick={() => void loginAgain()}
					{...testId("recovery-codes-log-in-again")}
				>
					<Trans>Log in again</Trans>
				</Button>
			</Stack>
		);

	if (codes)
		return (
			<Stack gap="md" data-testid="recovery-codes-new">
				<Text size="sm">
					<Trans>
						Save these recovery codes. Each one logs you in once if you lose
						your phone.
					</Trans>
				</Text>
				<RecoveryCodes codes={codes} />
				<Button
					variant="filled"
					size="md"
					onClick={onDone}
					{...testId("recovery-codes-done")}
				>
					<Trans>Done</Trans>
				</Button>
			</Stack>
		);

	return (
		<form onSubmit={make}>
			<Stack gap="md">
				{error && <Alert color="red">{error}</Alert>}
				<Text size="sm">
					<Trans>Any recovery codes you have now stop working.</Trans>
				</Text>
				{hasPassword && (
					<PasswordInput
						label={<Trans>Your password</Trans>}
						size="md"
						value={password}
						onChange={(e) => setPassword(e.currentTarget.value)}
						autoComplete="current-password"
						{...testId("recovery-codes-password")}
					/>
				)}
				<Button
					type="submit"
					variant="filled"
					size="md"
					loading={pending}
					disabled={hasPassword && !password}
					{...testId("recovery-codes-make")}
				>
					<Trans>New recovery codes</Trans>
				</Button>
				{later}
			</Stack>
		</form>
	);
};

/** New recovery codes, shown once, in place of any made before. */
export const NewCodes = (props: NewCodesProps) =>
	useTwoStepCatalog() ? <Form {...props} /> : null;
