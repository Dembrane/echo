import { expect, type Page, test } from "@playwright/test";

// ECHO-1052: the portal's recording frame (Talk › Verify), Verify deck and Now paused menu
// at phone width, and the portal editor's Verify and Explore sections at desktop width, in English and Dutch. E2E_SHOTS=<dir> also saves screenshots.
const shots = process.env.E2E_SHOTS;

async function answerApi(page: Page) {
	// Anything the seeded queries do not cover answers empty, as a fresh project would.
	await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
}

const open = async (page: Page, view: string, lang: string) => {
	await page.addInitScript((l) => {
		localStorage.setItem("dembrane-language", l);
	}, lang);
	await answerApi(page);
	await page.goto(`/e2e/verify-explore-harness.html?view=${view}&lang=${lang}`);
};

const noSideScroll = (page: Page) =>
	page.evaluate(
		() => document.documentElement.scrollWidth <= window.innerWidth,
	);

for (const lang of ["en-US", "nl-NL"]) {
	const nl = lang === "nl-NL";

	test(`portal states at 390px, ${lang}`, async ({ page }) => {
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await page.setViewportSize({ height: 844, width: 390 });
		const shot = async (name: string) => {
			if (shots)
				await page.screenshot({
					animations: "disabled",
					fullPage: true,
					path: `${shots}/portal-${lang}-${name}.png`,
				});
		};

		// The Lens rail holds Talk › Verify; without Verify there is one lens, so no rail.
		for (const [modes, lenses] of [
			["both", ["talk", "verify"]],
			["verify", ["talk", "verify"]],
			["explore", []],
			["none", []],
		] as const) {
			await open(page, `frame&modes=${modes}`, lang);
			const stop = page.getByTestId("portal-audio-stop-button");
			await expect(stop).toBeVisible();
			expect((await stop.boundingBox())?.height).toBe(48);
			const rail = page.getByTestId("portal-lens-rail");
			if (lenses.length === 0) await expect(rail).toHaveCount(0);
			else await expect(rail.getByRole("tab")).toHaveCount(lenses.length);
			for (const lens of lenses)
				await expect(page.getByTestId(`portal-lens-${lens}`)).toBeVisible();
			await shot(`frame-${modes}`);
			expect(await noSideScroll(page)).toBe(true);
		}

		// Talk: the deck opens on the host's first card; Next moves on, back reaches
		// Card 1 (how to record), and Check receipt opens the Verify deck.
		await open(page, "frame&modes=both", lang);
		const question = page.getByTestId("portal-talk-question");
		await expect(question).toHaveText(
			nl
				? "Wat gaat er goed in Lindenwijk?"
				: "What works well in Lindenwijk today?",
		);
		await expect(page.getByTestId("portal-talk-good-button")).toHaveCount(0);
		await page.getByTestId("portal-talk-next-button").click();
		await expect(question).toHaveText(
			nl
				? "Wat zou je morgen veranderen aan het Kastanjeplein?"
				: "What would you change on Kastanjeplein tomorrow?",
		);
		await page.getByTestId("portal-talk-previous-button").click();
		await page.getByTestId("portal-talk-previous-button").click();
		await expect(page.getByTestId("portal-talk-instructions")).toBeVisible();
		// The rail is progress only; the Dock holds Back and the pill, Next question.
		await expect(
			page.getByTestId("portal-talk-rail").getByRole("button"),
		).toHaveCount(0);
		await expect(page.getByTestId("portal-talk-previous-button")).toBeVisible();
		await expect(page.getByTestId("portal-talk-next-button")).toBeVisible();
		await shot("talk-card-1");
		await page.getByTestId("portal-lens-verify").click();
		await expect(page.getByTestId("portal-lens-verify")).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await expect(page.getByTestId("portal-receipt-card-title")).toBeVisible();
		await page.getByTestId("portal-lens-talk").click();
		await expect(page.getByTestId("portal-talk-question")).toBeVisible();

		// Name each step by type. The progress rail tracks position, including the opening card.
		await open(page, "frame&modes=both", lang);
		const kicker = page.getByTestId("portal-talk-kicker");
		for (const index of [1, 2, 3]) {
			await expect(page.getByTestId("portal-talk-count")).toHaveText(
				nl ? "Vraag van de gespreksleider" : "Host question",
			);
			await expect(
				page.getByTestId("portal-talk-rail").locator("[data-state]").nth(index),
			).toHaveAttribute("data-state", "current");
			await expect(kicker).toHaveAttribute("data-source", "starter");
			if (!nl) await expect(kicker).toHaveText("From your host");
			await page.getByTestId("portal-talk-next-button").click();
		}
		await expect(kicker).toHaveAttribute("data-source", "ai");
		await expect(
			page.getByTestId("portal-conversation-description"),
		).toHaveAttribute("data-source", "ai");
		if (!nl) await expect(kicker).toContainText("Generated");
		await shot("talk-ai-follow-up");
		await expect(page.getByTestId("portal-talk-next-button")).toHaveCount(0);
		await expect(
			page.getByTestId("portal-talk-check-receipt-button"),
		).toBeVisible();

		// Verify: the deck in the frame, one card at a time, opened on the summary.
		await open(page, "deck", lang);
		const summary = page.getByTestId("portal-receipt-card-summary");
		await expect(summary).toBeVisible();
		await expect(summary).toHaveAttribute("data-item", "summary");
		await page.waitForTimeout(300);
		await shot("deck");
		expect(await noSideScroll(page)).toBe(true);

		// The pause menu keeps all actions in one column, including longer translations.
		await open(page, "frame&modes=both", lang);
		await page.getByTestId("portal-audio-stop-button").click();
		const review = page.getByTestId("portal-audio-verify-button");
		await expect(review).toBeVisible();
		const actions = page
			.getByTestId("portal-audio-stop-modal")
			.getByRole("button")
			.filter({ hasText: /\S/ });
		await expect(actions).toHaveCount(4);
		const boxes = await actions.evaluateAll((buttons) =>
			buttons.map((button) => {
				const icon = button.querySelector("svg");
				return {
					height: button.offsetHeight,
					x: icon?.getBoundingClientRect().left,
				};
			}),
		);
		expect(
			boxes.every(({ height, x }) => height >= 48 && x !== undefined),
		).toBe(true);
		expect(new Set(boxes.map(({ x }) => x)).size).toBe(1);
		await page.waitForTimeout(300);
		await shot("stop-verify");
		await page.getByTestId("portal-audio-stop-resume-button").click();
		await expect(review).toBeHidden();
		// Without Verify: Keep talking, then Finish and see results.
		await open(page, "frame&modes=explore", lang);
		await page.getByTestId("portal-audio-stop-button").click();
		await expect(
			page.getByTestId("portal-audio-stop-finish-button"),
		).toBeVisible();
		await expect(page.getByTestId("portal-audio-verify-button")).toHaveCount(0);
		await page.waitForTimeout(300);
		await shot("stop-no-verify");

		await open(page, "reminder", lang);
		const check = page.getByTestId("portal-audio-verify-button");
		await expect(check).toBeVisible();
		await expect(
			page.getByTestId("portal-audio-verify-skip-button"),
		).toBeVisible();
		await expect(
			page.getByTestId("portal-audio-stop-resume-button"),
		).toBeVisible();
		if (!nl) await expect(check).toHaveText("Review what you shared");
		await page.waitForTimeout(300);
		await shot("reminder");

		expect(errors).toEqual([]);
	});

	test(`portal editor Verify and Explore at 1280px, ${lang}`, async ({
		page,
	}) => {
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await page.setViewportSize({ height: 900, width: 1280 });
		// The bare address opens the Verify page.
		await open(page, "editor", lang);
		await expect(page.getByTestId("portal-editor-page-verify")).toBeVisible();
		// Follow the same playlist steps as the host in the editor.
		await open(page, "editor&section=explore&option=description", lang);
		const explore = page.getByTestId("portal-editor-explore-step-3");
		await explore.getByRole("button", { expanded: false }).click();
		const rounds = page.getByTestId("portal-editor-rounds");
		await expect(rounds).toBeVisible();
		await expect(
			explore.getByTestId("portal-editor-cross-pollination-switch"),
		).toBeChecked();
		const phone = page.frameLocator("iframe");
		await expect(
			phone.getByTestId("portal-conversation-description"),
		).toHaveAttribute("data-source", "ai");
		await expect(phone.getByTestId("portal-talk-kicker")).toContainText(
			nl ? "Aanbevolen" : "Suggested",
		);
		// A built-in example must never be labelled as a generated result.
		await expect(phone.getByTestId("portal-talk-kicker")).not.toContainText(
			nl ? "Gegenereerd" : "Generated",
		);
		await rounds.selectOption("duration");
		const heights = await Promise.all(
			["rounds", "minutes", "timer-from"].map(async (id) => {
				const control = page.getByTestId(`portal-editor-${id}`);
				await expect(control).toBeVisible();
				return (await control.boundingBox())?.height;
			}),
		);
		expect(heights).toEqual([40, 40, 40]);
		await page
			.getByTestId("portal-editor-journey-verify")
			.getByRole("button", { expanded: false })
			.click();
		await page
			.getByTestId("portal-editor-review-summary")
			.getByRole("button", { expanded: false })
			.click();
		await expect(
			page.getByTestId("portal-editor-verify-topic-heard"),
		).toBeAttached();
		await expect(
			page.getByTestId("portal-editor-ask-email-checkbox"),
		).toHaveCount(0);
		if (shots) {
			const section = page.getByTestId("portal-editor-form");
			await section.screenshot({ path: `${shots}/editor-${lang}-full.png` });
		}
		expect(errors).toEqual([]);
	});

	test(`portal editor Talk cards at 1280px, ${lang}`, async ({ page }) => {
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await page.setViewportSize({ height: 900, width: 1280 });
		await open(page, "editor&section=explore&option=description", lang);
		const input = (i: number) =>
			page.getByTestId(`portal-editor-talk-card-input-${i}`);
		const question = page
			.frameLocator("iframe")
			.getByTestId("portal-talk-question");
		await expect(input(2)).toBeVisible();
		// The phone shows the first host question and follows each edit.
		await expect(question).toHaveText(await input(0).inputValue());
		await input(0).fill("Think of a place you love");
		await expect(
			page.getByTestId("portal-editor-talk-card-tip-0"),
		).toBeVisible();
		await expect(question).toHaveText("Think of a place you love");
		await input(0).fill("Which place do you love?");
		await expect(page.getByTestId("portal-editor-talk-card-tip-0")).toHaveCount(
			0,
		);
		// The preview follows the selected question to its new position.
		const second = await input(1).inputValue();
		await page.getByTestId("portal-editor-talk-card-down-0").click();
		await expect(input(0)).toHaveValue(second);
		await expect(input(1)).toHaveValue("Which place do you love?");
		await expect(question).toHaveText("Which place do you love?");
		await input(0).focus();
		await expect(question).toHaveText(second);
		await page.getByTestId("portal-editor-talk-card-up-1").click();
		await expect(question).toHaveText("Which place do you love?");
		// The existing follow-up is the fourth row. Move it between host questions.
		await expect(
			page.getByTestId("portal-editor-explore-step-3"),
		).toBeVisible();
		await page.getByTestId("portal-editor-talk-card-up-3").click();
		await expect(
			page.getByTestId("portal-editor-explore-step-2"),
		).toBeVisible();
		// Add a card, then remove it again.
		await page.getByTestId("portal-editor-add-step").click();
		await page.getByTestId("portal-editor-talk-card-add").click();
		await expect(input(4)).toBeVisible();
		await page.getByTestId("portal-editor-talk-card-remove-4").click();
		await expect(input(4)).toHaveCount(0);
		expect(errors).toEqual([]);
	});
}

