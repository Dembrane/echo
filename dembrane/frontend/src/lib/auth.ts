import { ADMIN_BASE_URL, API_BASE_URL } from "@/config";
import { clearTimedOut } from "@/lib/sessionTimeout";

// Better Auth endpoints on the platform API. Errors are thrown in the
// { errors: [{ message, extensions: { code } }] } shape the auth pages already
// read, so login, reset and verify screens work unchanged.

const AUTH = `${API_BASE_URL}/auth`;

const DEVICE_KEY = "dembrane:device";
let ephemeralDevice = "";

/**
 * A random id this browser keeps, sent with every auth call so the server can tell a
 * sign-in from a second browser apart from the same one signing in again. Not a
 * fingerprint: it holds nothing about the machine, and clearing site data makes a new one.
 */
function deviceId(): string {
	try {
		const existing = localStorage.getItem(DEVICE_KEY);
		if (existing) return existing;
		const fresh = crypto.randomUUID();
		localStorage.setItem(DEVICE_KEY, fresh);
		return fresh;
	} catch {
		// Storage is blocked: one id for as long as the page lives.
		if (!ephemeralDevice) {
			ephemeralDevice = `tab-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
		}
		return ephemeralDevice;
	}
}

export class AuthError extends Error {
	readonly errors: { message: string; extensions: { code: string } }[];
	/** The HTTP status of the refusal, when it came from a response. */
	readonly status: number | null;
	/** How many seconds the server asked to wait before trying again, when it said. */
	readonly retryAfterSeconds: number | null;
	constructor(
		message: string,
		code: string,
		extra: { status?: number; retryAfterSeconds?: number | null } = {},
	) {
		super(message);
		this.errors = [{ extensions: { code }, message }];
		this.status = extra.status ?? null;
		this.retryAfterSeconds = extra.retryAfterSeconds ?? null;
	}
}

/**
 * The wait a rate-limited answer names: Better Auth's X-Retry-After header, a standard
 * Retry-After in seconds, or the platform limiter's `params.retry_after_seconds`. Null
 * when the answer names none.
 */
export function retryAfterOf(res: Response, data: unknown): number | null {
	const seconds = (value: unknown): number | null => {
		const n = typeof value === "string" ? Number(value.trim()) : value;
		return typeof n === "number" && Number.isFinite(n) && n > 0
			? Math.ceil(n)
			: null;
	};
	const params = (data as { params?: { retry_after_seconds?: unknown } } | null)
		?.params;
	return (
		seconds(res.headers.get("X-Retry-After")) ??
		seconds(res.headers.get("Retry-After")) ??
		seconds(params?.retry_after_seconds)
	);
}

async function post<T>(path: string, body: unknown): Promise<T> {
	const res = await fetch(`${AUTH}${path}`, {
		body: JSON.stringify(body),
		credentials: "include",
		headers: { "Content-Type": "application/json", "x-device-id": deviceId() },
		method: "POST",
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		const code =
			typeof data?.code === "string" ? data.code : `HTTP_${res.status}`;
		throw new AuthError(messageFor(code, data?.message), code, {
			retryAfterSeconds: res.status === 429 ? retryAfterOf(res, data) : null,
			status: res.status,
		});
	}
	return data as T;
}

/** The texts people saw from Directus for the same situations. */
function messageFor(code: string, fallback?: string): string {
	switch (code) {
		case "INVALID_EMAIL_OR_PASSWORD":
			return "Invalid user credentials.";
		case "INVALID_CODE":
		case "INVALID_TWO_FACTOR_CODE":
			return "Invalid user OTP.";
		case "EMAIL_NOT_VERIFIED":
			return "Your email is not verified yet. Check your inbox for the verification link.";
		case "INVALID_OTP":
		case "OTP_EXPIRED":
			return "That code is not right or has expired. Request a new one.";
		case "TOO_MANY_ATTEMPTS":
			return "Too many tries. Request a new code.";
		case "INVALID_TOKEN":
			return "Invalid or expired link. Request a new one.";
		case "SSO_REQUIRED":
			return "Your organisation logs in with Microsoft.";
		default:
			return fallback || "Something went wrong";
	}
}

/**
 * Signs in with email and password. When the account has two-step sign-in on, the first call
 * reports it and the code goes to a second call, matching Directus's INVALID_OTP flow.
 */
export async function signIn(
	email: string,
	password: string,
	otp?: string,
): Promise<void> {
	const res = await post<{ twoFactorRedirect?: boolean }>("/sign-in/email", {
		email,
		password,
	});
	if (!res.twoFactorRedirect) return clearTimedOut();
	if (!otp)
		throw new AuthError("Two-step sign-in code required.", "INVALID_OTP");
	try {
		await post("/two-factor/verify-totp", { code: otp });
	} catch (e) {
		// A wait is a wait, not a wrong code: the login page counts it down.
		if (e instanceof AuthError && e.status === 429) throw e;
		throw new AuthError("Invalid user OTP.", "INVALID_OTP");
	}
	clearTimedOut();
}

/**
 * Emails a one-time sign-in code (Better Auth's email OTP). Contacts that staff or sam
 * create sign in this way; they may never set a password.
 */
export async function sendSignInCode(email: string): Promise<void> {
	await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
}

export async function signInWithCode(
	email: string,
	otp: string,
): Promise<{ twoStep: boolean }> {
	const res = await post<{ twoFactorRedirect?: boolean }>(
		"/sign-in/email-otp",
		{ email, otp },
	);
	if (res.twoFactorRedirect) return { twoStep: true };
	clearTimedOut();
	return { twoStep: false };
}

/** Finishes a login, or an open session, with a code from the app or a recovery code. */
export async function verifyTwoStepCode(
	code: string,
	recovery = false,
): Promise<void> {
	await post(
		recovery ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp",
		{ code },
	);
	clearTimedOut();
}

export interface TwoStepEnrolment {
	totpURI: string;
	backupCodes: string[];
}

/** A new authenticator secret and recovery codes; the first code turns two-step on. */
export async function startTwoStepSetup(
	password?: string,
): Promise<TwoStepEnrolment> {
	return post<TwoStepEnrolment>(
		"/two-factor/enable",
		password ? { password } : {},
	);
}

/**
 * Fresh recovery codes; the old ones stop working. An account without a password needs a
 * recent login instead.
 */
export async function newRecoveryCodes(password?: string): Promise<string[]> {
	const res = await post<{ backupCodes: string[] }>(
		"/two-factor/generate-backup-codes",
		password ? { password } : {},
	);
	return res.backupCodes;
}

/** What an address's domain says about Microsoft sign-in; never whether the person exists. */
export async function discoverOrgSignIn(
	email: string,
): Promise<{ required: boolean; start: boolean }> {
	const res = await post<{ required?: boolean; start?: boolean }>(
		"/org-sign-in/discover",
		{ email },
	);
	return { required: res.required === true, start: res.start === true };
}

/**
 * Where to send the browser to sign in with Microsoft. `test` is an organisation admin
 * trying the connection: it comes back with the result and signs nobody in.
 */
export async function startOrgSignIn(body: {
	email?: string;
	orgId?: string;
	test?: boolean;
	/** Logging in again before a risky action: Microsoft asks the person. */
	again?: boolean;
	callbackURL: string;
	errorCallbackURL: string;
}): Promise<string> {
	const res = await post<{ url?: string }>("/org-sign-in/start", body);
	if (!res.url) throw new AuthError("Something went wrong", "SSO_NO_URL");
	return res.url;
}

/** The address of the signed-in session, a held one included; null without a session. */
export async function sessionEmail(): Promise<string | null> {
	const res = await fetch(`${AUTH}/get-session`, { credentials: "include" });
	if (!res.ok) return null;
	const data = await res.json().catch(() => null);
	return typeof data?.user?.email === "string" ? data.user.email : null;
}

/** True only when the API answered that there is no session; a failed look-up says nothing. */
export async function sessionEnded(): Promise<boolean> {
	const res = await fetch(`${AUTH}/get-session`, {
		credentials: "include",
	}).catch(() => null);
	if (!res?.ok) return false;
	return (await res.json().catch(() => undefined)) === null;
}

export async function signOut(): Promise<void> {
	await post("/sign-out", {});
}

/**
 * True when a session exists. Replaces Directus's refresh call as the session probe. A held
 * session (see otherSessions) signs nobody in, so it counts as none.
 */
export async function hasSession(): Promise<boolean> {
	const res = await fetch(`${AUTH}/get-session`, { credentials: "include" });
	if (!res.ok) return false;
	const data = await res.json().catch(() => null);
	return Boolean(data?.session) && data.session.held !== true;
}

/**
 * A selectable active device, without bearer tokens, raw user agents or network addresses.
 */
export interface OtherDevice {
	id: string;
	browser: string | null;
	platform: string | null;
	lastActiveAt: string;
}

export interface OtherSessionsState {
	held: boolean;
	since: string | null;
	devices: OtherDevice[];
}

export async function otherSessions(): Promise<OtherSessionsState> {
	const res = await fetch(`${AUTH}/other-sessions`, {
		credentials: "include",
		headers: { "x-device-id": deviceId() },
	});
	if (!res.ok)
		throw new AuthError(
			"Could not load signed-in devices",
			"INTERNAL_SERVER_ERROR",
		);
	const data = await res.json();
	if (!Array.isArray(data?.devices))
		throw new AuthError(
			"Could not load signed-in devices",
			"INTERNAL_SERVER_ERROR",
		);
	return {
		devices: data.devices,
		held: data?.held === true,
		since: typeof data?.since === "string" ? data.since : null,
	};
}

/** Signs out one selected device and completes the held sign-in on this browser. */
export async function replaceOtherDevice(sessionId: string): Promise<void> {
	// A distinct endpoint prevents an older server from interpreting this as "replace all".
	await post("/other-sessions/replace-device", { sessionId });
}

export async function requestPasswordReset(email: string): Promise<void> {
	await post("/request-password-reset", {
		email,
		redirectTo: `${ADMIN_BASE_URL}/password-reset`,
	});
}

export async function resetPassword(
	token: string,
	newPassword: string,
): Promise<void> {
	await post("/reset-password", { newPassword, token });
}

/** Emails a fresh verification link; answers the same whether or not the address is known. */
export async function resendVerificationEmail(email: string): Promise<void> {
	await post("/send-verification-email", {
		callbackURL: `${ADMIN_BASE_URL}/verify-email`,
		email,
	});
}

export async function verifyEmail(token: string): Promise<void> {
	const res = await fetch(
		`${AUTH}/verify-email?token=${encodeURIComponent(token)}`,
		{
			credentials: "include",
			headers: { "x-device-id": deviceId() },
		},
	);
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		const code = typeof data?.code === "string" ? data.code : "INVALID_TOKEN";
		throw new AuthError(messageFor(code, data?.message), code);
	}
}
