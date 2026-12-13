import { appendFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { grammarAudit } from "./grammar-checks";

// A support access request seen from both sides. The customer: the consent dialog over
// Home with and without a note, with a long note and a long workspace name, the request in
// the inbox, and the approve confirmation in workspace settings it sits beside. Staff:
// "Support access" on the account page, under Tasks, with a workspace in each state, a
// row's menu, the note modal, and an organisation without workspaces. At desktop and phone
// width. E2E_SHOTS=<dir> saves screenshots as <screen>-<state>-<width>-<locale>.png.
const shots = process.env.E2E_SHOTS;
// E2E_GRAMMAR=<file> also runs the rendered design-grammar audit on every screen shot here
// and appends its findings to that file, one JSON line per screen.
const grammarLog = process.env.E2E_GRAMMAR;
const sizes = [
	{ height: 900, name: "desktop", width: 1280 },
	{ height: 844, name: "phone", width: 390 },
];
const LANGS = ["en-US", "nl-NL"];

const NOTE =
	"We would like to look at why the report of your residents evening does not load.";
// About 400 characters, ending on a full sentence: the dialog shows a note whole.
const LONG_NOTE = `${"We saw the report for the residents evening fail to load three times this week, and your colleague asked us to look. ".repeat(3)}Could we open it with you tomorrow morning? Thank you.`;
const LONG_WORKSPACE =
	"Wijkpanels Lindenwijk, Oosterpark en Havenkwartier 2026-2027".slice(0, 60);

const hoursAgo = (h: number) =>
	new Date(Date.now() - h * 3_600_000).toISOString();

async function shoot(
	page: Page,
	name: string,
	size: (typeof sizes)[number],
	lang: string,
) {
	if (shots)
		await page.screenshot({
			path: `${shots}/${name}-${size.width}-${lang}.png`,
		});
	if (grammarLog) {
		const audit = await page.evaluate(grammarAudit, {
			phone: size.name === "phone",
			portal: false,
		});
		appendFileSync(
			grammarLog,
			`${JSON.stringify({ lang, name, size: size.name, ...audit })}\n`,
		);
	}
}

const noSideScroll = async (page: Page) =>
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth,
		),
	).toBe(true);

/** The customer's side: Home, the inbox and the request, with the given note and name. */
async function answerCustomerApi(
	page: Page,
	opts: { message: string | null; workspaceName: string; picture?: boolean },
) {
	const requests = [
		{
			created_at: hoursAgo(2),
			expires_at: new Date(Date.now() + 6 * 86_400_000).toISOString(),
			id: "r1",
			message: opts.message,
			requested_by_name: "Robin de Vries",
		},
	];
	await page.route("**/v2/workspaces/w1/support-access/requests", (route) =>
		route.fulfill({ json: { requests } }),
	);
	await page.route("**/v2/workspaces/w1/support-access/events**", (route) =>
		route.fulfill({
			json: {
				events: [
					{
						actor_name: "Robin de Vries",
						created_at: hoursAgo(2),
						event_code: "request_created",
						id: "e1",
						params: {},
						staff_name: "Robin de Vries",
					},
				],
				has_more: false,
			},
		}),
	);
	await page.route("**/v2/me/notifications", (route) =>
		route.fulfill({
			json: [
				{
					action: "NAVIGATE_WORKSPACE_SETTINGS",
					// The staff member who asked, as the server sends them.
					actor_avatar: opts.picture ? "avatar-robin" : null,
					actor_name: "Robin de Vries",
					actor_user_id: "staff-robin",
					created_at: hoursAgo(2),
					event_code: "SUPPORT_ACCESS_REQUESTED",
					expires_at: null,
					id: "n1",
					message: opts.message,
					params: { request_id: "r1", workspace_name: opts.workspaceName },
					read: false,
					refs: {
						chat_id: null,
						conversation_id: null,
						invite_id: null,
						org_id: "o1",
						project_id: null,
						report_id: null,
						workspace_id: "w1",
					},
					scope: `Gemeente Lindenwijk › ${opts.workspaceName}`,
					severity: "action_required",
					title: `dembrane staff requested access to ${opts.workspaceName}`,
				},
			],
		}),
	);
	// A stand-in for an uploaded profile picture.
	await page.route("**/assets/avatar-robin", (route) =>
		route.fulfill({
			body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#c9d6c2"/><circle cx="32" cy="25" r="12" fill="#5b4636"/><path d="M8 64c2-16 12-24 24-24s22 8 24 24z" fill="#2f4f6f"/></svg>',
			contentType: "image/svg+xml",
		}),
	);
	await page.route("**/v2/me/notifications/unread-count", (route) =>
		route.fulfill({ json: { unread: 1 } }),
	);
	await page.route("**/v2/me/announcements**", (route) =>
		route.fulfill({ json: { announcements: [], has_more: false } }),
	);
	await page.route("**/v2/workspaces", (route) =>
		route.fulfill({
			json: {
				organisations: [
					{
						id: "o1",
						logo_url: null,
						name: "Gemeente Lindenwijk",
						role: "owner",
						total_members: 4,
						workspace_count: 1,
					},
				],
				recent_removals: [],
				workspaces: [
					{
						id: "w1",
						name: opts.workspaceName,
						org_id: "o1",
						org_logo_url: null,
						org_name: "Gemeente Lindenwijk",
						role: "admin",
					},
				],
			},
		}),
	);
	await page.route("**/v2/me/notifications/n1/read", (route) =>
		route.fulfill({ json: { ok: true } }),
	);
	await page.route("**/v2/me/invites**", (route) =>
		route.fulfill({ json: [] }),
	);
	await page.route("**/user-settings/me", (route) =>
		route.fulfill({ json: {} }),
	);
}

