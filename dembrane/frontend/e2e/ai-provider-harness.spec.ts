import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	IDS,
	memberView,
	orgAllowed,
	orgAsked,
	orgChosen,
	orgDefault,
	orgNeon,
	orgNoUse,
	staffChosen,
	staffDefault,
} from "../src/e2e/aiProviderFixtures";

// The AI models flow in the real app, frame by frame: the overview of an account as it starts,
// asking about Google Cloud, staff allowing it, the transcription and analysis
// pages, the admin choosing Google Cloud for analysis, the change log, and what a member sees;
// desktop and phone. The API answers with aiProviderFixtures.ts and the account pages
// with their fixture backend: run the dev server with VITE_ACCOUNTS_FIXTURES=1.
// E2E_SHOTS=<dir> saves each frame.
const shots = process.env.E2E_SHOTS;
const sizes = [
	{ height: 900, name: "desktop", width: 1440 },
	{ height: 844, name: "phone", width: 390 },
] as const;

type View =
	| "overview"
	| "transcription"
	| "analysis"
	| "fast"
	| "smart"
	| "changes"
	| "staff";

interface State {
	org?: unknown;
	/** What the organisation reads as once a choice is saved. */
	saved?: unknown;
	/** What staff read; an account nobody set unless said otherwise. */
	staff?: unknown;
	/** The viewer: an admin unless said otherwise. */
	as?: "admin" | "member" | "staff";
}

const ORG_NAME = "Example Town Council (sample)";
const latestRelease = readFileSync(
	new URL("../src/components/release/releases.ts", import.meta.url),
	"utf8",
).match(/version: "([^"]+)"/)?.[1];

async function answerApi(page: Page, state: State) {
	let saved: unknown;
	const staff = state.as === "staff";
	const member = state.as === "member";
	const role = member ? "member" : "owner";
	const name = staff ? "Sam Example" : member ? "Noor Example" : "Alex Example";
	const me = {
		avatar: null,
		directus_user_id: "u1",
		display_name: name,
		email: staff
			? "sam@dembrane.com"
			: `${name.split(" ")[0]?.toLowerCase()}@example.org`,
		has_legacy_projects: false,
		has_pending_invites: false,
		id: "u1",
		is_staff: staff,
		onboarding_answer_json: { data: [], version: "1" },
		onboarding_completed: true,
		orgs: [{ id: IDS.org, name: ORG_NAME, role }],
		// No release pop-up over the page under review.
		settings: { release_video_seen: latestRelease },
		staff_policies: staff ? ["staff:accounts", "staff:workspaces"] : [],
	};
	const workspace = {
		id: IDS.workspace,
		is_default: true,
		name: "Participation",
		org_id: IDS.org,
		org_name: ORG_NAME,
		role,
		tier: "changemaker",
	};
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		(route) => {
			const { pathname } = new URL(route.request().url());
			const path = pathname.slice("/api".length);
			const json = (body: unknown) => route.fulfill({ json: body });
			if (path === "/auth/get-session")
				return json({
					session: { held: false, id: "s1" },
					user: { email: me.email, id: "u1", name },
				});
			if (path === "/v2/me") return json(me);
			if (path === "/v2/workspaces") return json({ workspaces: [workspace] });
			if (path === "/user-settings/me")
				return json({
					email: me.email,
					first_name: name.split(" ")[0],
					id: "u1",
				});
			if (path === `/v2/orgs/${IDS.org}/ai-providers`) {
				if (route.request().method() === "PUT") saved = state.saved;
				// Read each time: a test changes it once a question is sent.
				return json(saved ?? state.org);
			}
			if (path === `/v2/admin/orgs/${IDS.org}/ai-providers`)
				return json(state.staff ?? staffDefault);
			if (path === `/v2/orgs/${IDS.org}`)
				return json({ ...workspace, id: IDS.org, name: ORG_NAME });
			if (path === `/v2/orgs/${IDS.org}/billing`)
				return json({ tier: "changemaker" });
			if (/^\/v2\/orgs\/[^/]+\/(members|workspaces)$/.test(path))
				return json([]);
			if (path === `/v2/workspaces/${IDS.workspace}`) return json(workspace);
			if (
				/\/(webhooks|notifications|announcements|processes|tickets)/.test(path)
			)
				return json([]);
			return json({});
		},
	);
}

