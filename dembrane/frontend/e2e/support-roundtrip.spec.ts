import { type Browser, expect, type Page, test } from "@playwright/test";

// One support ticket end to end through the real UI and API: a customer raises it, staff reply, and the
// customer sees the reply and the unread badge, which opening the ticket clears.
//
// Needs the dashboard (E2E_BASE_URL, default :5173) on a running API with a migrated database, a customer
// login (E2E_SUPPORT_CUSTOMER_EMAIL, E2E_SUPPORT_CUSTOMER_PASSWORD) and a staff login
// (E2E_SUPPORT_STAFF_EMAIL, E2E_SUPPORT_STAFF_PASSWORD). Skips without them. Not a PR gate.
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
	return page;
}

// The sidebar's Support count in the full sidebar, or the Help mark's name in the collapsed one.
const unreadBadge = (page: Page) =>
	page.getByRole("button", {
		name: /^Support\s*1$|^Help, 1 unread reply$/,
	});

test("a customer's ticket gets a staff reply the customer sees, with the unread badge until opened", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const stamp = Date.now();
	const subject = `E2E round trip ${stamp}`;
	const answer = `E2E staff reply ${stamp}`;

	const anna = await signedIn(browser, customer);
	await anna.goto("/support");
	await anna.getByLabel("Subject").fill(subject);
	await anna.getByLabel("Details").fill("Raised by the support e2e spec.");
	await anna.locator("label", { hasText: "A question" }).click();
	await anna.getByTestId("support-ask-send").click();
	const row = anna
		.getByTestId("support-ticket-row")
		.filter({ hasText: subject });
	await expect(row).toBeVisible({ timeout: 15_000 });
	const ticketId = (await row.getAttribute("href"))?.split("/").at(-1);
	expect(ticketId).toBeTruthy();

	const desk = await signedIn(browser, staff);
	await desk.goto(`/admin/support/${ticketId}`);
	await expect(desk.getByRole("heading", { name: subject })).toBeVisible({
		timeout: 15_000,
	});
	// Stay on this ticket after replying, to see the reply land.
	await desk
		.getByRole("checkbox", { name: "Then open the next ticket" })
		.uncheck();
	await desk.getByRole("textbox", { name: "Message" }).fill(answer);
	await desk.getByRole("button", { name: "Reply", exact: true }).click();
	await expect(desk.getByText(answer)).toBeVisible({ timeout: 15_000 });

	// Back on Support the customer finds the row marked and the badge lit.
	await anna.goto("/support");
	await expect(unreadBadge(anna)).toBeVisible({ timeout: 15_000 });
	await expect(row.getByTestId("support-unread")).toBeVisible();
	await row.click();
	await expect(
		anna.getByTestId("support-body").filter({ hasText: answer }),
	).toBeVisible();
	// Opening it reads it: the badge goes out, and the row's mark with it.
	await expect(unreadBadge(anna)).toHaveCount(0, { timeout: 15_000 });
	await anna.getByTestId("support-back").click();
	await expect(row).toBeVisible();
	await expect(row.getByTestId("support-unread")).toHaveCount(0, {
		timeout: 15_000,
	});
});