const harness = (lang: string, path: string, workspaceName: string) =>
	`/e2e/support-access-harness.html?path=/${lang}${path}&workspace=${encodeURIComponent(workspaceName)}`;

for (const size of sizes)
	for (const lang of LANGS)
		test(`support access, the customer's side, ${size.name}, ${lang}`, async ({
			page,
		}) => {
			test.setTimeout(90_000);
			const nl = lang === "nl-NL";
			await page.setViewportSize({ height: size.height, width: size.width });
			await page.addInitScript((l) => {
				localStorage.setItem("dembrane-language", l);
			}, lang);
			const dialog = page.getByTestId("support-access-request-prompt");
			const approve = nl ? "Goedkeuren voor 24 uur" : "Approve for 24 hours";

			const cases = [
				{ message: NOTE, name: "Neighbourhood panels", state: "note" },
				// The note beside the staff member's own picture, where they have one.
				{
					message: NOTE,
					name: "Neighbourhood panels",
					picture: true,
					state: "note-picture",
				},
				{ message: null, name: "Neighbourhood panels", state: "no-note" },
				{ message: LONG_NOTE, name: LONG_WORKSPACE, state: "long" },
			];
			for (const c of cases) {
				await page.unrouteAll({ behavior: "ignoreErrors" });
				await answerCustomerApi(page, {
					message: c.message,
					picture: "picture" in c,
					workspaceName: c.name,
				});
				await page.goto(harness(lang, "/o", c.name));
				await expect(dialog.getByRole("dialog")).toBeVisible();
				await expect(dialog).toContainText("Robin de Vries");
				await expect(dialog).toContainText(c.name);
				if (c.message)
					await expect(
						dialog.getByRole("group", {
							name: nl
								? /^Notitie van Robin de Vries/
								: /^Note from Robin de Vries/,
						}),
					).toContainText(c.message);
				await expect(
					dialog.getByRole("button", { name: approve }),
				).toBeVisible();
				await page.waitForTimeout(400);
				await shoot(page, `dialog-${c.state}`, size, lang);
				await noSideScroll(page);
			}

			// Closed, it stays away; the inbox still has the request and opens it again.
			await page.unrouteAll({ behavior: "ignoreErrors" });
			await answerCustomerApi(page, {
				message: NOTE,
				workspaceName: "Neighbourhood panels",
			});
			await page.goto(harness(lang, "/inbox", "Neighbourhood panels"));
			await expect(dialog.getByRole("dialog")).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(dialog.getByRole("dialog")).toHaveCount(0);
			const row = page.getByRole("button", {
				name: /dembrane staff requested access to Neighbourhood panels/,
			});
			await expect(row).toBeVisible();
			await expect(row).toContainText(nl ? "Actie nodig" : "Action needed");
			await page.waitForTimeout(300);
			await shoot(page, "inbox-request", size, lang);
			await noSideScroll(page);
			await row.click();
			await expect(dialog.getByRole("dialog")).toBeVisible();
			await expect(dialog).toContainText("Robin de Vries");

			// For comparison: the approve confirmation in workspace settings.
			await page.goto(
				harness(lang, "/w/w1/settings/general", "Neighbourhood panels"),
			);
			await page.keyboard.press("Escape");
			await expect(dialog.getByRole("dialog")).toHaveCount(0);
			await page
				.getByRole("button", {
					exact: true,
					name: nl ? "Goedkeuren" : "Approve",
				})
				.click();
			await expect(
				page.getByTestId("support-access-approve-modal").getByRole("dialog"),
			).toBeVisible();
			await page.waitForTimeout(400);
			await shoot(page, "settings-approve", size, lang);
		});

