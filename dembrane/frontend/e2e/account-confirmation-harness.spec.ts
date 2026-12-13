import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
	accountPage,
	addRoomPersonResponse,
	offerDetail,
	roomPage,
	whoSignsTask,
} from "../src/features/accounts/contract/fixtures.gen";

// Exercise the production HTTP client (VITE_ACCOUNTS_FIXTURES=0). Fulfil all
// API responses here, including the code. No API, inbox or sign-in is needed.
for (const [locale, width, height, method] of [
	["nl-NL", 320, 640, "email"],
	["en-US", 390, 844, "totp"],
	["nl-NL", 1280, 900, "totp"],
	["en-US", 1280, 900, "email"],
] as const) {
	test.describe(`${locale} at ${width}px`, () => {
		test.use({
			hasTouch: width < 600,
			locale,
			reducedMotion: "reduce",
			serviceWorkers: "block",
			viewport: { height, width },
		});
		for (const kind of ["room", "signer"] as const) {
			test(`the ${kind} form survives cancellation and a wrong code, then submits once`, async ({
				page,
			}) => {
				const nl = locale === "nl-NL";
				const signer = kind === "signer";
				const review = signer ? "who-signs-review" : "person-review";
				const org = "5f1a2b3c-0d4e-4f60-8a71-92b3c4d5e6f7";
				const account = `/api/v2/orgs/${org}/account`;
				const user = {
					email: "robin@example-town.example",
					emailVerified: true,
					id: "admin",
					is_staff: false,
					name: "Robin",
				};
				const session = "c".repeat(64);
				const email = "colleague@example.test";
				const submissions: string[] = [];
				let sends = 0;
				let checked = false;
				await page.route("**/*", async (r) => {
					const url = new URL(r.request().url());
					const path = url.pathname;
					if (path === "/api/auth/get-session")
						return r.fulfill({
							json: {
								session: {
									expiresAt: "2099-01-01T00:00:00.000Z",
									id: "synthetic",
									userId: user.id,
								},
								user,
							},
						});
					if (path === "/api/v2/me") return r.fulfill({ json: user });
					if (path === "/api/v2/support/tickets")
						return r.fulfill({ json: [] });
					if (path === account)
						return r.fulfill({
							json: {
								...accountPage,
								documents: accountPage.documents.map((d) =>
									d.kind === "offer"
										? {
												...d,
												signing_state: "ready",
												valid_until: "2099-01-01",
											}
										: d,
								),
							},
						});
					if (path === `${account}/documents/${offerDetail.id}`)
						return r.fulfill({
							json: {
								...offerDetail,
								signing_state: "ready",
								valid_until: "2099-01-01",
							},
						});
					if (path === `${account}/room`) return r.fulfill({ json: roomPage });
					if (
						path ===
						(signer
							? `${account}/tasks/${whoSignsTask.id}/who-signs`
							: `${account}/room/people`)
					) {
						submissions.push(r.request().postData() ?? "");
						if (!checked)
							return r.fulfill({
								json: {
									code: "auth.confirmation_required",
									detail: { method, session },
								},
								status: 403,
							});
						expect(r.request().headers()["x-confirmation-session"]).toBe(
							session,
						);
						if (signer)
							return r.fulfill({ json: { ...whoSignsTask, status: "done" } });
						return r.fulfill({
							json: {
								...addRoomPersonResponse,
								person: {
									...addRoomPersonResponse.person,
									email,
									name: "Example Colleague",
								},
							},
						});
					}
					if (path === "/api/v2/me/confirmation/code") {
						expect(r.request().postDataJSON()).toEqual({ session });
						sends++;
						return sends === 1
							? r.fulfill({ json: { ok: true } })
							: r.fulfill({
									json: {
										code: "rate_limit.exceeded",
										params: { retry_after_seconds: 52 },
									},
									status: 429,
								});
					}
					if (path === "/api/v2/me/confirmation/verify") {
						const body = r.request().postDataJSON();
						expect(body.session).toBe(session);
						if (body.code !== "543210")
							return r.fulfill({
								json: { code: "account.otp_invalid" },
								status: 400,
							});
						checked = true;
						return r.fulfill({ json: { ok: true } });
					}
					if (
						url.origin ===
							new URL(test.info().project.use.baseURL as string).origin &&
						!path.startsWith("/api/")
					)
						return r.continue();
					return r.abort("blockedbyclient");
				});
				await page.goto(
					`/e2e/account-harness.html?as=admin&path=/${locale}/o/${org}/${signer ? "tasks" : "overview"}`,
				);
				if (signer) {
					await page.getByTestId("action-who-signs").click();
					await page.getByTestId("signer-choose-offer").press("Enter");
					await page.getByTestId("signer-new").click();
				} else await page.getByTestId("room-add").click();
				await page.getByTestId("person-email").fill(email);
				await page.getByTestId("person-name").fill("Example Colleague");
				await page.getByTestId("person-next").click();
				if (signer) await page.getByTestId("person-job").fill("Director");
				await page.getByTestId("person-next").click();
				const next = page.getByTestId(
					signer ? "who-signs-next" : "person-next",
				);
				if (signer) {
					await next.click();
					await page.getByTestId("dpia-no").check();
				}
				await expect(page.getByTestId(review)).toContainText(email);
				await next.click();
				const dialog = page.getByRole("dialog", {
					name: nl ? "Bevestig je identiteit" : "Confirm your identity",
				});
				const input = dialog.getByLabel(
					nl ? "Zescijferige code" : "Six-digit code",
				);
				await expect(input).toBeFocused();
				if (method === "email")
					await expect(
						dialog.getByText(nl ? /nieuwe code over/i : /new code in/i),
					).toBeVisible();
				await dialog
					.getByRole("button", { name: nl ? "Annuleren" : "Cancel" })
					.click();
				await expect(dialog).toHaveCount(0);
				await expect(page.getByTestId(review)).toContainText(email);
				expect(submissions).toHaveLength(1);
				await next.click();
				await expect(input).toBeFocused();
				await expect(dialog).toContainText(nl ? "10 minuten" : "10 minutes");
				const button = dialog.getByRole("button", {
					name: signer
						? nl
							? "Wijziging van ondertekenaars bevestigen"
							: "Confirm signer changes"
						: nl
							? "Bevestigen en toegang geven"
							: "Confirm and grant access",
				});
				await expect(button).toBeDisabled();
				// Measure the colours once the dialog has finished fading in.
				await page.evaluate(async () => {
					await document.fonts.ready;
					await new Promise((resolve) =>
						requestAnimationFrame(() => requestAnimationFrame(resolve)),
					);
				});
				await expect(dialog).toHaveCSS("opacity", "1");
				expect(
					await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
				).toBeLessThanOrEqual(1);
				expect(
					await dialog
						.locator("form button, form button span")
						.evaluateAll((buttons) =>
							Math.max(
								...buttons.flatMap((x) => [
									x.scrollWidth - x.clientWidth,
									x.scrollHeight - x.clientHeight,
								]),
							),
						),
				).toBeLessThanOrEqual(1);
				const { violations } = await new AxeBuilder({ page })
					.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
					.analyze();
				expect(
					violations.map((v) => [
						v.id,
						v.nodes.map((n) => [n.target, n.failureSummary]),
					]),
				).toEqual([]);
				await input.fill("000000");
				await input.press("Enter");
				await expect(dialog.getByRole("alert")).toBeVisible();
				await expect(input).toHaveValue("");
				expect(submissions).toHaveLength(2);
				await input.fill("543210");
				await button.click();
				await expect(
					page.getByTestId(signer ? "who-signs-done" : "person-done"),
				).toBeVisible();
				expect(sends).toBe(method === "email" ? 2 : 0);
				expect(submissions).toHaveLength(3);
				expect(submissions[2]).toBe(submissions[1]);
			});
		}
	});
}
