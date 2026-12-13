import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Run the account harness with VITE_ACCOUNTS_FIXTURES=1. Never use a real session or API.
const organisation = "5f1a2b3c-0d4e-4f60-8a71-92b3c4d5e6f7";
const addresses = {
	admin: "robin@example-town.example",
	colleague: "sam@example-town.example",
	invitee: "noor@example-town.example",
};
type Actor = keyof typeof addresses;
type Options = {
	route: string;
	actor?: Actor;
	join?: "open" | "closed" | "accepted";
	crowded?: boolean;
	signedOut?: boolean;
};

async function open(
	page: Page,
	locale: string,
	{ route, actor = "admin", join, crowded = false, signedOut = false }: Options,
) {
	const name = actor;
	const user = {
		display_name: name,
		email: addresses[actor],
		emailVerified: true,
		id: actor,
		is_staff: false,
		name,
	};
	await page.unrouteAll({ behavior: "wait" });
	await page.route("**/*", async (r) => {
		const url = new URL(r.request().url());
		if (url.pathname.endsWith("/auth/get-session")) {
			return r.fulfill(
				signedOut
					? { body: "null", contentType: "application/json" }
					: {
							json: {
								session: {
									expiresAt: "2099-01-01T00:00:00.000Z",
									id: "synthetic",
									userId: actor,
								},
								user,
							},
						},
			);
		}
		if (url.pathname.endsWith("/v2/me"))
			return r.fulfill(signedOut ? { json: {}, status: 401 } : { json: user });
		if (url.pathname.endsWith("/v2/support/tickets"))
			return r.fulfill({ json: [] });
		if (
			url.origin ===
				new URL(test.info().project.use.baseURL as string).origin &&
			!url.pathname.startsWith("/api/")
		)
			return r.continue();
		return r.abort("blockedbyclient");
	});
	const params = new URLSearchParams({
		as: actor,
		path: `/${locale}/o/${organisation}/${route}`,
		room: crowded ? "crowded" : "typical",
		...(join && { join }),
	});
	await page.goto(`/e2e/account-harness.html?${params}`);
}

