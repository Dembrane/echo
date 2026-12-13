import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, TextInput } from "@mantine/core";
import { modals } from "@mantine/modals";
import { useState } from "react";
import { API_BASE_URL } from "@/config";

function Authenticator({
	finish,
	signal,
}: {
	finish: (ok: boolean) => void;
	signal: AbortSignal;
}) {
	const [code, setCode] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [locked, setLocked] = useState(false);
	async function verify() {
		if (busy || locked || !/^\d{6}$/.test(code)) return;
		setBusy(true);
		setCode("");
		setError("");
		try {
			const result = await fetch(`${API_BASE_URL}/v2/admin/access/confirm`, {
				body: JSON.stringify({ code }),
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				method: "POST",
				redirect: "error",
				signal,
			});
			if (result.ok && (await result.json()).ok === true) finish(true);
			else if (result.status === 429) {
				setLocked(true);
				setError(t`Too many attempts. Wait five minutes and try again.`);
			} else if (result.status === 403)
				setError(t`Check the code or wait for the next one.`);
			else setError(t`Could not confirm your identity. Please try again.`);
		} catch {
			if (!signal.aborted)
				setError(t`Could not confirm your identity. Please try again.`);
		} finally {
			setBusy(false);
		}
	}
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				void verify();
			}}
		>
			<Stack gap="md">
				<Text size="sm">
					<Trans>
						Use your authenticator app to continue. Sensitive actions stay
						unlocked for ten minutes in this browser.
					</Trans>
				</Text>
				<TextInput
					autoComplete="one-time-code"
					data-autofocus
					data-ph-no-capture
					className="ph-no-capture"
					label={t`Six-digit code`}
					inputMode="numeric"
					maxLength={6}
					type="password"
					value={code}
					error={error || undefined}
					disabled={busy || locked}
					onChange={(event) =>
						setCode(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))
					}
				/>
				<Group gap="sm">
					<Button
						type="submit"
						disabled={locked || code.length !== 6}
						loading={busy}
					>
						<Trans>Confirm and continue</Trans>
					</Button>
					<Button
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

export function confirmStaffAction(
	signal?: AbortSignal | null,
): Promise<boolean> {
	if (signal?.aborted) return Promise.resolve(false);
	return new Promise((resolve) => {
		const controller = new AbortController();
		const cancel = () => finish(false);
		const timeout = window.setTimeout(cancel, 120_000);
		const id = modals.open({
			children: <Authenticator finish={finish} signal={controller.signal} />,
			onClose: () => finish(false, false),
			title: <Trans>Confirm your identity</Trans>,
		});
		function finish(ok: boolean, close = true) {
			if (controller.signal.aborted) return;
			controller.abort();
			window.clearTimeout(timeout);
			signal?.removeEventListener("abort", cancel);
			if (close) modals.close(id);
			resolve(ok);
		}
		signal?.addEventListener("abort", cancel, { once: true });
	});
}
