import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Code,
	CopyButton,
	Group,
	Loader,
	PasswordInput,
	PinInput,
	Stack,
	Text,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { CopyIconButton } from "@/components/common/CopyIconButton";
import { QRCode } from "@/components/common/QRCode";
import {
	AuthError,
	startTwoStepSetup,
	type TwoStepEnrolment,
	verifyTwoStepCode,
} from "@/lib/auth";
import { testId } from "@/lib/testUtils";
import { useTwoStepCatalog } from "./i18n";
import { loginAgain, RecoveryCodes } from "./RecoveryCodes";

export interface SetupStepProps {
	/** Accounts with a password confirm it first. */
	hasPassword: boolean;
	/** Two-step is on and the recovery codes have been shown. */
	onDone: () => Promise<void> | void;
	/** The codes are on screen or about to be: the caller keeps this step open. */
	onStarted?: () => void;
	/** The first code was right: there is nothing left to put off. */
	onVerified?: () => void;
}

const secretOf = (uri: string) => new URL(uri).searchParams.get("secret") ?? "";

const Form = ({
	hasPassword,
	onDone,
	onStarted,
	onVerified,
}: SetupStepProps) => {
	// A finger can follow the link in the QR code; a camera cannot scan its own screen.
	const touch = useMediaQuery("(pointer: coarse)", false, {
		getInitialValueInEffect: false,
	});
	const [password, setPassword] = useState("");
	const [enrolment, setEnrolment] = useState<TwoStepEnrolment | null>(null);
	const [verified, setVerified] = useState(false);
	const [code, setCode] = useState("");
	const [error, setError] = useState("");
	const [stale, setStale] = useState(false);
	const [pending, setPending] = useState(false);
	const asked = useRef(false);

	const start = async () => {
		setPending(true);
		setError("");
		try {
			onStarted?.();
			setEnrolment(await startTwoStepSetup(hasPassword ? password : undefined));
			setPassword("");
		} catch (e) {
			const read = e instanceof AuthError ? e.errors[0]?.extensions.code : "";
			if (read === "TWO_STEP_SIGN_IN_AGAIN") setStale(true);
			else if (read === "INVALID_PASSWORD")
				setError(t`That password isn't right.`);
			else setError(t`Something went wrong`);
		} finally {
			setPending(false);
		}
	};

	// Without a password there is nothing to ask first: the QR code shows straight away.
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival
	useEffect(() => {
		if (hasPassword || asked.current) return;
		asked.current = true;
		void start();
	}, [hasPassword]);

	const verify = async (value: string) => {
		if (pending || value.length < 6) return;
		setPending(true);
		setError("");
		try {
			await verifyTwoStepCode(value);
			setVerified(true);
			onVerified?.();
		} catch {
			setError(t`That code didn't work.`);
			setCode("");
		} finally {
			setPending(false);
		}
	};

	if (stale)
		return (
			<Stack gap="md">
				<Text size="sm">
					<Trans>Log in again to set up two-step sign-in.</Trans>
				</Text>
				<Button
					variant="filled"
					size="md"
					onClick={() => void loginAgain()}
					{...testId("two-step-setup-log-in-again")}
				>
					<Trans>Log in again</Trans>
				</Button>
			</Stack>
		);

	if (enrolment && verified)
		return (
			<Stack gap="md" data-testid="two-step-recovery-codes">
				<Text size="sm">
					<Trans>
						Save these recovery codes. Each one logs you in once if you lose
						your phone.
					</Trans>
				</Text>
				<RecoveryCodes codes={enrolment.backupCodes} />
				<Button
					variant="filled"
					size="md"
					onClick={() => void onDone()}
					{...testId("two-step-setup-done")}
				>
					<Trans>Done</Trans>
				</Button>
			</Stack>
		);

	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (!enrolment) void start();
		else void verify(code);
	};

	return (
		<form onSubmit={submit}>
			<Stack gap="md">
				{error && <Alert color="red">{error}</Alert>}
				{!enrolment ? (
					hasPassword ? (
						<>
							<PasswordInput
								label={<Trans>Your password</Trans>}
								size="md"
								value={password}
								onChange={(e) => setPassword(e.currentTarget.value)}
								autoComplete="current-password"
								{...testId("two-step-setup-password")}
							/>
							<Button
								type="submit"
								variant="filled"
								size="md"
								loading={pending}
								disabled={!password}
								{...testId("two-step-setup-start")}
							>
								<Trans>Set up two-step sign-in</Trans>
							</Button>
						</>
					) : (
						<Group justify="center">{pending && <Loader size="sm" />}</Group>
					)
				) : (
					<>
						{touch ? (
							<Text size="sm" {...testId("two-step-tap-hint")}>
								<Trans>
									Tap the QR code to open your authenticator app, then enter the
									6-digit code it shows.
								</Trans>
							</Text>
						) : (
							<Text size="sm">
								<Trans>
									Scan this with an authenticator app, then enter the 6-digit
									code it shows.
								</Trans>
							</Text>
						)}
						<div className="mx-auto h-44 w-44">
							<QRCode
								value={enrolment.totpURI}
								href={enrolment.totpURI}
								aria-label={t`Open in your authenticator app`}
								inverted={false}
								className="h-full w-full"
							/>
						</div>
						<Text size="sm" c="dimmed" ta="center">
							<Trans>Or enter this key:</Trans>
						</Text>
						<Group justify="center" wrap="nowrap" gap="xs" mt={-8}>
							<Code className="min-w-0 break-all">
								{secretOf(enrolment.totpURI)}
							</Code>
							<CopyButton value={secretOf(enrolment.totpURI)} timeout={2000}>
								{({ copied, copy }) => (
									<CopyIconButton
										copied={copied}
										onCopy={copy}
										aria-label={t`Copy`}
										{...testId("two-step-setup-copy")}
									/>
								)}
							</CopyButton>
						</Group>
						<PinInput
							length={6}
							type="number"
							size="md"
							oneTimeCode
							inputMode="numeric"
							value={code}
							onChange={setCode}
							onComplete={verify}
							className="justify-center"
							{...testId("two-step-setup-code")}
						/>
						<Button
							type="submit"
							variant="filled"
							size="md"
							loading={pending}
							disabled={code.length < 6}
							{...testId("two-step-setup-verify")}
						>
							<Trans>Verify code</Trans>
						</Button>
					</>
				)}
			</Stack>
		</form>
	);
};

/** Two-step set up in one place: the QR code, the first code, the recovery codes. */
export const SetupStep = (props: SetupStepProps) =>
	useTwoStepCatalog() ? <Form {...props} /> : null;