// ── Staff: the account page ──

const ORG = "5f1a2b3c-0d4e-4f60-8a71-92b3c4d5e6f7";
const inADay = () => new Date(Date.now() + 20 * 3_600_000).toISOString();
const inDays = (days: number) =>
	new Date(Date.now() + days * 86_400_000).toISOString();
const NO_VISIT = {
	active: false,
	can_change: false,
	change_until: null,
	expires_at: null,
};
const READ_VISIT = {
	active: true,
	can_change: false,
	change_until: null,
	expires_at: inADay(),
};
const waiting = (id: string) => ({
	created_at: hoursAgo(3),
	expires_at: inDays(6),
	id,
});
/** One workspace in each row of the state table, as the organisation's list answers it. */
const WORKSPACES = [
	{
		name: "Neighbourhood panels",
		on: false,
		request: null,
		visit: NO_VISIT,
		workspace_id: "ws-none",
	},
	{
		name: "Youth council",
		on: false,
		request: waiting("rq1"),
		visit: NO_VISIT,
		workspace_id: "ws-request",
	},
	{
		name: "Research",
		on: true,
		request: null,
		visit: NO_VISIT,
		workspace_id: "ws-on",
	},
	{
		name: "Mobility lab",
		on: true,
		request: waiting("rq2"),
		visit: NO_VISIT,
		workspace_id: "ws-on-request",
	},
	{
		name: "Climate assembly",
		on: true,
		request: null,
		visit: READ_VISIT,
		workspace_id: "ws-read",
	},
	{
		name: "Green roofs",
		on: true,
		request: waiting("rq3"),
		visit: READ_VISIT,
		workspace_id: "ws-read-request",
	},
	{
		name: "Wijkpanels Lindenwijk, Oosterpark en Havenkwartier 2026-2027",
		on: false,
		request: null,
		visit: {
			active: true,
			can_change: true,
			change_until: inADay(),
			expires_at: inADay(),
		},
		workspace_id: "ws-change",
	},
	{
		demo: true,
		name: "Demo for the council",
		on: false,
		request: null,
		visit: NO_VISIT,
		workspace_id: "ws-demo",
	},
];

async function answerStaffApi(page: Page, workspaces = WORKSPACES) {
	// Keep every adjacent account panel on local fixture data.
	await page.route("**/api/v2/admin/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/shared-workspace"))
			return route.fulfill({
				json: { org_name: "Gemeente Lindenwijk", provisioned: false },
			});
		if (path.endsWith("/deals")) return route.fulfill({ json: { deals: [] } });
		if (path.endsWith("/notes")) return route.fulfill({ json: { notes: [] } });
		if (path.endsWith("/compliance"))
			return route.fulfill({ json: { records: [] } });
		if (path.endsWith("/fields"))
			return route.fulfill({ json: { fields: [] } });
		if (path.endsWith("/field-values"))
			return route.fulfill({ json: { values: [] } });
		return route.fulfill({ json: { code: "access.staff_only" }, status: 403 });
	});
	await page.route(`**/v2/admin/orgs/${ORG}/workspaces`, (route) =>
		route.fulfill({
			json: {
				workspaces: workspaces.map((w) => ({
					held_for_demo: "demo" in w,
					name: w.name,
					request: w.request,
					support_access_enabled: w.on,
					visit: w.visit,
					workspace_id: w.workspace_id,
				})),
			},
		}),
	);
}

const sessionCard = `/e2e/account-harness.html?path=/en-US/staff/accounts/${ORG}&access=session`;
const activeStaff = {
	directus_user_id: "staff",
	is_staff: true,
	staff_idle_ms: 600_000,
	staff_policies: ["staff:accounts"],
	staff_read_only: [] as string[],
};