async function settle(page: Page) {
	await page.evaluate(async () => {
		// Mantine schedules its entrance transitions on the next animation frame.
		await document.fonts.ready;
		await new Promise((resolve) =>
			requestAnimationFrame(() => requestAnimationFrame(resolve)),
		);
		await Promise.allSettled(
			document
				.getAnimations()
				.filter(
					(a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY,
				)
				.map((a) => a.finished),
		);
	});
	await page.waitForFunction(() =>
		Array.from(
			document.querySelectorAll('[role="dialog"], [role="menu"]'),
		).every((el) => getComputedStyle(el).opacity === "1"),
	);
}

async function checkPage(page: Page) {
	await settle(page);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
	const { violations } = await new AxeBuilder({ page })
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
		.analyze();
	expect(
		violations.map((v) => ({
			nodes: v.nodes.map((n) => [n.target, n.failureSummary]),
			rule: v.id,
		})),
	).toEqual([]);
}

for (const [locale, width, height] of [
	["nl-NL", 320, 640],
	["en-US", 390, 844],
	["en-US", 1280, 900],
	["nl-NL", 1280, 900],
] as const) {
	test.describe(`${locale} at ${width}px`, () => {
		test.use({
			hasTouch: width < 600,
			locale,
			reducedMotion: "reduce",
			serviceWorkers: "block",
			viewport: { height, width },
		});
		test("joining takes confirmation, and changing labels never asks for signing authority", async ({
			page,
		}) => {
			await open(page, locale, {
				actor: "invitee",
				join: "open",
				route: "account/join",
			});
			await expect(page.getByTestId("invite-confirm")).toContainText(
				addresses.invitee,
			);
			await expect(page.getByTestId("room-scope")).toContainText("UTC");
			await expect(page.getByTestId("people-list")).toHaveCount(0);
			await checkPage(page);
			await page.getByTestId("invite-join").press("Enter");
			await page.getByTestId("first-visit-change").click();
			const label = page.getByTestId("label-it_security");
			await label.press("Space");
			await expect(label).toHaveAttribute("aria-pressed", "true");
			await page.getByTestId("first-visit-save").click();
			await expect(page.getByTestId("first-visit")).toHaveCount(0);
			const own = page
				.getByTestId("room-person")
				.filter({ hasText: addresses.invitee });
			await own.getByTestId("person-menu").press("Enter");
			await page.getByTestId("person-change").click();
			await expect(label).toHaveAttribute("aria-pressed", "true");
			await expect(page.getByTestId("sign-offer")).toHaveCount(0);
			await expect(page.getByTestId("person-email")).toHaveCount(0);
			await checkPage(page);
			await label.press("Space");
			await page.getByTestId("person-next").click();
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await open(page, locale, {
				actor: "invitee",
				join: "open",
				route: "account/join",
			});
			await expect(page.getByTestId("invite-accepted")).toBeVisible();
			await expect(page.getByTestId("invite-join")).toHaveCount(0);
		});

		test("a crowded signer list is reachable by keyboard and choosing a signer leaves the room unchanged", async ({
			page,
		}) => {
			await open(page, locale, { crowded: true, route: "tasks" });
			await page.getByTestId("action-who-signs").click();
			await expect(page.getByTestId("signer-choose-offer")).toBeVisible();
			await settle(page);
			await page.getByTestId("signer-choose-offer").press("Enter");
			const menu = page.getByRole("menu");
			await expect(menu).toBeVisible();
			await expect
				.poll(async () =>
					menu.evaluate((el) => el.getBoundingClientRect().bottom),
				)
				.toBeLessThanOrEqual(height);
			await expect(page.getByRole("menuitem").first()).toBeFocused();
			await page.keyboard.press("ArrowDown");
			await expect(page.getByRole("menuitem").nth(1)).toBeFocused();
			await checkPage(page);
			await page.getByTestId("signer-new").click();
			const email = "terry-new@example.test";
			await page.getByTestId("person-email").fill(email);
			await page.getByTestId("person-name").fill("Terry Example");
			await page.getByTestId("person-next").click();
			await page.getByTestId("person-job").fill("Director");
			await page.getByTestId("person-next").click();
			await expect(page.getByTestId("signer-row-offer")).toContainText(email);
			await page.getByTestId("who-signs-next").click();
			await expect(page.getByTestId("who-signs-review")).toContainText(email);
			await page.getByTestId("dpia-no").check();
			await page.getByTestId("who-signs-next").click();
			await expect(page.getByTestId("who-signs-done")).toBeVisible();
			await open(page, locale, { crowded: true, route: "overview" });
			await expect(page.getByTestId("people-list")).toBeVisible();
			await expect(page.getByTestId("people-list")).not.toContainText(email);
		});

		test("sharing and then removing someone preserves the separate signing request", async ({
			page,
		}) => {
			await open(page, locale, { route: "overview" });
			const info = page.getByTestId("room-access-info");
			await info.press("Enter");
			await expect(info).toHaveAttribute("aria-expanded", "true");
			await expect(page.getByTestId("room-access-text")).toBeVisible();
			await page.getByTestId("room-add").click();
			const email = "alexandria.very-long-family-name@example.test";
			await page.getByTestId("person-email").fill(email);
			await page.getByTestId("person-name").fill("Alexandria Example");
			await page.getByTestId("person-next").click();
			await page.getByTestId("sign-offer").click();
			await page.getByTestId("person-job").fill("Director");
			await page.getByTestId("person-next").click();
			await expect(page.getByTestId("person-review")).toContainText(email);
			await expect(page.getByTestId("person-workspaces")).toContainText("2");
			await checkPage(page);
			await page.getByTestId("person-next").click();
			await page.getByTestId("person-done").click();
			const person = page.getByTestId("room-person").filter({ hasText: email });
			await person.getByTestId("person-menu").click();
			await page.getByTestId("person-remove").click();
			await expect(page.getByTestId("remove-signing")).toContainText(
				locale === "nl-NL" ? /offerte/i : /offer/i,
			);
			await checkPage(page);
			await page
				.getByRole("dialog")
				.getByRole("button", { name: /Alexandria/ })
				.click();
			await expect(person).toHaveCount(0);
			await open(page, locale, { route: "tasks" });
			await page.getByTestId("action-who-signs").click();
			await expect(page.getByTestId("signer-row-offer")).toContainText(email);
		});

		test("Share names the whole room and offers the selected document only", async ({
			page,
		}) => {
			await open(page, locale, { route: "documents" });
			const share = page.getByTestId("doc-offer").getByTestId("doc-share");
			await expect(share).toHaveAccessibleName(
				locale === "nl-NL" ? "Dataroom delen" : "Share the data room",
			);
			await share.press("Enter");
			await page.getByTestId("person-email").fill("signer@example.test");
			await page.getByTestId("person-name").fill("Signer Example");
			await page.getByTestId("person-next").click();
			await expect(page.getByTestId("sign-offer")).toHaveAccessibleDescription(
				/DMB-DEMO-1/,
			);
			await expect(page.getByTestId("sign-dpa")).toHaveCount(0);
			await checkPage(page);
			await page.getByTestId("person-next").click();
			await expect(page.getByTestId("person-review")).toContainText(
				locale === "nl-NL" ? "ondertekende exemplaren" : "signed copies",
			);
		});

		test("an invitation cannot be used from the wrong account or after it closes", async ({
			page,
		}) => {
			await open(page, locale, {
				actor: "admin",
				join: "open",
				route: "account/join",
			});
			await expect(page.getByTestId("invite-not-you")).toBeVisible();
			await expect(page.getByTestId("invite-switch-account")).toBeVisible();
			await expect(page.getByTestId("invite-join")).toHaveCount(0);
			await checkPage(page);
			await open(page, locale, {
				actor: "admin",
				route: `account/documents/0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b/sign?invite=${"a".repeat(32)}`,
			});
			await expect(page.getByTestId("invite-gone")).toBeVisible();
			await expect(page.getByTestId("doc-share")).toHaveCount(0);
			await checkPage(page);
		});

		test("a closed room invitation shows no address or login form", async ({
			page,
		}) => {
			await open(page, locale, {
				actor: "invitee",
				join: "closed",
				route: "account/join",
				signedOut: true,
			});
			await expect(page.getByTestId("invite-closed")).toBeVisible();
			await expect(page.locator("body")).not.toContainText(addresses.invitee);
			await expect(page.getByTestId("invite-send-code")).toHaveCount(0);
			await checkPage(page);
		});

		test("on day 15 the demo offer can still be read but cannot be assigned or signed", async ({
			page,
		}) => {
			const start = Date.UTC(2026, 8, 28, 12);
			await page.clock.setFixedTime(start);
			await open(page, locale, { route: "documents" });
			const offer = page.getByTestId("doc-offer");
			await expect(offer.getByTestId("doc-sign")).toBeVisible();
			await page.clock.setFixedTime(start + 15 * 86400000);
			await open(page, locale, { route: "tasks" });
			await expect(page.getByTestId("expired-offer")).toContainText(
				locale === "nl-NL" ? "Vraag dembrane" : "Ask dembrane",
			);
			await expect(page.getByTestId("action-who-signs")).toHaveCount(0);
			await expect(page.getByTestId("action-sign")).toHaveCount(0);
			await checkPage(page);
			await open(page, locale, { route: "documents" });
			await expect(offer).toContainText(
				locale === "nl-NL" ? "Verlopen" : "Expired",
			);
			await offer.getByTestId("doc-read").click();
			await expect(page.getByTestId("sign-reading")).toContainText(
				locale === "nl-NL" ? "Vraag dembrane" : "Ask dembrane",
			);
			await expect(page.getByTestId("sign-start")).toHaveCount(0);
			await expect(page.getByTestId("sign-reassign")).toHaveCount(0);
			await checkPage(page);
		});

		test("a room member sees read-only tasks and the way to their documents", async ({
			page,
		}) => {
			await open(page, locale, { actor: "colleague", route: "tasks" });
			await expect(page.getByTestId("room-task")).toHaveCount(2);
			await expect(
				page.getByTestId("room-tasks").getByRole("button"),
			).toHaveCount(0);
			await expect(page.getByTestId("room-tasks")).not.toContainText(
				"2026-0421",
			);
			await checkPage(page);
			await page.getByTestId("room-documents").click();
			await expect(page.getByTestId("doc-offer")).toBeVisible();
			await expect(page.getByTestId("doc-sign")).toHaveCount(0);
			await expect(page.getByTestId("doc-invoice")).toHaveCount(0);
			await page.getByTestId("doc-read").first().click();
			await expect(page.getByTestId("sign-reading")).toBeVisible();
			await checkPage(page);
		});
	});
}
