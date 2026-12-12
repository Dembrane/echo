import { createHmac } from "node:crypto";
import {
	type APIRequestContext,
	type Browser,
	expect,
	type Page,
	test,
} from "@playwright/test";

// One support ticket end to end through the real UI and API: a customer raises it, staff reply, and the
// customer sees the reply and the unread badge, which opening the ticket clears.
//
// Needs the dashboard (E2E_BASE_URL, default :5173) on a running API with a migrated database, a customer
// login (E2E_SUPPORT_CUSTOMER_EMAIL, E2E_SUPPORT_CUSTOMER_PASSWORD) and a staff login
// (E2E_SUPPORT_STAFF_EMAIL, E2E_SUPPORT_STAFF_PASSWORD). Skips without them.
//
// The local CI stack creates a disposable staff account and enrols its
// authenticator through the settings API. For a staging run, use --headed
// and enter the dedicated staff account's current code in the login form.
// Keep passwords, session cookies and authenticator enrolment out of traces.
test.use({ screenshot: "off", trace: "off", video: "off" });

const customer = {
	email: process.env.E2E_SUPPORT_CUSTOMER_EMAIL ?? "",
	password: process.env.E2E_SUPPORT_CUSTOMER_PASSWORD ?? "",
};
const staff = {
	email: process.env.E2E_SUPPORT_STAFF_EMAIL ?? "",
	password: process.env.E2E_SUPPORT_STAFF_PASSWORD ?? "",
};

test.skip(
	!customer.email || !customer.password || !staff.email || !staff.password,
	"set E2E_SUPPORT_CUSTOMER_EMAIL/_PASSWORD and E2E_SUPPORT_STAFF_EMAIL/_PASSWORD",
);

