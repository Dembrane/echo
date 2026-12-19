import { expect, test } from "@playwright/test";
import type { ConversationFlow } from "../src/components/conversation/flow";

const at = (minute: number) =>
	new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString();
const abridged =
	"We can walk to the market. … But my dad needs a lift to get there.";
const answer = "Cars are the only way some of us can get there.";
const correction =
	"We haven’t agreed to close the road. Can we try it for one weekend?";
const revision = "Try one weekend without cars on Market Street.";
const flow: ConversationFlow = {
	abridged_transcript: {
		created_at: at(7),
		id: "abridged-1",
		text: abridged,
		type: "abridged_transcript",
	},
	artifacts: [],
	events: [
		{
			at: at(0),
			rating: "good",
			source: "host",
			text: "What do you like about Market Street?",
			type: "explore",
		},
		{
			at: at(1),
			discussion: { approximate: false, text: answer, until: at(2) },
			rating: null,
			source: "ai",
			text: "Who might have trouble getting there?",
			type: "explore",
		},
		{ at: at(2), type: "verify_started" },
		{ at: at(3), item_id: "idea", rev: 1, type: "version" },
		{
			at: at(4),
			discussion: { approximate: false, text: correction, until: at(5) },
			item_id: "idea",
			rev: 1,
			type: "shown",
		},
		{ at: at(5), item_id: "idea", rev: 2, type: "version" },
		{
			at: at(6),
			item_id: "idea",
			rev: 2,
			status: "approved",
			type: "decision",
		},
		{
			at: at(8),
			outcome_id: "abridged-1",
			rating: "up",
			type: "format_feedback",
		},
	],
	has_transcript: true,
	outcomes: [
		{
			block: "popcorn",
			id: "idea",
			label: null,
			status: "approved",
			versions: [
				{
					at: at(3),
					rev: 1,
					snapshot: {
						kind: "decision",
						phrase: "Close Market Street to cars.",
						quote: null,
					},
					source: "ai_fast",
				},
				{
					at: at(5),
					feedback: {
						about_rev: 1,
						from: at(4),
						text: correction,
						until: at(5),
					},
					rev: 2,
					snapshot: {
						kind: "idea",
						phrase: revision,
						quote: "Can we try it for one weekend?",
					},
					source: "voice_revise",
				},
			],
		},
	],
};

