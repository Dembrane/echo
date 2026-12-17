import { expect, test } from "@playwright/test";
import {
	tinyArtifact,
	tinyPublicArtifact,
} from "../src/features/report-v2/contract/tiny.gen";

// A separate origin renders the same snippet a host pastes into a website.
// Only the public data is supplied. No dashboard login or participant token.
test("an embed reads only its published version and fails closed on withdrawal", async ({
	page,
}) => {
	const project = "0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c";
	const source = `http://localhost:5174/en-US/${project}/report/embed/17?version=21`;
	const path = `/api/participant/${project}/report-v2/17`;
	const reads: string[] = [];
	let published = true;
	await page.route("http://localhost:5173/host-site", (route) =>
		route.fulfill({
			body: `<!doctype html><iframe width="360" height="720" title="Report map" src="${source}"></iframe>`,
			contentType: "text/html",
		}),
	);
	await page.route("**/api/**", (route) => {
		const request = route.request();
		const resource = new URL(request.url()).pathname;
		reads.push(`${request.method()} ${resource}`);
		expect(request.headers()["x-participant-token"]).toBeUndefined();
		if (resource !== path || !published)
			return route.fulfill({
				json: { error: "participant.report_not_found" },
				status: 404,
			});
		return route.fulfill({
			json: {
				artifact: tinyPublicArtifact,
				id: 17,
				project_id: project,
				show_portal_link: true,
			},
		});
	});
	const frame = page.frameLocator("iframe");
	await page.goto("/host-site");
	await expect(frame.getByTestId("report-v2-cover")).toBeVisible();
	await frame.getByTestId("report-v2-mobile-menu").click();
	await expect(
		frame.locator('[data-testid="report-v2-add-voice"]:visible'),
	).toHaveAttribute("target", "_blank");
	expect(reads).toEqual([`GET ${path}`]);
	published = false;
	await page.reload();
	await expect(frame.getByTestId("public-report-not-available")).toBeVisible();
	await expect(frame.getByTestId("report-v2-cover")).toHaveCount(0);
	expect(reads).toEqual([`GET ${path}`, `GET ${path}`]);
});

for (const width of [390, 1280]) {
	test(`the host can switch map versions and publish only the chosen one at ${width}px`, async ({
		page,
	}) => {
		await page.setViewportSize({ height: 844, width });
		const maps = [
			{ id: 21, status: "archived" },
			{ id: 17, status: "published" },
		].map((row) => ({
			...row,
			date_created: "2026-12-01T10:00:00Z",
			date_updated: null,
			error_code: null,
			language: "en-US",
		}));
		const changes: unknown[] = [];
		let permissions = { generate: true, manage: true, publish: true };
		await page.route("**/api/**", (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/api/v2/projects/p1/reports-v2") {
				const include = new URL(request.url()).searchParams.get("include");
				return route.fulfill({
					json:
						include === "permissions" ? { permissions, reports: maps } : maps,
				});
			}
			const current = maps.find((m) => path.endsWith(`/${m.id}`));
			if (!current) return route.fulfill({ json: {}, status: 404 });
			if (request.method() === "PATCH") {
				expect(path).toBe("/api/projects/p1/reports/21");
				const change = request.postDataJSON();
				changes.push(change);
				if (change.status === "published")
					for (const map of maps) map.status = "archived";
				Object.assign(current, change);
				// The shared PATCH endpoint serialises bigint IDs as strings.
				return route.fulfill({ json: { ...current, id: String(current.id) } });
			}
			return route.fulfill({
				json: {
					...current,
					artifact: tinyArtifact,
					can_add: true,
					edited: 0,
					error_message: null,
					new_conversations: 0,
					new_popcorns: 0,
					prose_dropped: 0,
					revoked: 0,
					show_portal_link: false,
				},
			});
		});
		await page.goto("/e2e/report-v2-harness.html?view=editor&lang=en-US");
		const menu = page.getByTestId("report-v2-mobile-menu");
		const history = page.locator('[data-testid="report-v2-history"]:visible');
		const show = async () => {
			await expect(page.getByTestId("report-v2-cover")).toBeVisible();
			if (
				width === 390 &&
				(await menu.getAttribute("aria-expanded")) !== "true"
			)
				await menu.click();
			await expect(history).toBeInViewport();
			const bounds = await history.boundingBox();
			expect(bounds?.x).toBeGreaterThanOrEqual(0);
			expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(
				width,
			);
		};
		await show();
		await history.selectOption("17");
		await show();
		await expect(history).toHaveValue("17");
		await history.selectOption("21");
		await show();
		await expect(history).toHaveValue("21");
		await page.locator('[data-testid="report-v2-share"]:visible').click();
		const publish = page.getByTestId("report-v2-publish");
		await expect(publish).toBeVisible();
		expect(changes).toEqual([]);
		await publish.click();
		await expect(page.getByTestId("report-v2-embed-code")).toHaveValue(
			/\/report\/embed\/21"/,
		);
		await page.getByRole("button", { name: "Unpublish" }).click();
		await expect(publish).toBeVisible();
		// People with view access keep the version selector, without write actions.
		permissions = { generate: false, manage: false, publish: false };
		await page.reload();
		await show();
		await expect(page.getByTestId("report-v2-share")).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Generate again" }),
		).toHaveCount(0);
		await history.selectOption("17");
		await show();
		await expect(history).toHaveValue("17");
		expect(changes).toEqual([{ status: "published" }, { status: "archived" }]);
	});
}
