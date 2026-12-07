import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	Loader,
	Modal,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { WarningIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { apiJson } from "@/lib/apiJson";
import { readApiError } from "@/lib/errors/read";
import { useRiskyCatalog } from "./i18n";
import type { Risky } from "./useRisky";

/** The width the app lays out for a phone (rules.css). */
const PHONE = "(max-width: 639px)";

/** On a phone the dialog is the screen, and its buttons sit at the foot of it. */
const COLUMN = { display: "flex", flex: 1, flexDirection: "column" } as const;

/** The text to copy, set apart without bold. Spaces show as they are typed. */
const TYPED_WORD = {
	background: "var(--app-quiet)",
	fontWeight: "inherit",
	overflowWrap: "anywhere",
	padding: "0 6px",
	whiteSpace: "pre-wrap",
} as const;

interface SignInCheck {
	email: string;
	recent_sign_in: boolean;
}

export interface RiskyDialogProps {
	risky: Risky;
	title: string;
	/** Who is affected, in numbers. Null until the numbers are in. */
	children: ReactNode;
	/** What the person types: the domain or name the action acts on. */
	word: string | null;
	/** The word is a domain, which means the same however it is cased. */
	domain?: boolean;
	confirmLabel: ReactNode;
	onConfirm: (typed: string) => void;
	pending?: boolean;
	/** Why the numbers or the action failed. */
	error?: unknown;
}

/**
 * The one dialog for an action that lowers security for everyone or destroys data for good:
 * who it affects, a login from the last 10 minutes, the name typed out, a red button.
 * The server holds each of these actions to the same rules.
 */
export const RiskyDialog = (props: RiskyDialogProps) =>
	useRiskyCatalog() && props.risky.risk ? <Dialog {...props} /> : null;

/** Whether the session's login is recent enough, and still the account that asked. */
function useSignInCheck(risky: Risky) {
	const check = useQuery({
		gcTime: 0,
		meta: { errorToast: false },
		queryFn: () => apiJson<SignInCheck>("/v2/me/session"),
		queryKey: ["v2", "me", "sign-in-check"],
		staleTime: 0,
	});
	const email = check.data?.email ?? "";
	const asked = risky.risk?.as ?? null;
	const otherAccount = Boolean(asked !== null && check.data && asked !== email);
	const mustLogIn = Boolean(
		check.data && (otherAccount || !check.data.recent_sign_in),
	);
	return { asked, check, email, mustLogIn, otherAccount };
}

/** Why the person is asked to log in again. */
const WhyLogIn = ({
	email,
	asked,
	otherAccount,
}: ReturnType<typeof useSignInCheck>) =>
	otherAccount ? (
		<Alert
			color="yellow"
			icon={<WarningIcon aria-hidden />}
			data-testid="risky-wrong-account"
		>
			<Trans>
				You logged in as {email}. Log in again as {asked}.
			</Trans>
		</Alert>
	) : (
		<Text size="sm" c="dimmed">
			<Trans>This needs a login from the last 10 minutes.</Trans>
		</Text>
	);

interface LoginFirstProps {
	risky: Risky;
	title: string;
	/** The login is recent: what was asked for can open. */
	onRecent: () => void;
}

/**
 * The guard's login on its own, before a form whose typed values a trip to log in would
 * lose. Nothing shows while the login is recent.
 */
export const LoginFirst = (props: LoginFirstProps) =>
	useRiskyCatalog() && props.risky.risk ? <Login {...props} /> : null;

const Login = ({ risky, title, onRecent }: LoginFirstProps) => {
	const phone = useMediaQuery(PHONE);
	const signIn = useSignInCheck(risky);
	const { check, email, mustLogIn } = signIn;
	const recent = Boolean(check.data) && !mustLogIn;
	useEffect(() => {
		if (recent) onRecent();
	}, [recent, onRecent]);

	return (
		<Modal
			opened={mustLogIn || check.error !== null}
			onClose={risky.close}
			title={title}
			fullScreen={phone}
			centered
			data-testid="risky-dialog"
			styles={phone ? { body: COLUMN, content: COLUMN } : undefined}
		>
			<Stack gap="md" style={phone ? { flex: 1 } : undefined}>
				{check.error && (
					<ErrorNotice error={check.error} onRetry={() => check.refetch()} />
				)}
				{mustLogIn && <WhyLogIn {...signIn} />}
				<Group
					data-steps
					justify="space-between"
					gap="sm"
					mt={phone ? "auto" : "md"}
				>
					<Button variant="subtle" onClick={risky.close}>
						<Trans>Cancel</Trans>
					</Button>
					{mustLogIn && (
						<Button
							variant="filled"
							onClick={() => risky.logInAgain(email)}
							data-testid="risky-login"
						>
							<Trans>Log in again</Trans>
						</Button>
					)}
				</Group>
			</Stack>
		</Modal>
	);
};

const Dialog = ({
	risky,
	title,
	children,
	word,
	domain = false,
	confirmLabel,
	onConfirm,
	pending = false,
	error,
}: RiskyDialogProps) => {
	const phone = useMediaQuery(PHONE);
	const [typed, setTyped] = useState("");
	const signIn = useSignInCheck(risky);
	const { check, email, mustLogIn, otherAccount } = signIn;
	// The sign-in grew old while the dialog was open: ask again rather than show a failure.
	const stale = error
		? readApiError(error).code === "auth.sign_in_again"
		: false;
	const { refetch } = check;
	useEffect(() => {
		if (stale) void refetch();
	}, [stale, refetch]);

	// As the server compares them: spaces around the word are nobody's meaning, and phones
	// curl quotes as they are typed.
	const fold = (text: string) =>
		domain
			? text.trim().toLowerCase()
			: text.trim().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
	const matches = word !== null && fold(typed) === fold(word);
	// A member, not a bare variable, so the sentence is the one the catalogs already hold.
	const target = { word };

	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (mustLogIn) risky.logInAgain(email);
		else if (check.data && matches && !pending) onConfirm(typed);
	};

	return (
		<Modal
			opened
			onClose={risky.close}
			title={title}
			fullScreen={phone}
			centered
			closeOnClickOutside={!pending}
			closeOnEscape={!pending}
			withCloseButton={!pending}
			data-testid="risky-dialog"
			styles={phone ? { body: COLUMN, content: COLUMN } : undefined}
		>
			<form onSubmit={submit} style={phone ? COLUMN : undefined}>
				<Stack gap="md" style={phone ? { flex: 1 } : undefined}>
					{children}
					{check.isLoading && <Loader size="sm" />}
					{check.error && (
						<ErrorNotice error={check.error} onRetry={() => refetch()} />
					)}
					{mustLogIn || otherAccount ? (
						<WhyLogIn {...signIn} />
					) : check.data && word !== null ? (
						<TextInput
							label={
								<Text size="sm" mb={4}>
									<Trans>
										Type <b style={TYPED_WORD}>{target.word}</b> to confirm.
									</Trans>
								</Text>
							}
							value={typed}
							onChange={(e) => setTyped(e.currentTarget.value)}
							autoCapitalize="none"
							autoComplete="off"
							autoCorrect="off"
							spellCheck={false}
							data-autofocus
							data-testid="risky-typed"
						/>
					) : null}
					{error && !stale ? <ErrorNotice error={error} /> : null}
					<Group
						data-steps
						justify="space-between"
						gap="sm"
						mt={phone ? "auto" : "md"}
					>
						<Button variant="subtle" onClick={risky.close} disabled={pending}>
							<Trans>Cancel</Trans>
						</Button>
						{mustLogIn ? (
							<Button type="submit" variant="filled" data-testid="risky-login">
								<Trans>Log in again</Trans>
							</Button>
						) : (
							<Button
								type="submit"
								color="red"
								// Blocked, it takes the box every other disabled button has.
								variant={matches ? "filled" : "outline"}
								disabled={!matches || !check.data}
								loading={pending}
								h="auto"
								mih="var(--button-height)"
								py={6}
								styles={{ label: { lineHeight: 1.35, whiteSpace: "normal" } }}
								data-testid="risky-confirm"
							>
								{confirmLabel}
							</Button>
						)}
					</Group>
				</Stack>
			</form>
		</Modal>
	);
};