// A card's buttons: Rewrite this, Edit and Skip or Leave out in the card's footer, above the
// Dock's rule; Back and Looks right or Keep in the Dock. Rewrite this and Edit share a line, as do
// Back and the pill, with no label cut off, on a phone in the languages with the longest
// words.
for (const lang of ["en-US", "nl-NL", "de-DE"]) {
	for (const width of [360, 390, 430]) {
		test(`compass row on one line at ${width}px, ${lang}`, async ({ page }) => {
			await page.setViewportSize({ height: 780, width });
			await open(page, "deck", lang);
			await expect(
				page.getByTestId("portal-receipt-card-summary"),
			).toBeVisible();
			const row = async (left: string, card: string) => {
				// Measure once the card has come in: its entrance moves every button.
				await page.evaluate(() =>
					Promise.allSettled(
						document
							.getAnimations()
							.filter(
								(a) =>
									a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY,
							)
							.map((a) => a.finished),
					),
				);
				for (const ids of [
					["portal-receipt-revise-button", "portal-receipt-edit-button"],
					["portal-receipt-undo-button", "portal-receipt-approve-button"],
					[left],
				]) {
					const tops: number[] = [];
					for (const id of ids) {
						const button = page.getByTestId(id);
						await expect(button).toBeVisible();
						const box = await button.boundingBox();
						expect(box?.height, id).toBeGreaterThanOrEqual(48);
						tops.push(box?.y ?? -1);
						const clipped = await button.evaluate((b) =>
							[b, ...b.querySelectorAll("*")].some(
								// A visually hidden label is a 1px box on purpose.
								(el) =>
									el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1,
							),
						);
						expect(clipped, `${id} is cut off`).toBe(false);
					}
					expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
				}
				const stage = await page.locator("[data-card-footer]").boundingBox();
				const dock = await page.locator("[data-portal-dock]").boundingBox();
				expect((stage?.y ?? 0) + (stage?.height ?? 0)).toBeLessThanOrEqual(
					dock?.y ?? 0,
				);
				expect(await noSideScroll(page)).toBe(true);
				if (shots)
					await page.screenshot({
						fullPage: true,
						path: `${shots}/portal-${lang}-compass-${card}-${width}.png`,
					});
			};
			await row("portal-receipt-skip-button", "summary");
			// On a popcorn, Leave out keeps its word on a phone, so it never reads as Back.
			await open(page, "deck&card=popcorn", lang);
			const leaveOut = page.getByTestId("portal-receipt-leave-out-button");
			await expect(leaveOut).toBeVisible();
			expect((await leaveOut.innerText()).trim()).not.toBe("");
			await row("portal-receipt-leave-out-button", "popcorn");
		});
	}
}

