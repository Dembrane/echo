import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	IDS,
	orgGoogleForAnalysis,
	orgScaleway,
	PROJECT_NAME,
	projectOnGoogle,
	projectScaleway,
	staffGoogleForAnalysis,
	staffScaleway,
} from "../src/e2e/aiProviderFixtures";

// The AI provider flow in the real app, step by step: where an account admin enters it, the
// request, staff enabling it, the account page afterwards, a project's change and where it is
// logged; desktop and phone, and one dark frame. The API answers with aiProviderFixtures.ts
// and the account pages with their fixture backend: run the dev server with
// VITE_ACCOUNTS_FIXTURES=1. E2E_SHOTS=<dir> saves each frame.
const shots = process.env.E2E_SHOTS;
const sizes = [
	{ height: 860, name: "desktop", width: 1280 },
	{ height: 844, name: "phone", width: 390 },
] as const;

interface State {
	org?: unknown;
	staff?: unknown;
	project?: unknown;
	/** What the project reads as once a choice is saved. */
	saved?: unknown;
}

const ORG_NAME = "Example Town Council (sample)";
const latestRelease = readFileSync(
	new URL("../src/components/release/releases.ts", import.meta.url),
	"utf8",
).match(/version: "([^"]+)"/)?.[1];

async function answerApi(page: Page, state: State, staff = false) {
	let project = state.project;
	const me = {
		avatar: null,
		directus_user_id: "u1",
		display_name: staff ? "Sam Example" : "Alex Example",
		email: staff ? "sam@dembrane.com" : "alex@example.org",
		has_legacy_projects: false,
		has_pending_invites: false,
		id: "u1",
		is_staff: staff,
		onboarding_answer_json: { data: [], version: "1" },
		onboarding_completed: true,
		orgs: [{ id: IDS.org, name: ORG_NAME, role: "owner" }],
		// No release pop-up over the page under review.
		settings: { release_video_seen: latestRelease },
	};
	const workspace = {
		id: IDS.workspace,
		is_default: true,
		name: "Participation",
		org_id: IDS.org,
		org_name: ORG_NAME,
		role: "owner",
		tier: "changemaker",
	};
	const projectDetail = {
		context: null,
		default_conversation_ask_for_participant_name: true,
		id: IDS.project,
		is_canvas_enabled: false,
		is_conversation_allowed: true,
		language: "en",
		name: PROJECT_NAME,
		role: "owner",
		source: "workspace",
		updated_at: "2026-11-27T09:00:00.000Z",
		visibility: "workspace",
		workspace_id: IDS.workspace,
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
					user: { email: me.email, id: "u1", name: me.display_name },
				});
			if (path === "/v2/me") return json(me);
			if (path === "/v2/workspaces") return json({ workspaces: [workspace] });
			if (path === "/user-settings/me")
				return json({
					email: me.email,
					first_name: me.display_name.split(" ")[0],
					id: "u1",
				});
			if (path === `/v2/orgs/${IDS.org}/ai-providers`) return json(state.org);
			if (path === `/v2/admin/orgs/${IDS.org}/ai-providers`)
				return json(state.staff);
			if (path === `/v2/projects/${IDS.project}/ai-provider`) {
				if (route.request().method() === "PUT") project = state.saved;
				return json(project);
			}
			if (path === `/v2/orgs/${IDS.org}`)
				return json({ ...workspace, id: IDS.org, name: ORG_NAME });
			if (path === `/v2/orgs/${IDS.org}/billing`)
				return json({ tier: "changemaker" });
			if (/^\/v2\/orgs\/[^/]+\/(members|workspaces)$/.test(path))
				return json([]);
			if (path === `/v2/workspaces/${IDS.workspace}`) return json(workspace);
			if (new RegExp(`/projects/${IDS.project}(/bff)?$`).test(path))
				return json(projectDetail);
			if (/\/(webhooks|notifications|announcements|processes)/.test(path))
				return json([]);
			return json({});
		},
	);
}

/** The page's own scroller made as tall as its content, so one picture holds all of it. */
async function fitHeight(page: Page, least: number) {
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
	const { width, height } = page.viewportSize() as {
		width: number;
		height: number;
	};
	await page.setViewportSize({
		height: Math.max(least, height + extra),
		width,
	});
}

