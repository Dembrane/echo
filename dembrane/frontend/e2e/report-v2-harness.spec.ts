import { expect, type Page, test } from "@playwright/test";

// Report v2 harness walkthrough across desktop (1280px) and mobile (390px) viewports
// for both the front-door and large fixtures.
// Set E2E_SHOTS=<dir> to save screenshots of every view and key chapter.
const shots = process.env.E2E_SHOTS;

const FIXTURES = ["front-door", "large"] as const;

const VIEWPORTS = [
	{ height: 800, name: "desktop", width: 1280 },
	{ height: 844, name: "mobile", width: 390 },
] as const;

async function openMobileMenuIfNeeded(page: Page, width: number) {
	if (width <= 760) {
		const trigger = page.getByTestId("report-v2-mobile-menu");
		const expanded = await trigger.getAttribute("aria-expanded");
		if (expanded !== "true") {
			await trigger.click();
		}
		// The menu opens with a transition: wait until its view buttons are shown.
		await page
			.locator('[data-testid^="report-v2-layout-"]:visible')
			.first()
			.waitFor();
	}
}

async function closeMobileMenuIfOpen(page: Page, width: number) {
	if (width <= 760) {
		const trigger = page.getByTestId("report-v2-mobile-menu");
		const expanded = await trigger.getAttribute("aria-expanded");
		if (expanded === "true") {
			await trigger.click();
		}
	}
}

test("a cold report loads the translated menu on a phone", async ({ page }) => {
	await page.setViewportSize({ height: 780, width: 375 });
	await page.goto(
		"/e2e/report-v2-harness.html?data=tiny&view=public&lang=de-DE",
	);
	const menu = page.getByTestId("report-v2-mobile-menu");
	await expect(menu).toBeVisible();
	await expect(menu).toHaveText("Menü");
	await expect(page.getByTestId("report-v2-cover")).toContainText(
		"3 Gespräche",
	);
});

test("the phone menu keeps the top row and Escape only closes the menu", async ({
	page,
}) => {
	await page.setViewportSize({ height: 640, width: 320 });
	await page.goto(
		"/e2e/report-v2-harness.html?data=front-door&view=public#node=01.1",
	);
	const menu = page.getByTestId("report-v2-mobile-menu");
	const point = page.getByTestId("report-v2-popcorn-rail");
	await expect(point).toBeVisible();
	await expect(menu).toBeVisible();
	await page.evaluate(() => document.fonts.ready);
	const logo = await page.getByTestId("report-v2-brand").boundingBox();
	const button = await menu.boundingBox();
	if (!logo || !button) throw new Error("Missing report header");
	expect(
		Math.abs(logo.y + logo.height / 2 - button.y - button.height / 2),
	).toBeLessThan(2);
	expect(button.x).toBeGreaterThan(logo.x + logo.width);
	expect(button.x + button.width).toBeGreaterThanOrEqual(304);
	await menu.click();
	await expect(
		page.getByRole("dialog").getByRole("button", { exact: true, name: "Map" }),
	).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(menu).toHaveAttribute("aria-expanded", "false");
	await expect(menu).toBeFocused();
	await expect(point).toBeVisible();
	await page.getByTestId("report-v2-rail-back").click();
	const cover = page.getByTestId("report-v2-cover");
	await expect(cover).toHaveAttribute("data-active", "true");
	await expect(cover.getByRole("heading", { level: 1 })).toHaveText(
		"Where could collective intelligence actually help you?",
	);
	// Public counts reflect the contributions that are still visible.
	await expect(cover).toContainText(
		"12 conversations · 37 Popcorns · 3 themes",
	);
	await expect(cover).toContainText(
		"Participants verified all 37 key points and 11 of 12 summaries.",
	);
	expect(await cover.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
		true,
	);
});

test("a link to the original opening chapter lands below the cover after fonts load", async ({
	page,
}) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await page.goto(
		"/e2e/report-v2-harness.html?data=front-door&view=host&chapter=0",
	);
	const intro = page.getByTestId("report-v2-chapter-intro");
	await expect(intro).toHaveAttribute("data-active", "true");
	await page.evaluate(() => document.fonts.ready);
	await expect
		.poll(() =>
			intro.evaluate((el) => {
				const rail = el.parentElement;
				if (!rail) throw new Error("Missing story rail");
				return Math.abs(
					rail.getBoundingClientRect().top - el.getBoundingClientRect().top,
				);
			}),
		)
		.toBeLessThan(1);
	await page.getByTestId("report-v2-chapter-prev").click();
	await expect(page.getByTestId("report-v2-cover")).toBeInViewport({
		ratio: 1,
	});
});