test("check the Popcorn definition and correct the type on a phone", async ({
	page,
}) => {
	await page.setViewportSize({ height: 740, width: 360 });
	await open(page, "deck&card=popcorn", "en-US");
	const help = page.getByTestId("portal-receipt-kind-info");
	await help.focus();
	await expect(page.getByTestId("portal-receipt-kind-info-tip")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(
		page.getByTestId("portal-receipt-kind-info-tip"),
	).not.toBeVisible();
	await page.getByTestId("portal-receipt-edit-button").click();
	const kind = page.getByTestId("portal-receipt-edit-kind");
	await kind.selectOption("decision");
	await expect(
		page
			.getByText("A choice someone explicitly made or agreed to.")
			.filter({ visible: true }),
	).toBeVisible();
	await kind.selectOption("idea");
	await expect(
		page
			.getByText("A suggestion that no one has committed to yet.")
			.filter({ visible: true }),
	).toBeVisible();
	await page
		.getByTestId("portal-receipt-edit-field")
		.fill("Try a weekend market");
	await expect(kind).toHaveValue("idea");
	await expect(page.getByText("Popcorn · Idea", { exact: true })).toBeVisible();
	if (shots)
		await page.screenshot({
			fullPage: true,
			path: `${shots}/portal-popcorn-type.png`,
		});
	expect(await noSideScroll(page)).toBe(true);
	await page.getByTestId("portal-receipt-save-button").click();
	await expect(kind).toHaveCount(0);
});