/** The page's own scroller made as tall as its content, so one picture holds all of it. */
async function fitHeight(page: Page) {
	// Taller can mean more content in view, which can mean taller again.
	for (let pass = 0; pass < 3; pass++) {
		await page.waitForTimeout(400);
		const extra = await page.evaluate(() => {
			const el = document.querySelector("[data-app-scroll-root]");
			if (!el) return 0;
			const inner = [el, ...el.querySelectorAll("*")].map((n) =>
				getComputedStyle(n).overflowY.match(/auto|scroll/)
					? n.scrollHeight - n.clientHeight
					: 0,
			);
			return Math.max(0, ...inner);
		});
		if (!extra) return;
		const { width, height } = page.viewportSize() as {
			width: number;
			height: number;
		};
		await page.setViewportSize({ height: height + extra, width });
	}
}

for (const size of sizes) {
	test.describe(size.name, () => {
		test.use({
			colorScheme: "light",
			locale: "en-GB",
			timezoneId: "Europe/Amsterdam",
			viewport: { height: size.height, width: size.width },
		});
		const open = async (page: Page, view: View, state: State) => {
			const errors: string[] = [];
			page.on("pageerror", (e) => errors.push(e.message));
			await answerApi(page, state);
			// Nor the banner about tasks waiting, as after closing it.
			await page.addInitScript(() =>
				sessionStorage.setItem("dembrane_tasks_prompt_seen", "1"),
			);
			await page.goto(
				`/e2e/ai-provider-harness.html?view=${view}&as=${state.as ?? "admin"}`,
			);
			return errors;
		};
		const shot = async (page: Page, name: string) => {
			// No hover or tooltip left over from the last click.
			await page.mouse.move(0, 0);
			await expect(
				page.evaluate(
					() => document.documentElement.scrollWidth - window.innerWidth,
				),
			).resolves.toBeLessThanOrEqual(0);
			// Entrances, hovers and the sidebar's pill settle before the picture.
			await page.waitForTimeout(700);
			if (shots)
				await page.screenshot({
					animations: "disabled",
					path: `${shots}/${name}-${size.name}.png`,
				});
		};
		const account = async (page: Page) => {
			await expect(page.getByTestId("org-ai-provider")).toBeVisible();
			await fitHeight(page);
		};
		const card = (page: Page, name: string): Locator => page.getByTestId(name);
		/** The card is the chosen one. */
		const selected = async (page: Page, name: string) =>
			expect(card(page, name)).toHaveAttribute("data-checked", "true");
		/** The staff card's AI models section, whole, in the middle of the picture. */
		const staffShot = async (page: Page, name: string) => {
			const section = page.getByTestId("staff-ai-provider");
			const box = await section.boundingBox();
			await page.setViewportSize({
				height: Math.max(size.height, Math.ceil((box?.height ?? 0) + 200)),
				width: size.width,
			});
			await section.evaluate((el) => el.scrollIntoView({ block: "center" }));
			await shot(page, name);
		};

		test("01 the overview of an account as it starts", async ({ page }) => {
			const errors = await open(page, "overview", { org: orgDefault });
			await account(page);
			await expect(page.getByTestId("in-use-analysis")).toContainText(
				"Scaleway",
			);
			await expect(page.getByTestId("in-use-fast")).toContainText(
				"DeepSeek V4.1 Flash",
			);
			await expect(page.getByTestId("in-use-smart")).toContainText("GLM 5.3");
			await expect(page.getByTestId("in-use-transcription")).toContainText(
				"Whisper large v3",
			);
			await expect(page.getByTestId("ai-provider-scaleway")).toContainText(
				"In use",
			);
			await expect(page.getByTestId("ai-provider-google")).toContainText(
				"Not turned on",
			);
			await expect(page.getByTestId("ask-google")).toBeVisible();
			await shot(page, "01-overview");
			expect(errors).toEqual([]);
		});

		test("01b a part of the area has its own address and sidebar item", async ({
			page,
		}) => {
			await open(page, "overview", { org: orgDefault });
			await account(page);
			await page.getByTestId("change-analysis").click();
			await expect(page).toHaveURL(/\/settings\/ai-models\/analysis$/);
			await expect(
				page.getByRole("heading", { level: 4, name: "Analysis" }),
			).toBeVisible();
			await expect(page).toHaveTitle(/^Analysis \| /);
			await page.getByRole("link", { name: "Transcription" }).click();
			await expect(page).toHaveURL(/\/settings\/ai-models\/transcription$/);
			await expect(page).toHaveTitle(/^Transcription \| /);
			await page.getByRole("link", { name: "Overview" }).click();
			await page.getByTestId("change-analysis").click();
			await expect(page).toHaveURL(/\/settings\/ai-models\/analysis$/);
		});

		test("01c the old fast and smart addresses land on analysis", async ({
			page,
		}) => {
			for (const view of ["fast", "smart"] as const) {
				await open(page, view, { org: orgDefault });
				await account(page);
				await expect(page).toHaveURL(/\/settings\/ai-models\/analysis$/);
				await expect(
					page.getByRole("heading", { name: "Smart model" }),
				).toBeVisible();
			}
		});

		test("02 asking about Google Cloud", async ({ page }) => {
			const state: State = { org: orgDefault };
			await open(page, "overview", state);
			await page.getByTestId("ask-google").click();
			await expect(page.getByTestId("question-subject")).toHaveValue(
				"Google Cloud",
			);
			await expect(page.getByTestId("question-body")).toHaveValue(
				"We would like to use Google Cloud for our organisation.",
			);
			await expect(page.getByTestId("question-send")).toBeEnabled();
			await shot(page, "02-ask");
			state.org = orgAsked;
			await page.getByTestId("question-send").click();
			await expect(page.getByTestId("asked-google")).toHaveText(
				"Asked on 14 Dec",
			);
			// The toast goes before the picture of the page.
			await expect(page.getByText("Question sent.")).toBeHidden({
				timeout: 20_000,
			});
			await account(page);
			await shot(page, "02b-asked");
		});

		test("03 staff allow Google Cloud", async ({ page }) => {
			await open(page, "staff", { as: "staff" });
			const section = page.getByTestId("staff-ai-provider");
			await expect(page.getByTestId("basis-google")).toHaveCount(0);
			await section.getByRole("checkbox", { name: "Google Cloud" }).check();
			await page.getByTestId("ai-why").fill("Call with their DPO on 12 Dec");
			// Google Cloud is not allowed without its basis.
			await expect(page.getByTestId("ai-staff-save")).toBeDisabled();
			await page.getByTestId("basis-google").fill("DPA annex signed 13 Dec");
			await page.getByTestId("basis-google").blur();
			await expect(page.getByTestId("ai-staff-save")).toBeEnabled();
			await staffShot(page, "03-staff");
		});

		test("04 transcription as it starts, Google Cloud not turned on", async ({
			page,
		}) => {
			await open(page, "transcription", { org: orgDefault });
			await account(page);
			await selected(page, "provider-transcription-scaleway");
			await selected(page, "model-transcription-whisper-large-v3");
			await expect(card(page, "provider-transcription-google")).toContainText(
				"Not turned on for your organisation.Ask about Google Cloud",
			);
			await expect(
				card(page, "cost-transcription-whisper-large-v3"),
			).toHaveText("Included");
			await expect(page.getByTestId("ai-save")).toBeDisabled();
			await shot(page, "04-transcription");
		});

		test("04b the admin may now pick the provider", async ({ page }) => {
			await open(page, "transcription", { org: orgAllowed });
			await account(page);
			await selected(page, "provider-transcription-scaleway");
			await expect(
				card(page, "provider-transcription-google"),
			).not.toHaveAttribute("data-checked", "true");
			await shot(page, "04b-transcription-allowed");
		});

		test("05 analysis on Scaleway, DeepSeek and GLM chosen, with what each tier runs", async ({
			page,
		}) => {
			await open(page, "analysis", { org: orgDefault });
			await account(page);
			await expect(
				page.getByTestId("org-ai-provider").getByRole("heading"),
			).toHaveText(["Analysis", "Provider", "Fast model", "Smart model"]);
			await expect(page.getByTestId("ai-features-fast")).toHaveText(
				"Used for Popcorn, Map and fact-checks, Canvas and host guide, conversation titles and tags, chat titles and suggestions, project setup suggestions",
			);
			await expect(page.getByTestId("ai-features-smart")).toHaveText(
				"Used for Ask, conversation summaries, reports, Explore in the portal, Verify",
			);
			await selected(page, "provider-fast-scaleway");
			await selected(page, "model-fast-deepseek-v4.1-flash-1017");
			await selected(page, "model-smart-glm-5.3");
			await expect(card(page, "model-fast-glm-5.3")).not.toHaveAttribute(
				"data-checked",
				"true",
			);
			await expect(
				card(page, "model-smart-deepseek-v4.1-flash-1017"),
			).not.toHaveAttribute("data-checked", "true");
			await expect(card(page, "cost-fast-glm-5.3")).toHaveText("Included");
			await expect(page.getByTestId("ai-save")).toBeDisabled();
			await shot(page, "05-analysis-scaleway");
		});

		test("06 Google Cloud for analysis, confirmed once and saved with both tiers, with its cost lines", async ({
			page,
		}) => {
			await open(page, "analysis", { org: orgAllowed, saved: orgChosen });
			await account(page);
			await selected(page, "provider-fast-scaleway");
			await card(page, "provider-fast-google").click();
			await selected(page, "provider-fast-google");
			await selected(page, "model-fast-gemini-3.8-flash");
			await selected(page, "model-smart-gemini-3.8-flash");
			await expect(card(page, "cost-fast-gemini-3.8-flash")).toHaveText(
				"~€17 at last month's usage",
			);
			await expect(card(page, "cost-smart-gemini-3.8-flash")).toHaveText(
				"~€5 at last month's usage",
			);
			await expect(card(page, "ai-save")).toBeEnabled();
			await page.getByTestId("ai-save").click();
			const confirm = page.getByRole("dialog", {
				name: "Use Google Cloud for analysis?",
			});
			await expect(confirm).toContainText(
				"Your transcripts will be processed by Google Cloud in the EU. This is paid separately.",
			);
			await expect(confirm.getByLabel("Why (optional)")).toBeVisible();
			await shot(page, "06a-confirm");
			await confirm.getByRole("button", { name: "Use Google Cloud" }).click();
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await expect(page.getByText("Saved", { exact: true })).toBeVisible();
			await expect(page.getByTestId("ai-save")).toBeDisabled();
			await selected(page, "provider-fast-google");
			// The toast goes before the picture of the page.
			await expect(page.getByText("Saved", { exact: true })).toBeHidden({
				timeout: 20_000,
			});
			await fitHeight(page);
			await shot(page, "06-analysis-google");
		});

		test("07 Gemini 4 Neon on the smart tier, its own cost line", async ({
			page,
		}) => {
			await open(page, "analysis", { org: orgNeon });
			await account(page);
			await selected(page, "provider-fast-google");
			await selected(page, "model-smart-gemini-4-neon");
			await expect(card(page, "cost-smart-gemini-4-neon")).toHaveText(
				"~€21 at last month's usage",
			);
			await expect(card(page, "cost-smart-gemini-3.8-flash")).toHaveText(
				"~€5 at last month's usage",
			);
			await expect(card(page, "model-smart-gemini-4-carbon")).toBeVisible();
			await shot(page, "07-analysis-neon");
		});

		test("08 Scaleway's four models on each tier, Google Cloud's costs on transcription, none without use", async ({
			page,
		}) => {
			await open(page, "analysis", { org: orgAllowed });
			await account(page);
			await selected(page, "provider-fast-scaleway");
			await expect(
				card(page, "model-smart-mistral-medium-3.5-128b"),
			).toBeVisible();
			await open(page, "transcription", { org: orgAllowed });
			await account(page);
			await card(page, "provider-transcription-google").click();
			await selected(page, "model-transcription-gemini-3.8-flash");
			await expect(
				card(page, "cost-transcription-gemini-3.8-flash"),
			).toContainText("€0.33 / hr");
			await expect(
				card(page, "cost-transcription-gemini-3.8-flash"),
			).toContainText("~€28 at last month's usage");
			await fitHeight(page);
			await shot(page, "08-transcription-google-costs");
			await open(page, "analysis", { org: orgNoUse });
			await account(page);
			await selected(page, "provider-fast-google");
			await expect(page.locator("[data-testid^='cost-fast-']")).toHaveCount(0);
			await shot(page, "08b-analysis-google-no-use");
		});

		test("09 the change log names the tier that changed", async ({ page }) => {
			await open(page, "changes", { org: orgNeon });
			await account(page);
			const log = page.getByTestId("ai-changes");
			await expect(log).toContainText(
				"Smart model: Google Cloud, Gemini 3.8 Flash → Google Cloud, Gemini 4 Neon",
			);
			await expect(log).toContainText(
				"Fast model: Scaleway, DeepSeek V4.1 Flash → Google Cloud, Gemini 3.8 Flash",
			);
			await expect(log).toContainText(
				"Smart model: Scaleway, GLM 5.3 → Google Cloud, Gemini 3.8 Flash",
			);
			await expect(page.getByTestId("ai-changes-csv")).toBeVisible();
			await shot(page, "09-change-log");
		});

		test("10 staff are asked before a save moves a job", async ({ page }) => {
			await open(page, "staff", { as: "staff", staff: staffChosen });
			const section = page.getByTestId("staff-ai-provider");
			await expect(card(page, "provider-fast-google")).toHaveAttribute(
				"data-checked",
				"true",
			);
			await expect(card(page, "model-smart-gemini-3.8-flash")).toHaveAttribute(
				"data-checked",
				"true",
			);
			await staffShot(page, "10a-staff-chosen");
			await section.getByRole("checkbox", { name: "Google Cloud" }).uncheck();
			await page.getByTestId("ai-why").fill("Their DPA annex ended");
			await page.getByTestId("ai-staff-save").click();
			const confirm = page.getByRole("dialog", {
				name: "Move Analysis to Scaleway?",
			});
			await expect(confirm).toContainText(
				`${ORG_NAME} uses Google Cloud for Analysis. Saving moves it to Scaleway.`,
			);
			await expect(
				confirm.getByRole("button", { name: "Move to Scaleway" }),
			).toBeVisible();
			await shot(page, "10b-staff-move");
		});

		test("11 a member reads the analysis page", async ({ page }) => {
			await open(page, "analysis", { as: "member", org: memberView });
			await account(page);
			await expect(page.getByTestId("ai-save")).toHaveCount(0);
			await selected(page, "provider-fast-google");
			await selected(page, "model-smart-gemini-3.8-flash");
			await expect(card(page, "provider-fast-google")).toBeDisabled();
			await expect(page.getByTestId("ask-google")).toHaveCount(0);
			await shot(page, "11-member-analysis");
		});
	});
}