for (const fixture of FIXTURES) {
	for (const vp of VIEWPORTS) {
		test(`report v2 ${fixture} at ${vp.width}px (${vp.name})`, async ({
			page,
		}) => {
			const errors: string[] = [];
			page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
			page.on("console", (msg) => {
				if (msg.type() === "error") {
					errors.push(`console.error: ${msg.text()}`);
				}
			});

			await page.setViewportSize({ height: vp.height, width: vp.width });
			await page.goto(`/e2e/report-v2-harness.html?data=${fixture}&view=host`);
			await expect(page.getByTestId("report-v2-root")).toBeVisible();
			await expect(page.locator("canvas")).toBeVisible();
			await expect(page.getByTestId("report-v2-brand")).toBeVisible();
			await expect(page.getByTestId("report-v2-mobile-menu")).toHaveText(
				"Menu",
			);

			const shot = async (name: string) => {
				if (!shots) return;
				// Let the view morph and camera tween settle before the screenshot.
				await page.waitForTimeout(1600);
				await page.screenshot({
					path: `${shots}/${fixture}-${vp.name}-${name}.png`,
				});
			};

			// 1. Step through every chapter (covers tree with edge highlights, bridges, spotlights, explored stages).
			const counter = page.getByTestId("report-v2-chapter-counter");
			await expect(counter).toBeVisible();
			const initialCounter = (await counter.textContent()) ?? "";
			const totalMatch = /\/\s*(\d+)/.exec(initialCounter);
			const totalChapters = totalMatch ? Number(totalMatch[1]) : 1;
			expect(totalChapters).toBeGreaterThan(1);

			const cover = page.getByTestId("report-v2-cover");
			await expect(cover).toHaveAttribute("data-active", "true");
			await expect(cover.getByRole("heading", { level: 1 })).toBeInViewport({
				ratio: 1,
			});
			await expect(cover).toContainText(
				"This report was made using language models.",
			);
			await expect(cover).not.toContainText("AI");
			if (fixture === "front-door") {
				await expect(cover).toContainText(
					"Participants verified 37 of 42 key points and 11 of 12 summaries.",
				);
			}
			await expect(page.getByTestId("report-v2-chapter-prev")).toBeDisabled();
			await shot("chapter-01");
			for (let i = 1; i < totalChapters; i += 1) {
				await page.getByTestId("report-v2-chapter-next").click();
				await expect(counter).toHaveText(`${i + 1} / ${totalChapters}`);
				if (i === 1) {
					await expect(
						page.getByTestId("report-v2-chapter-intro"),
					).toHaveAttribute("data-active", "true");
					await shot("chapter-02-intro");
				}
				if (i === 2) {
					await expect(
						page.getByTestId("report-v2-chapter-hub"),
					).toHaveAttribute("data-active", "true");
					await shot("chapter-03-hub-edges");
				}
			}
			await shot(`chapter-${String(totalChapters).padStart(2, "0")}-finale`);

			// 2. Open every view in the top bar and screenshot each view.
			await openMobileMenuIfNeeded(page, vp.width);
			const viewButtons = page.locator(
				'[data-testid^="report-v2-layout-"]:visible',
			);
			const viewCount = await viewButtons.count();
			expect(viewCount).toBeGreaterThanOrEqual(4);

			const viewTestIds: string[] = [];
			for (let i = 0; i < viewCount; i += 1) {
				const id = await viewButtons.nth(i).getAttribute("data-testid");
				if (id) viewTestIds.push(id);
			}
			await closeMobileMenuIfOpen(page, vp.width);

			for (const testId of viewTestIds) {
				await openMobileMenuIfNeeded(page, vp.width);
				const btn = page.locator(`[data-testid="${testId}"]:visible`).first();
				await btn.scrollIntoViewIfNeeded();
				await btn.click();
				if (vp.width > 760) {
					await expect(btn).toHaveAttribute("aria-pressed", "true");
				}
				const viewKey = testId.replace("report-v2-layout-", "");
				await shot(`view-${viewKey}`);
			}

			// 3. Open one Popcorn from a theme rail.
			await openMobileMenuIfNeeded(page, vp.width);
			await page
				.locator('[data-testid="report-v2-layout-mst"]:visible')
				.first()
				.click();

			const themeCards = page.locator('[data-testid^="report-v2-theme-card-"]');
			await expect(themeCards.first()).toBeVisible();
			await themeCards.first().click();
			await expect(page.getByTestId("report-v2-theme-rail")).toBeVisible();

			const themePopcornButtons = page.locator(
				'[data-testid="report-v2-theme-rail"] button[type="button"]',
			);
			const candidateCount = Math.min(await themePopcornButtons.count(), 12);
			let openedPopcorn = false;

			for (let i = 0; i < candidateCount; i += 1) {
				const btn = themePopcornButtons.nth(i);
				const role = await btn.getAttribute("role");
				if (role === "tab") continue;
				await btn.click();
				await expect(page.getByTestId("report-v2-popcorn-rail")).toBeVisible();
				await shot("popcorn");
				openedPopcorn = true;
				break;
			}

			expect(openedPopcorn).toBe(true);
			expect(errors).toEqual([]);
		});
	}
}

test("report v2 public view omits quotes", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
	page.on("console", (msg) => {
		if (msg.type() === "error") {
			errors.push(`console.error: ${msg.text()}`);
		}
	});

	await page.setViewportSize({ height: 800, width: 1280 });
	await page.goto(
		"/e2e/report-v2-harness.html?data=front-door&view=public#node=01.1",
	);
	await expect(page.getByTestId("report-v2-root")).toBeVisible();
	await expect(page.getByTestId("report-v2-popcorn-rail")).toBeVisible();
	await expect(page.getByTestId("report-v2-popcorn-quote")).toHaveCount(0);
	expect(errors).toEqual([]);
});