for (const width of [375, 1280]) {
	test(`read a conversation, check a revision and rate the abridged transcript at ${width}px`, async ({
		page,
	}) => {
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await page.setViewportSize({ height: 812, width });
		const shot = async (name: string) => {
			if (process.env.E2E_SHOTS)
				await page.screenshot({
					fullPage: true,
					path: `${process.env.E2E_SHOTS}/conversation-${width}-${name}.png`,
				});
		};
		const requests: unknown[] = [];
		await page.route("**/api/**", (route) => {
			const req = route.request();
			const path = new URL(req.url()).pathname;
			if (path.endsWith("/feedback/responses")) {
				if (req.method() === "PUT") {
					const rating = req.postDataJSON();
					requests.push(rating);
					return route.fulfill({ json: { ...rating, id: "rating-1" } });
				}
				return route.fulfill({ json: [] });
			}
			if (path.endsWith("/conversations/c1"))
				return route.fulfill({
					json: {
						created_at: at(0),
						id: "c1",
						is_finished: true,
						linked_conversations: [],
						linking_conversations: [],
						project_id: "p1",
						summary:
							"People want a quieter market. One speaker worries that closing the street would make it harder for their father to get there.",
						title: "A car-free market weekend",
					},
				});
			if (path.endsWith("/conversations/c1/chunks"))
				return route.fulfill({
					json: [
						{
							id: "chunk",
							timestamp: at(0),
							transcript: `We can walk to the market. ${answer} But my dad needs a lift to get there. ${correction}`,
						},
					],
				});
			if (path.endsWith("/conversations/c1/flow"))
				return route.fulfill({ json: flow });
			if (path.endsWith("/projects/p1/bff"))
				return route.fulfill({ json: { id: "p1", language: "en" } });
			return route.fulfill({ json: {} });
		});
		await page.goto("/e2e/verify-explore-harness.html?view=history&lang=en-US");
		const overview = page.locator("#overview");
		const summary = await overview
			.getByRole("heading", { name: "Summary" })
			.boundingBox();
		const panel = await overview
			.getByRole("heading", { name: "Abridged transcript" })
			.boundingBox();
		expect(summary).toBeTruthy();
		expect(panel).toBeTruthy();
		if (summary && panel) {
			if (width > 800) expect(Math.abs(summary.y - panel.y)).toBeLessThan(14);
			else expect(panel.y).toBeGreaterThan(summary.y + summary.height);
		}
		await expect(overview.getByText(abridged)).toBeVisible();
		const fullTranscript = page.locator("#transcript");
		for (const passage of abridged.split(" … "))
			await expect(fullTranscript).toContainText(passage);
		const activity = page.locator("#activity");
		const timeline = activity.getByRole("list");
		await expect(timeline.getByRole("listitem")).toHaveCount(6);
		const prompt = timeline.getByText("Who might have trouble getting there?");
		const discussion = timeline.getByText(answer);
		await expect(prompt).toBeVisible();
		await expect(discussion).toBeVisible();
		const questionBox = await prompt.boundingBox();
		const responseBox = await discussion.boundingBox();
		if (!questionBox || !responseBox) throw new Error("Missing exchange");
		expect(responseBox.x).toBeGreaterThan(questionBox.x);
		expect(responseBox.y).toBeGreaterThan(questionBox.y);
		// The same clip is both the card discussion and explicit voice feedback.
		// Show it once, between the original draft and the new wording.
		await expect(timeline.getByText(correction)).toHaveCount(1);
		await expect(timeline.getByText(correction)).toBeVisible();
		await expect(
			timeline.getByText("Close Market Street to cars."),
		).toHaveCount(1);
		await expect(timeline.getByText(revision)).toHaveCount(1);
		const story = await timeline.innerText();
		expect(story.indexOf("Close Market Street to cars.")).toBeLessThan(
			story.indexOf(correction),
		);
		expect(story.indexOf(correction)).toBeLessThan(story.indexOf(revision));
		expect(story.indexOf(revision)).toBeLessThan(story.indexOf("Approved"));
		await expect(
			page.getByRole("button", { name: "Scroll to bottom" }),
		).toHaveCount(0);
		const labelLines = await activity
			.getByText("Questions", { exact: true })
			.evaluate((label) => {
				const range = document.createRange();
				range.selectNodeContents(label);
				return range.getClientRects().length;
			});
		expect(labelLines).toBe(1);
		await shot("timeline");
		await overview.getByRole("button", { name: "I like this format" }).click();
		await expect
			.poll(() => requests)
			.toMatchObject([
				{
					rating: "up",
					target_id: "abridged-1",
					target_type: "abridged_transcript",
				},
			]);
		expect(JSON.stringify(requests)).not.toContain(abridged);
		expect(requests[0]).not.toHaveProperty("session_replay_url");
		await page.keyboard.press("Escape");
		await page.getByRole("link", { exact: true, name: "Activity" }).click();
		await activity.getByText("Questions", { exact: true }).click();
		await expect(activity.getByRole("listitem")).toHaveCount(2);
		await expect(activity.getByRole("listitem").nth(1)).toContainText(
			"Who might have trouble",
		);
		await expect(activity.getByText(answer)).toBeVisible();
		await activity.getByText("Outcomes", { exact: true }).click();
		await activity.locator("summary").first().click();
		await expect(
			activity.getByText("Spoken feedback on version 1"),
		).toBeVisible();
		await expect(activity.getByText(correction)).toBeVisible();
		await expect(activity.getByText(revision).last()).toBeVisible();
		await shot("versions");
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(width);
		await page.getByRole("link", { exact: true, name: "Transcript" }).click();
		await expect(page.locator("#transcript")).toBeInViewport();
		expect(errors).toEqual([]);
	});
}
