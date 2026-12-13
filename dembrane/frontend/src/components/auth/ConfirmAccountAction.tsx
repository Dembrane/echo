import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	type ButtonProps,
	Group,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { modals } from "@mantine/modals";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE_URL } from "@/config";
import type { AccountChallenge } from "@/lib/accountFetch";
import { useResendCooldown } from "./useResendCooldown";

type Action = "sign" | "signer" | "access";

const actionStyles: ButtonProps["styles"] = {
	inner: { height: "auto" },
	label: {
		height: "auto",
		lineHeight: 1.35,
		overflowWrap: "anywhere",
		whiteSpace: "normal",
	},
	root: {
		height: "auto",
		maxWidth: "100%",
		minHeight: "var(--button-height)",
		paddingBlock: 8,
	},
};

function Confirmation({
	challenge,
	kind,
	signal,
	finish,
}: {
	challenge: AccountChallenge;
	kind: Action;
	signal: AbortSignal;
	finish: (ok: boolean) => void;
}) {
	const email = challenge.method === "email";
	const [code, setCode] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState<"code" | "verify" | null>(null);
	const [locked, setLocked] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	const started = useRef(false);
	const cooldown = useResendCooldown();
	const { wait, start } = cooldown;

	const submit = useCallback(
		async (value?: string) => {
			const action = value === undefined ? "code" : "verify";
			setBusy(action);
			setCode("");
			setError("");
			try {
				const result = await fetch(
					`${API_BASE_URL}/v2/me/confirmation/${action}`,
					{
						body: JSON.stringify({ code: value, session: challenge.session }),
						credentials: "include",
						headers: { "Content-Type": "application/json" },
						method: "POST",
						redirect: "error",
						signal,
					},
				);
				const data = await result.json().catch(() => null);
				if (signal.aborted) return;
				if (
					result.status === 401 ||
					result.status === 409 ||
					result.status === 403
				) {
					setLocked(true);
					setError(
						t`Your sign-in has changed. Check your account and try again.`,
					);
				} else if (action === "code") {
					// Closing and reopening within a minute keeps the code already sent.
					start(data?.params?.retry_after_seconds);
					if ((!result.ok || data?.ok !== true) && result.status !== 429)
						setError(t`We couldn't send a code. Try again in a minute.`);
				} else if (result.ok && data?.ok === true) finish(true);
				else if (result.status === 429) {
					setLocked(true);
					setError(t`Too many attempts. Wait five minutes and try again.`);
				} else if (result.status === 400) {
					setError(
						email
							? t`That code is not right or has expired. Request a new one.`
							: t`That code didn't work. Try again with a fresh code from your authenticator app.`,
					);
				} else setError(t`Could not confirm your identity. Please try again.`);
			} catch {
				if (!signal.aborted)
					setError(
						action === "code"
							? t`We couldn't send a code. Try again in a minute.`
							: t`Could not confirm your identity. Please try again.`,
					);
			} finally {
				setBusy(null);
				if (!signal.aborted) input.current?.focus();
			}
		},
		[challenge.session, email, finish, signal, start],
	);

	useEffect(() => {
		if (!email || started.current) return;
		started.current = true;
		void submit();
	}, [email, submit]);

	return (
		<form
			className="ph-no-capture"
			data-ph-no-capture
			onSubmit={(event) => {
				event.preventDefault();
				if (!busy && !locked && /^\d{6}$/.test(code)) void submit(code);
			}}
		>
			<Stack gap="md">
				<Text size="sm">
					{email ? (
						<Trans>
							Enter the six-digit code sent to your verified email address.
						</Trans>
					) : (
						<Trans>
							Enter the current six-digit code from your authenticator app.
						</Trans>
					)}
				</Text>
				<Text size="sm">
					<Trans>
						For the next 10 minutes, you can sign documents, change signers and
						grant access in this browser without another code.
					</Trans>
				</Text>
				<TextInput
					autoComplete="one-time-code"
					className="ph-no-capture"
					data-ph-no-capture
					data-autofocus
					inputMode="numeric"
					label={t`Six-digit code`}
					maxLength={6}
					type="password"
					ref={input}
					value={code}
					readOnly={busy === "verify" || locked}
					error={error ? <span role="alert">{error}</span> : undefined}
					onChange={(event) =>
						setCode(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))
					}
				/>
				{email && !locked && (
					<Button
						styles={actionStyles}
						type="button"
						variant="subtle"
						disabled={Boolean(busy) || wait > 0}
						loading={busy === "code"}
						onClick={() => void submit()}
					>
						{wait > 0 ? (
							<Trans>Send a new code in {cooldown.wait}s</Trans>
						) : (
							<Trans>Send a new code</Trans>
						)}
					</Button>
				)}
				<Group gap="sm">
					<Button
						styles={actionStyles}
						type="submit"
						disabled={Boolean(busy) || locked || code.length !== 6}
						loading={busy === "verify"}
					>
						{kind === "sign" ? (
							<Trans>Confirm and sign</Trans>
						) : kind === "signer" ? (
							<Trans>Confirm signer changes</Trans>
						) : (
							<Trans>Confirm and grant access</Trans>
						)}
					</Button>
					<Button
						styles={actionStyles}
						type="button"
						variant="subtle"
						color="gray"
						onClick={() => finish(false)}
					>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</form>
	);
}

export function confirmAccountAction(
	challenge: AccountChallenge,
	kind: Action,
	signal?: AbortSignal | null,
): Promise<boolean> {
	if (signal?.aborted) return Promise.resolve(false);
	return new Promise((resolve) => {
		const controller = new AbortController();
		const cancel = () => finish(false);
		const timeout = window.setTimeout(cancel, 10 * 60_000);
		const id = modals.open({
			children: (
				<Confirmation
					challenge={challenge}
					kind={kind}
					signal={controller.signal}
					finish={finish}
				/>
			),
			onClose: () => finish(false, false),
			title: <Trans>Confirm your identity</Trans>,
			zIndex: 400,
		});
		function finish(ok: boolean, close = true) {
			if (controller.signal.aborted) return;
			controller.abort();
			window.clearTimeout(timeout);
			signal?.removeEventListener("abort", cancel);
			window.removeEventListener("pagehide", cancel);
			window.removeEventListener("popstate", cancel);
			if (close) modals.close(id);
			resolve(ok);
		}
		signal?.addEventListener("abort", cancel, { once: true });
		window.addEventListener("pagehide", cancel, { once: true });
		window.addEventListener("popstate", cancel, { once: true });
	});
}