for (const size of sizes) {
	test.describe(size.name, () => {
		test.use({
			colorScheme: "light",
			viewport: { height: size.height, width: size.width },
		});
		const open = async (
			page: Page,
			query: string,
			state: State,
			staff = false,
		) => {
			const errors: string[] = [];
			page.on("pageerror", (e) => errors.push(e.message));
			await answerApi(page, state, staff);
			// Nor the banner about tasks waiting, as after closing it.
			await page.addInitScript(() =>
				sessionStorage.setItem("dembrane_tasks_prompt_seen", "1"),
			);
			await page.goto(`/e2e/ai-provider-harness.html?${query}`);
			return errors;
		};
		const shot = async (page: Page, name: string, scheme = "") => {
			// Entrances, hovers and the sidebar's pill settle before the picture.
			await page.waitForTimeout(700);
			if (shots)
				await page.screenshot({
					animations: "disabled",
					path: `${shots}/${name}-${size.name}${scheme}.png`,
				});
		};
		const noSideScroll = async (page: Page) =>
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth - window.innerWidth,
				),
			).toBeLessThanOrEqual(0);
		/** A project's AI provider section in the middle of the window, chrome around it. */
		const toSection = (page: Page) =>
			page
				.locator("#project-ai-provider-section")
				.evaluate((el) => el.scrollIntoView({ block: "center" }));
		/** The dialog's whole height in view. */
		const fitDialog = async (page: Page, dialog: Locator) => {
			const box = await dialog.boundingBox();
			const need = Math.ceil((box?.height ?? 0) / 0.88) + 24;
			await page.setViewportSize({
				height: Math.max(size.height, need),
				width: size.width,
			});
		};

		test("1 settings, with the AI provider entry", async ({ page }) => {
			await open(page, "view=settings", { org: orgScaleway });
			if (size.name === "phone")
				await page.getByRole("button", { name: "Open menu" }).click();
			const entry = page.getByRole("link", { name: "AI provider" });
			await expect(entry).toBeVisible();
			await expect(
				page.getByRole("heading", { name: ORG_NAME }).first(),
			).toBeVisible();
			// The app's own focus ring marks the way in, as a keyboard user sees it.
			await page.keyboard.press("Shift");
			await entry.focus();
			await shot(page, "1-settings");
		});

		test("2 and 3 the account page, then the request sent", async ({
			page,
		}) => {
			await open(page, "view=org", { org: orgScaleway });
			await expect(page.getByTestId("org-job-analysis")).toBeVisible();
			await expect(page.getByTestId("in-use")).toHaveCount(2);
			await expect(
				page.getByRole("button", { name: "Request Google" }),
			).toHaveCount(2);
			await fitHeight(page, size.height);
			await noSideScroll(page);
			await shot(page, "2-account");
			await page.getByTestId("request-analysis-google").click();
			await expect(page.getByTestId("request-analysis-google")).toHaveText(
				"Request sent",
			);
			await page.mouse.move(0, 0);
			await shot(page, "3-request-sent");
		});

		test("4 staff enable Google for analysis against the ticket", async ({
			page,
		}) => {
			await open(page, "view=staff", { staff: staffScaleway }, true);
			await page.getByTestId("ai-provider-edit").click();
			// The whole form in view, so every control is on screen.
			await page.setViewportSize({ height: 2000, width: size.width });
			await page
				.getByTestId("edit-provider-analysis-google")
				.getByText("Enabled")
				.click();
			await expect(page.getByTestId("enabled-analysis-google")).toBeChecked();
			await page.getByTestId("ai-provider-ticket").click();
			await page
				.getByRole("option", { name: /Google Vertex AI for Analysis/ })
				.click();
			await expect(page.getByTestId("ai-provider-save")).toBeEnabled();
			await fitDialog(page, page.getByRole("dialog"));
			await noSideScroll(page);
			await shot(page, "4-staff-enable");
		});

		for (const scheme of ["light", "dark"] as const) {
			test(`5 the account page afterwards, with its log (${scheme})`, async ({
				page,
			}) => {
				await page.emulateMedia({ colorScheme: scheme });
				await open(page, "view=org", { org: orgGoogleForAnalysis });
				await expect(page.getByTestId("ai-provider-history")).toContainText(
					"Analysis enabled: Scaleway → Scaleway and Google Vertex AI",
				);
				await fitHeight(page, size.height);
				await noSideScroll(page);
				await shot(page, "5-account-after", scheme === "dark" ? "-dark" : "");
			});
		}

		test("6 a project's advanced settings", async ({ page }) => {
			await open(page, "view=project", { project: projectScaleway });
			await expect(page.getByTestId("change-analysis")).toBeVisible();
			await expect(page.getByTestId("change-transcription")).toHaveCount(0);
			await toSection(page);
			await noSideScroll(page);
			await shot(page, "6-project");
		});

		for (const [letter, variant, says] of [
			["a", "receipt", "140 questions × €0.05 = €7 a month"],
			["b", "big", "for this project's 140 questions in the last 30 days"],
			["c", "compare", "This project's use in the last 30 days: 140 questions"],
		] as const) {
			test(`7${letter} the Change dialog, ${variant}`, async ({ page }) => {
				await open(page, `view=project&variant=${variant}`, {
					project: projectScaleway,
				});
				await page.getByTestId("change-analysis").click();
				const dialog = page.getByRole("dialog");
				await dialog.getByTestId("choose-analysis-google").click();
				await expect(dialog).toContainText(says);
				await expect(dialog.getByTestId("choose-provider-save")).toBeEnabled();
				await page.mouse.move(0, 0);
				await fitDialog(page, dialog);
				await noSideScroll(page);
				await shot(page, `7${letter}-change`);
			});
		}

		test("8 confirm once, then Google in use", async ({ page }) => {
			await open(page, "view=project", {
				project: projectScaleway,
				saved: projectOnGoogle,
			});
			await page.getByTestId("change-analysis").click();
			await page.getByTestId("choose-analysis-google").click();
			await page.getByTestId("choose-provider-save").click();
			const confirm = page.getByRole("dialog", {
				name: "Use Google Vertex AI for Analysis?",
			});
			await expect(confirm).toBeVisible();
			await page.mouse.move(0, 0);
			await shot(page, "8a-confirm");
			await confirm.getByRole("button", { name: "Use Google" }).click();
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await expect(page.getByTestId("project-job-analysis")).toContainText(
				"Google Vertex AI, EU · Gemini",
			);
			await toSection(page);
			await page.mouse.move(0, 0);
			await noSideScroll(page);
			await shot(page, "8b-project-on-google");
		});

		test("8 the move on the account's timeline", async ({ page }) => {
			await open(
				page,
				"view=staff&moved=1",
				{ staff: staffGoogleForAnalysis },
				true,
			);
			const line = page.getByText(
				`Project ${PROJECT_NAME} moved to Google Vertex AI for Analysis`,
			);
			await expect(line).toBeVisible();
			await page
				.getByTestId("ai-provider-history")
				.evaluate((el) => el.scrollIntoView({ block: "start" }));
			await noSideScroll(page);
			await shot(page, "8c-timeline");
		});
	});
}