/** RFC 6238 code for a base32 secret, as an authenticator app computes it. */
function totp(base32: string, at = Date.now()): string {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
	let bits = "";
	for (const ch of base32.replace(/=+$/, "").toUpperCase())
		bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
	const key = Buffer.from(
		bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? [],
	);
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
	const h = createHmac("sha1", key).update(counter).digest();
	const offset = (h[h.length - 1] as number) & 0xf;
	return String((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(
		6,
		"0",
	);
}

/** Enrol only the new account on the throwaway stack started by e2e-support.sh. */
async function enrolDisposableStaff(
	api: APIRequestContext,
	baseURL: string | undefined,
) {
	if (process.env.E2E_SUPPORT_ENROL_STAFF !== "1") return;
	if (
		!baseURL ||
		!/^http:\/\/localhost:\d+$/.test(baseURL) ||
		!/^echo_e2e_[a-z0-9_]+$/.test(process.env.E2E_DB_NAME ?? "")
	)
		throw new Error(
			"Authenticator enrolment requires the disposable support stack",
		);
	const post = async (path: string, data: Record<string, string>) => {
		const response = await api.post(`/api${path}`, {
			data,
			headers: { origin: baseURL },
			maxRedirects: 0,
		});
		expect(response.status(), path).toBeGreaterThanOrEqual(200);
		expect(response.status(), path).toBeLessThan(300);
		return response;
	};
	await post("/auth/sign-in/email", staff);
	// A password sign-in must not acquire even the one grant on this account.
	const profile = await api.get("/api/v2/me");
	expect(await profile.json()).toMatchObject({
		is_staff: false,
		staff_needs_second_factor: true,
		staff_policies: [],
	});
	expect((await api.get("/api/v2/admin/support/tickets")).status()).toBe(403);
	const setup = await post("/user-settings/tfa/generate", {
		password: staff.password,
	});
	const { secret } = (await setup.json()) as { secret: string };
	await post("/user-settings/tfa/enable", { otp: totp(secret), secret });
	expect((await api.get("/api/v2/admin/support/tickets")).status()).toBe(403);
	await post("/auth/sign-out", {});
	return secret;
}

// Each person in their own browser context, so their sessions never mix.
async function signedIn(
	browser: Browser,
	who: { email: string; password: string },
	secret?: string,
): Promise<Page> {
	const page = await (await browser.newContext()).newPage();
	await page.goto("/login");
	await page.getByTestId("auth-login-email-input").fill(who.email);
	await page.getByTestId("auth-login-password-input").fill(who.password);
	await page.getByTestId("auth-login-submit-button").click();
	if (who === staff) {
		await expect(
			page.getByText("Authenticator code", { exact: true }),
		).toBeVisible();
		if (secret) {
			await page.locator('input[autocomplete="one-time-code"]').first().focus();
			await page.keyboard.type(totp(secret));
		}
	}
	const inApp = /\/(o|onboarding|w)\b/;
	const chooser = page.getByRole("heading", {
		name: "Choose a device to sign out",
	});
	const timeout = who === staff && !secret ? 60_000 : 20_000;
	await Promise.race([
		page.waitForURL(inApp, { timeout }).catch(() => {}),
		chooser.waitFor({ timeout }).catch(() => {}),
	]);
	// A test login gathers sessions run after run: past the device limit, free the last one listed.
	if (await chooser.isVisible()) {
		await page.getByRole("radio").last().check();
		await page.getByTestId("auth-login-elsewhere-confirm").click();
	}
	await page.waitForURL(inApp, { timeout });
	// An account that has not seen the newest release notes gets the "What's new" dialog over every
	// page, and its overlay swallows the clicks below. Closing it records the release as seen.
	const whatsNew = page.getByRole("dialog", { name: "What's new" });
	await whatsNew.waitFor({ timeout: 10_000 }).catch(() => {});
	if (await whatsNew.isVisible()) {
		await whatsNew.getByRole("button", { name: "Got it" }).click();
		await expect(whatsNew).toHaveCount(0);
	}
	return page;
}

// The sidebar's Support entry: the button with its count badge in the full sidebar, or the Help mark in
// the collapsed one, whose name carries the count.
const supportNav = (page: Page) =>
	page.getByRole("button", { name: /^Support\b|^Help\b/ }).first();

// How many unread replies the sidebar shows: the only number in that entry, 0 when it shows none.
// Read before the reply and after, so a ticket left unread by an earlier run cannot decide the test.
async function unreadShown(page: Page): Promise<number> {
	const text = await supportNav(page)
		.textContent()
		.catch(() => "");
	return Number(text?.match(/\d+/)?.[0] ?? 0);
}

test("a customer's ticket gets a staff reply the customer sees, with the unread badge until opened", async ({
	browser,
	request,
	baseURL,
}) => {
	test.setTimeout(180_000);
	const secret = await enrolDisposableStaff(request, baseURL);
	const stamp = Date.now();
	const subject = `E2E round trip ${stamp}`;
	const answer = `E2E staff reply ${stamp}`;
	const note = `E2E internal note ${stamp}`;

	const anna = await signedIn(browser, customer);
	// New ticket is a page of its own, registered before :ticketId.
	await anna.goto("/support/new");
	await anna.getByLabel("Subject").fill(subject);
	await anna.getByLabel("Details").fill("Raised by the support e2e spec.");
	await anna.locator("label", { hasText: "A question" }).click();
	await anna.getByTestId("support-ask-send").click();
	// Sending opens the ticket's own page: its address names the ticket, whatever
	// tab the list would open on for an account that has run this before.
	await expect(anna.getByRole("heading", { name: subject })).toBeVisible({
		timeout: 15_000,
	});
	const ticketId = new URL(anna.url()).pathname.split("/").at(-1);
	expect(ticketId).toMatch(/^[0-9a-f-]{36}$/);
	const row = anna
		.getByTestId("support-ticket-row")
		.filter({ hasText: subject });
	// Whatever this account already carries. The reply must add exactly one to it.
	const unreadBefore = await unreadShown(anna);

	const desk = await signedIn(browser, staff, secret);
	if (secret) {
		const me = await desk.request.get("/api/v2/me");
		expect(await me.json()).toMatchObject({
			is_staff: true,
			staff_policies: ["staff:support"],
			staff_read_only: [],
		});
		expect(
			(await desk.request.get("/api/v2/admin/billing-overview")).status(),
		).toBe(403);
	}
	await desk.goto(`/staff/support/${ticketId}`);
	await expect(desk.getByRole("heading", { name: subject })).toBeVisible({
		timeout: 15_000,
	});
	// Verify the server response too. A note hidden only in the customer's UI
	// would still be available to anyone using that signed-in browser.
	await desk.getByRole("tab", { name: "Internal note" }).click();
	const composer = desk.getByRole("textbox", { name: "Message" });
	await composer.fill(note);
	await desk
		.getByRole("button", { exact: true, name: "Add internal note" })
		.click();
	await expect(desk.getByText(note, { exact: true })).toBeVisible();
	const customerCopy = await anna.request.get(
		`/api/v2/support/tickets/${ticketId}`,
	);
	expect(customerCopy.status()).toBe(200);
	const body = await customerCopy.text();
	expect(body.includes(subject)).toBe(true);
	expect(body.includes(note)).toBe(false);
	expect(body.includes("internal_note")).toBe(false);
	await desk.getByRole("tab", { exact: true, name: "Reply" }).click();
	await composer.fill(answer);
	await desk.getByRole("button", { exact: true, name: "Reply" }).click();
	await expect(desk.getByText(answer)).toBeVisible({ timeout: 15_000 });

	// Back on Support the customer finds the row marked and one more on the badge.
	await anna.goto("/support");
	await expect
		.poll(() => unreadShown(anna), { timeout: 15_000 })
		.toBe(unreadBefore + 1);
	await expect(row.getByTestId("support-unread")).toBeVisible();
	await row.click();
	await expect(
		anna.getByTestId("support-body").filter({ hasText: answer }),
	).toBeVisible();
	await expect(anna.getByText(note, { exact: true })).toHaveCount(0);
	// Opening it reads it: the badge drops back, and the row's mark goes with it.
	await expect
		.poll(() => unreadShown(anna), { timeout: 15_000 })
		.toBe(unreadBefore);
	await anna.getByTestId("support-back").click();
	await expect(row).toBeVisible();
	await expect(row.getByTestId("support-unread")).toHaveCount(0, {
		timeout: 15_000,
	});
});