test("an idle staff session closes the open form and reloads current grants only after confirmation", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await page.clock.install();
	await answerStaffApi(page);
	let locked = false;
	let readOnly = false;
	const activity: string[] = [];
	await page.route("**/e2e/staff-session.json", (route) =>
		route.fulfill({
			json: locked
				? {
						directus_user_id: "staff",
						is_staff: false,
						staff_locked: true,
						staff_policies: [],
					}
				: {
						...activeStaff,
						staff_read_only: readOnly ? ["staff:accounts"] : [],
					},
		}),
	);
	await page.route("**/v2/admin/access/activity", (route) => {
		activity.push(route.request().postData() ?? "");
		return route.fulfill({ json: { staff_idle_ms: 600_000 } });
	});
	await page.route("**/v2/admin/access/confirm", (route) => {
		if (route.request().postDataJSON().code !== "123456")
			return route.fulfill({ json: { ok: false }, status: 403 });
		locked = false;
		readOnly = true;
		return route.fulfill({ json: { ok: true } });
	});
	await page.goto(sessionCard);
	await page.getByTestId("new-task").click();
	await page.getByTestId("task-title").fill("Unsaved customer details");
	await expect.poll(() => activity).toEqual(["{}"]);
	locked = true;
	await page.clock.fastForward(601_000);
	const unlock = page.getByRole("button", { name: "Unlock dashboard" });
	await expect(unlock).toBeVisible();
	await expect(page.getByTestId("staff-tasks")).toHaveCount(0);
	await expect(page.getByTestId("task-title")).toHaveCount(0);
	await expect(page.getByTestId("org-data-room-section")).toHaveCount(0);
	expect(activity).toEqual(["{}"]);
	await unlock.click();
	const code = page.getByLabel("Six-digit code");
	await code.fill("000000");
	const submit = page.getByRole("button", { name: "Confirm and continue" });
	await submit.click();
	await expect(
		page.getByText("Check the code or wait for the next one."),
	).toBeVisible();
	await expect(page.getByTestId("staff-tasks")).toHaveCount(0);
	await expect(code).toHaveValue("");
	await code.fill("123456");
	await submit.click();
	await expect(page.getByTestId("staff-tasks")).toBeVisible();
	await expect(page.getByTestId("new-task")).toHaveCount(0);
	await expect(page.getByTestId("task-title")).toHaveCount(0);
	await expect(unlock).toHaveCount(0);
});

test("a delayed identity response cannot reopen a card after the local idle deadline", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await page.clock.install();
	await answerStaffApi(page);
	let hold = false;
	let waiting = false;
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route("**/e2e/staff-session.json", async (route) => {
		if (hold) {
			waiting = true;
			await gate;
		}
		await route.fulfill({ json: activeStaff });
	});
	await page.goto(sessionCard);
	await expect(page.getByTestId("staff-tasks")).toBeVisible();
	const locked = page.getByRole("button", { name: "Unlock dashboard" });
	hold = true;
	try {
		await page.clock.fastForward(61_000);
		await expect.poll(() => waiting).toBe(true);
		await page.clock.fastForward(540_000);
		await expect(locked).toBeVisible();
		await expect(page.getByTestId("staff-tasks")).toHaveCount(0);
	} finally {
		release();
	}
	await page.unrouteAll({ behavior: "wait" });
	await page.clock.runFor(250);
	await expect(locked).toBeVisible();
	await expect(page.getByTestId("staff-tasks")).toHaveCount(0);
});

test("periodic refresh removes a revoked staff card without posting activity", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await page.clock.install();
	await answerStaffApi(page);
	let revoked = false;
	let activity = 0;
	await page.route("**/e2e/staff-session.json", (route) =>
		route.fulfill({
			json: revoked
				? { directus_user_id: "staff", is_staff: false, staff_policies: [] }
				: activeStaff,
		}),
	);
	await page.route("**/v2/admin/access/activity", (route) => {
		activity++;
		return route.fulfill({ json: {}, status: 403 });
	});
	await page.goto(sessionCard);
	await expect(page.getByTestId("staff-tasks")).toBeVisible();
	revoked = true;
	await page.clock.fastForward(61_000);
	await expect(
		page.getByText("This area is for dembrane staff."),
	).toBeVisible();
	await expect(page.getByTestId("staff-tasks")).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Unlock dashboard" }),
	).toHaveCount(0);
	expect(activity).toBe(0);
});

