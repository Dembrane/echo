import { type Browser, expect, type Page, test } from "@playwright/test";

// One support ticket end to end through the real UI and API: a customer raises it, staff reply, and the
// customer sees the reply and the unread badge, which opening the ticket clears.
//
// Needs the dashboard (E2E_BASE_URL, default :5173) on a running API with a migrated database, a customer
// login (E2E_SUPPORT_CUSTOMER_EMAIL, E2E_SUPPORT_CUSTOMER_PASSWORD) and a staff login
// (E2E_SUPPORT_STAFF_EMAIL, E2E_SUPPORT_STAFF_PASSWORD). Skips without them.
//
// A pull request gates on it: 22-e2e-support in .github/workflows/platform.yml brings the whole stack up
// with .github/scripts/e2e-support.sh and runs this file. The same script runs it locally, and the release
// runbook runs it against staging, where the logins already hold tickets. So nothing here assumes a clean
// account: the unread count is read before the reply and expected to rise by one, not to be one.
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

// Each person in their own browser context, so their sessions never mix.
async function signedIn(
	browser: Browser,
	who: { email: string; password: string },
): Promise<Page> {
	const page = await (await browser.newContext()).newPage();
	await page.goto("/login");
	await page.getByTestId("auth-login-email-input").fill(who.email);
	await page.getByTestId("auth-login-password-input").fill(who.password);
	await page.getByTestId("auth-login-submit-button").click();
	const inApp = /\/(o|onboarding|w)\b/;
	const chooser = page.getByRole("heading", {
		name: "Choose a device to sign out",
	});
	await Promise.race([
		page.waitForURL(inApp, { timeout: 20_000 }).catch(() => {}),
		chooser.waitFor({ timeout: 20_000 }).catch(() => {}),
	]);
	// A test login gathers sessions run after run: past the device limit, free the last one listed.
	if (await chooser.isVisible()) {
		await page.getByRole("radio").last().check();
		await page.getByTestId("auth-login-elsewhere-confirm").click();
	}
	await page.waitForURL(inApp, { timeout: 20_000 });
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
}) => {
	test.setTimeout(120_000);
	const stamp = Date.now();
	const subject = `E2E round trip ${stamp}`;
	const answer = `E2E staff reply ${stamp}`;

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

	const desk = await signedIn(browser, staff);
	await desk.goto(`/admin/support/${ticketId}`);
	await expect(desk.getByRole("heading", { name: subject })).toBeVisible({
		timeout: 15_000,
	});
	// Stay on this ticket after replying, to see the reply land.
	// By keyboard: a local dev toolbar can sit over the box and catch a click.
	const openNext = desk.getByRole("checkbox", {
		name: "Then open the next ticket",
	});
	if (await openNext.isChecked()) {
		await openNext.focus();
		await openNext.press("Space");
	}
	await expect(openNext).not.toBeChecked();
	await desk.getByRole("textbox", { name: "Message" }).fill(answer);
	await desk.getByRole("button", { name: "Reply", exact: true }).click();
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
