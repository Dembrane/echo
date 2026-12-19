import { expect, type Page, test } from "@playwright/test";

// ECHO-1052: the portal's recording frame (Agenda, Talk and Verify), Verify deck and Now paused menu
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

		// Agenda and Talk are available during recording.
		for (const [modes, lenses] of [
			["both", ["agenda", "talk", "verify"]],
			["verify", ["agenda", "talk", "verify"]],
			["explore", ["agenda", "talk"]],
			["none", ["agenda", "talk"]],
		] as const) {
			await open(page, `frame&modes=${modes}`, lang);
			const stop = page.getByTestId("portal-audio-stop-button");
			await expect(stop).toBeVisible();
			expect((await stop.boundingBox())?.height).toBe(36);
			await expect(stop).toHaveCSS("font-size", "16px");
			const rail = page.getByTestId("portal-lens-rail");
			await expect(rail.getByRole("tab")).toHaveCount(lenses.length);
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
		await page.getByTestId("portal-lens-agenda").click();
		await expect(
			page.getByTestId("portal-agenda").getByRole("list"),
		).toBeVisible();
		await expect(question).not.toBeVisible();
		await expect(page.getByTestId("portal-talk-next-button")).not.toBeVisible();
		await shot("agenda");
		await page.getByTestId("portal-lens-talk").click();
		await expect(question).toBeVisible();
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

// Three equal card actions above a stable navigation row, including narrow phones.
for (const lang of ["en-US", "nl-NL", "de-DE", "uk-UA"]) {
	for (const width of [320, 360, 390, 430]) {
		test(`review actions and navigation at ${width}px, ${lang}`, async ({
			page,
		}) => {
			await page.setViewportSize({ height: 780, width });
			await open(page, "deck", lang);
			await expect(
				page.getByTestId("portal-receipt-card-summary"),
			).toBeVisible();
			const row = async (card: string) => {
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
					[
						"portal-receipt-revise-button",
						"portal-receipt-edit-button",
						"portal-receipt-approve-button",
					],
					["portal-receipt-undo-button", "portal-receipt-finish-button"],
				]) {
					const tops: number[] = [];
					const widths: number[] = [];
					const heights: number[] = [];
					for (const id of ids) {
						const button = page.getByTestId(id);
						await expect(button).toBeVisible();
						const box = await button.boundingBox();
						expect(box?.height, id).toBeGreaterThanOrEqual(
							ids.length === 3 ? 36 : 40,
						);
						widths.push(box?.width ?? -1);
						heights.push(box?.height ?? -1);
						// The touch area extends beyond the compact button.
						const hit = await button.evaluate((element) => {
							const { x, y, width, height } = element.getBoundingClientRect();
							return [-21, 21].every((dy) =>
								element.contains(
									document.elementFromPoint(x + width / 2, y + height / 2 + dy),
								),
							);
						});
						expect(hit, id).toBe(true);
						tops.push(box?.y ?? -1);
						const lines = await button
							.locator(".mantine-Button-label")
							.evaluate((label) => {
								const range = document.createRange();
								range.selectNodeContents(label);
								return range.getClientRects().length;
							});
						expect(lines, id).toBe(1);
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
					if (ids.length === 3) {
						expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);
						expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(1);
					}
				}
				const edge = await page
					.getByTestId(`portal-receipt-card-${card}`)
					.boundingBox();
				const back = page.getByTestId("portal-receipt-undo-button");
				await back.hover();
				const backBox = await back.boundingBox();
				expect(Math.abs((edge?.x ?? -100) - (backBox?.x ?? 0))).toBeLessThan(1);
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
			await row("summary");
			await open(page, "deck&card=popcorn", lang);
			await expect(
				page.getByTestId("portal-receipt-card-popcorn"),
			).toBeVisible();
			await row("popcorn");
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

for (const direction of ["left", "right"] as const) {
	test(`swiping ${direction} triggers the matching review action`, async ({
		page,
	}) => {
		await page.setViewportSize({ height: 844, width: 390 });
		const now = Date.now();
		await page.clock.setFixedTime(now);
		await open(page, "deck&card=popcorn", "en-US");
		const card = page.getByTestId("portal-receipt-card-popcorn");
		const swipe = async () => {
			await expect(card).toBeVisible();
			const { x, y } = await card.evaluate((element) => {
				const box = element.getBoundingClientRect();
				return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			});
			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x + (direction === "left" ? -120 : 120), y, {
				steps: 6,
			});
			await expect(card).toHaveAttribute("data-intent", direction);
			const stamp = card.locator('[aria-hidden="true"]').filter({
				hasText: direction === "left" ? /^Rewrite$/ : /^Approve$/,
			});
			await expect(stamp).toBeVisible();
			await page.mouse.up();
		};
		await swipe();
		const count = page.getByTestId("portal-receipt-count");
		if (direction === "right") {
			await expect(count).toHaveText("1 of 5 checked");
			return;
		}
		// An immediate left swipe asks for spoken feedback and leaves the card in place.
		await expect(
			page.getByText("Say out loud what should change, then tap Rewrite."),
		).toBeVisible();
		await expect(count).toHaveText("0 of 5 checked");
		// The fictional recording has no microphone meter, so only the time guard applies.
		await page.clock.setFixedTime(now + 4_000);
		await swipe();
		await expect(
			page.getByTestId("portal-receipt-revise-explainer"),
		).toBeVisible();
	});
}

test("an early exit leaves a private receipt with a small marker on every unchecked card", async ({
	page,
}) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await open(page, "deck&card=popcorn", "en-US");
	const finish = page.getByTestId("portal-receipt-finish-button");
	await finish.click();
	await page.getByTestId("portal-review-no-time").click();
	await page.getByTestId("portal-review-confirm-exit").click();
	const progress = page.getByTestId("portal-receipt-checked");
	await expect(progress).toHaveText("0 of 5 verified");
	await expect(page.getByTestId("portal-finish-share-button")).toHaveCount(0);
	const labels = page.getByText(/^Unverified (title|summary|key point)$/);
	await expect(labels).toHaveCount(5);
	const sizes = await labels.evaluateAll((elements) =>
		elements.map((e) => getComputedStyle(e).fontSize),
	);
	expect(new Set(sizes).size).toBe(1);
	expect(Number.parseFloat(sizes[0])).toBeLessThanOrEqual(16);
	if (shots)
		await page.screenshot({ fullPage: true, path: `${shots}/receipt-0.png` });
	for (let count = 1; count <= 5; count++) {
		await page
			.getByRole("button", { exact: true, name: "Approve" })
			.first()
			.click();
		await expect(progress).toContainText(`${count} of 5 verified`);
		await expect(labels).toHaveCount(5 - count);
		await expect(progress.locator("[data-verified=true]")).toHaveCount(
			count === 5 ? 1 : 0,
		);
		if (shots && (count === 2 || count === 5))
			await page.screenshot({
				fullPage: true,
				path: `${shots}/receipt-${count}.png`,
			});
	}
	await expect(page.getByTestId("portal-finish-share-button")).toBeVisible();
	expect(await noSideScroll(page)).toBe(true);
});

test("viewing the agenda preserves the edit and saving keeps the card pending", async ({
	page,
}) => {
	await page.setViewportSize({ height: 800, width: 360 });
	await open(page, "deck&card=popcorn", "en-US");
	await page.getByTestId("portal-receipt-edit-button").click();
	const field = page.getByTestId("portal-receipt-edit-field");
	await field.fill("A second crossing near the park");
	await page.getByTestId("portal-lens-agenda").click();
	await expect(field).toBeHidden();
	await page.getByRole("button", { name: "Continue review" }).click();
	await expect(field).toHaveValue("A second crossing near the park");
	await page.getByTestId("portal-receipt-save-button").click();
	await expect(page.getByTestId("portal-receipt-card-popcorn")).toContainText(
		"A second crossing near the park",
	);
	await expect(page.getByTestId("portal-receipt-count")).toHaveText(
		"0 of 5 checked",
	);
	await page.getByTestId("portal-receipt-approve-button").click();
	await expect(page.getByTestId("portal-receipt-count")).toHaveText(
		"1 of 5 checked",
	);
});