test("an accounts reader sees the account without retrieving support, workspace, billing or signal data", async ({
	page,
}) => {
	test.setTimeout(60_000);
	const forbidden: string[] = [];
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (
			path.startsWith("/api/v2/admin/") &&
			/\/(billing-rollup|billing-summary|workspaces|ai-providers|support|gtm)(\/|$)/.test(
				path,
			)
		)
			forbidden.push(path);
	});
	await answerStaffApi(page);
	await page.goto(
		`/e2e/account-harness.html?path=/en-US/staff/accounts/${ORG}&access=accounts-reader`,
	);
	await expect(page.getByTestId("staff-tasks")).toBeVisible();
	await expect(page.getByTestId("org-data-room-section")).toBeVisible();
	await expect(page.getByTestId("account-ticket-counts")).not.toHaveAttribute(
		"href",
		/.+/,
	);
	for (const name of [
		"staff-support-access",
		"org-workspaces-admin-section",
		"upgrade-account",
		"staff-ai-provider",
		"new-task",
		"upload-pdf",
		"push-offer",
	])
		await expect(page.getByTestId(name)).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Provision shared workspace" }),
	).toHaveCount(0);
	expect(forbidden).toEqual([]);
});

for (const size of sizes)
	for (const lang of LANGS)
		test(`support access, the staff account page, ${size.name}, ${lang}`, async ({
			page,
		}) => {
			test.setTimeout(90_000);
			const nl = lang === "nl-NL";
			await page.setViewportSize({ height: size.height, width: size.width });
			await page.addInitScript((l) => {
				localStorage.setItem("dembrane-language", l);
			}, lang);
			await answerStaffApi(page);
			const account = `/e2e/account-harness.html?path=/${lang}/staff/accounts/${ORG}`;
			await page.goto(account);
			const section = page.getByTestId("staff-support-access");
			await expect(section.getByTestId("staff-support-workspace")).toHaveCount(
				WORKSPACES.length,
			);
			// Tasks above, the whole section below it, in one view.
			await page
				.getByTestId("staff-tasks")
				.evaluate((el) => el.scrollIntoView({ block: "start" }));
			await page.waitForTimeout(300);
			await shoot(page, "account-support", size, lang);
			await noSideScroll(page);
			// A phone shows only the first rows under Tasks; the rest from the section's top.
			if (size.name === "phone") {
				await section.evaluate((el) => el.scrollIntoView({ block: "start" }));
				await page.waitForTimeout(300);
				await shoot(page, "account-support-rows", size, lang);
			}

			// The two modes, explained beside the title.
			await page.getByTestId("staff-support-info").focus();
			await expect(page.getByTestId("staff-support-info-tip")).toBeVisible();
			await page.waitForTimeout(300);
			await shoot(page, "account-support-info", size, lang);
			await page.getByTestId("staff-support-info").blur();

			// The rest of a row's steps sit under its menu: a read-only visit can still ask.
			await section
				.locator("[data-state=read]")
				.first()
				.getByTestId("staff-support-menu")
				.click();
			await expect(page.getByRole("menuitem")).not.toHaveCount(0);
			await page.waitForTimeout(300);
			await shoot(page, "account-support-menu", size, lang);
			await page.keyboard.press("Escape");

			// Request access asks for a note first; the step stays a button on a phone.
			await section
				.locator("[data-state=none]")
				.getByTestId("staff-support-request")
				.click();
			await expect(
				page.getByTestId("support-access-request-modal").getByRole("dialog"),
			).toBeVisible();
			await page.waitForTimeout(400);
			await shoot(page, "account-support-note", size, lang);
			await noSideScroll(page);
			await page.keyboard.press("Escape");

			// An organisation without workspaces.
			await page.unrouteAll({ behavior: "ignoreErrors" });
			await answerStaffApi(page, []);
			await page.goto(account);
			await expect(section).toContainText(
				nl ? "Geen werkruimtes." : "No workspaces.",
			);
			await page
				.getByTestId("staff-tasks")
				.evaluate((el) => el.scrollIntoView({ block: "start" }));
			await page.waitForTimeout(300);
			await shoot(page, "account-support-empty", size, lang);
		});
