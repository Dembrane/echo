import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, PinInput, Stack, Text, TextInput } from "@mantine/core";
import { type FormEvent, useState } from "react";
import { AuthError, verifyTwoStepCode } from "@/lib/auth";
import { testId } from "@/lib/testUtils";
import { useTwoStepCatalog } from "./i18n";

export interface CodeStepProps {
	onDone: () => Promise<void> | void;
	/** Opens on the recovery code, for someone who already said their phone is gone. */
	recovery?: boolean;
}

function wrongCode(error: unknown, recovery: boolean): string {
	if (!(error instanceof AuthError)) return t`Something went wrong`;
	const code = error.errors[0]?.extensions.code;
	if (error.status === 429)
		return t`Too many tries. Wait a moment and try again.`;
	if (code === "INVALID_TWO_FACTOR_COOKIE")
		return t`That took too long. Log in again.`;
	if (code === "INVALID_BACKUP_CODE") return t`That recovery code didn't work.`;
	if (code === "INVALID_CODE" || code === "INVALID_TWO_FACTOR_CODE")
		return recovery
			? t`That recovery code didn't work.`
			: t`That code didn't work.`;
	return error.message;
}

const Form = ({ onDone, recovery: startRecovery = false }: CodeStepProps) => {
	const [recovery, setRecovery] = useState(startRecovery);
	const [value, setValue] = useState("");
	const [error, setError] = useState("");
	const [pending, setPending] = useState(false);
	const ready = recovery ? value.trim().length >= 8 : value.length === 6;

	const send = async (code: string) => {
		if (pending) return;
		setPending(true);
		setError("");
		try {
			await verifyTwoStepCode(code.trim(), recovery);
			await onDone();
		} catch (e) {
			setError(wrongCode(e, recovery));
			setValue("");
		} finally {
			setPending(false);
		}
	};

	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (ready) void send(value);
	};

	return (
		<form onSubmit={submit}>
			<Stack gap="md">
				{error && <Alert color="red">{error}</Alert>}
				{recovery ? (
					<TextInput
						label={<Trans>Recovery code</Trans>}
						size="md"
						value={value}
						onChange={(e) => setValue(e.currentTarget.value)}
						autoCapitalize="none"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						autoFocus
						{...testId("two-step-recovery-input")}
					/>
				) : (
					<Stack gap="xs">
						<Text size="sm">
							<Trans>Enter the 6-digit code from your authenticator app.</Trans>
						</Text>
						<PinInput
							length={6}
							type="number"
							size="md"
							oneTimeCode
							inputMode="numeric"
							value={value}
							onChange={setValue}
							onComplete={send}
							autoFocus
							{...testId("two-step-code-input")}
						/>
					</Stack>
				)}
				<Button
					type="submit"
					variant="filled"
					size="md"
					fullWidth
					loading={pending}
					disabled={!ready}
					{...testId("two-step-code-submit")}
				>
					<Trans>Verify code</Trans>
				</Button>
				<Button
					variant="subtle"
					color="gray"
					onClick={() => {
						setRecovery(!recovery);
						setValue("");
						setError("");
					}}
					{...testId("two-step-code-switch")}
				>
					{recovery ? (
						<Trans>Use your authenticator app</Trans>
					) : (
						<Trans>Use a recovery code</Trans>
					)}
				</Button>
			</Stack>
		</form>
	);
};

/** The second step of a login: a code from the app, or a recovery code. */
export const CodeStep = (props: CodeStepProps) =>
	useTwoStepCatalog() ? <Form {...props} /> : null;
