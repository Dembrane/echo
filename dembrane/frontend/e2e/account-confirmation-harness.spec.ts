import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { renderUnsigned } from "../src/features/accounts/api/fixturePdf";
import {
	accountPage,
	addRoomPersonResponse,
	offerDetail,
	roomPage,
	signResponse,
	whoSignsTask,
} from "../src/features/accounts/contract/fixtures.gen";

const org = "5f1a2b3c-0d4e-4f60-8a71-92b3c4d5e6f7";
const account = `/api/v2/orgs/${org}/account`;
const docPath = `${account}/documents/${offerDetail.id}`;
const session = "c".repeat(64);
const email = "colleague@example.test";
const billingOffer = {
	expires_at: "2099-01-02T01:02:03.000Z",
	id: "3fef77d5-2968-42f2-aed7-bc394554265c",
};
const user = {
	email: "robin@example-town.example",
	emailVerified: true,
	id: "robin",
	is_staff: false,
	name: "Robin",
};
const open = { signing_state: "ready", valid_until: "2099-01-01" } as const;
const outside = {
	...offerDetail,
	...open,
	access: "signer" as const,
	billing_invitation: billingOffer,
	may_name_signer: false,
	signer: {
		email: user.email,
		name: user.name,
		named_at: "2026-09-20T15:02:00.000Z",
		reminded_at: null,
		role: "Director",
	},
};
const actions = {
	room: {
		button: ["Confirm and grant access", "Bevestigen en toegang geven"],
		done: "person-done",
		path: "overview",
		response: {
			...addRoomPersonResponse,
			person: {
				...addRoomPersonResponse.person,
				email,
				name: "Example Colleague",
			},
		},
		submit: `${account}/room/people`,
	},
	sign: {
		button: ["Confirm and sign", "Bevestigen en ondertekenen"],
		done: "sign-result",
		path: `account/documents/${offerDetail.id}/sign`,
		response: signResponse,
		submit: `${docPath}/sign`,
	},
	signer: {
		button: [
			"Confirm signer changes",
			"Wijziging van ondertekenaars bevestigen",
		],
		done: "who-signs-done",
		path: "tasks",
		response: { ...whoSignsTask, status: "done" },
		submit: `${account}/tasks/${whoSignsTask.id}/who-signs`,
	},
} as const;
type Action = keyof typeof actions;

// Exercise the production HTTP client (VITE_ACCOUNTS_FIXTURES=0). Fulfil all
// API responses here, including the code. No API, inbox or sign-in is needed.
async function mockSession(page: Page, kind: Action, method: "totp" | "email") {
	const calls = { accepted: 0, sends: 0, submissions: [] as string[] };
	let checked = false;
	const file =
		kind === "sign" ? Buffer.from(await renderUnsigned(outside)) : null;
	const origin = new URL(test.info().project.use.baseURL as string).origin;
	await page.route("**/*", async (r) => {
		const url = new URL(r.request().url());
		const path = url.pathname;
		if (url.origin !== origin) return r.abort("blockedbyclient");
		if (!path.startsWith("/api/")) return r.continue();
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
		if (path === "/api/v2/support/tickets") return r.fulfill({ json: [] });
		if (path === account)
			return r.fulfill({
				json: {
					...accountPage,
					documents: accountPage.documents.map((d) =>
						d.kind === "offer" ? { ...d, ...open } : d,
					),
				},
			});
		if (path === docPath) {
			if (kind !== "sign")
				return r.fulfill({ json: { ...offerDetail, ...open } });
			return r.fulfill({
				json: calls.accepted
					? { ...outside, signed_at: signResponse.signed_at, status: "signed" }
					: outside,
			});
		}
		if (path === `${docPath}/file` && file)
			return r.fulfill({ body: file, contentType: "application/pdf" });
		if (path === `${account}/room`) return r.fulfill({ json: roomPage });
		if (path === actions[kind].submit) {
			calls.submissions.push(r.request().postData() ?? "");
			if (!checked)
				return r.fulfill({
					json: {
						code: "auth.confirmation_required",
						detail: { method, session },
					},
					status: 403,
				});
			expect(r.request().headers()["x-confirmation-session"]).toBe(session);
			calls.accepted++;
			return r.fulfill({ json: actions[kind].response });
		}
		if (path === "/api/v2/me/confirmation/code") {
			expect(r.request().postDataJSON()).toEqual({ session });
			calls.sends++;
			return calls.sends === 1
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
		return r.abort("blockedbyclient");
	});
	return calls;
}

async function preparePerson(page: Page, signer: boolean) {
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
	const next = page.getByTestId(signer ? "who-signs-next" : "person-next");
	if (signer) {
		await next.click();
		await page.getByTestId("dpia-no").check();
	}
	const review = page.getByTestId(
		signer ? "who-signs-review" : "person-review",
	);
	return { check: () => expect(review).toContainText(email), next };
}

async function checkAccessibility(page: Page, scope?: string) {
	const audit = new AxeBuilder({ page }).withTags([
		"wcag2a",
		"wcag2aa",
		"wcag21a",
		"wcag21aa",
	]);
	if (scope) audit.include(scope);
	const { violations } = await audit.analyze();
	expect(
		violations.map((v) => [
			v.id,
			v.nodes.map((n) => [n.target, n.failureSummary]),
		]),
	).toEqual([]);
}

async function prepareSignature(page: Page, billing: boolean) {
	await page.getByTestId("sign-start").click();
	// The date is prefilled and the VAT number is optional.
	for (const value of [
		"Robin",
		"Test Town",
		"New street 1",
		"",
		"Director",
		"",
	]) {
		const input = page.getByTestId("sign-field-input");
		await expect(input).toBeVisible();
		if (value) await input.fill(value);
		await page.getByTestId("sign-next").click();
	}
	await expect(page.getByTestId("signature-pad")).toBeVisible();
	await page.getByText(/^Typen?$/).click();
	await page.getByTestId("signature-use").click();
	const next = page.getByTestId("sign-submit");
	const choice = page.getByTestId("sign-accept-billing");
	const separate = page.getByTestId("dpa-no");
	await expect(
		page.getByTestId("sign-finish").getByRole("heading"),
	).toBeFocused();
	await expect(choice).not.toBeChecked();
	const reach = async (id: string) => {
		const el = page.getByTestId(id);
		await el.scrollIntoViewIfNeeded();
		await expect(el).toBeInViewport({ ratio: 0.9 });
	};
	await reach("sign-documents");
	await reach("sign-document-terms");
	await next.click();
	await expect(page.getByTestId("dpa-yes")).toBeFocused();
	await separate.check();
	await reach("sign-confirmation");
	await reach("sign-accept-billing");
	if (billing) await choice.check();
	await reach("sign-privacy");
	await reach("sign-submit");
	await checkAccessibility(page, '[data-testid="sign-finish"]');
	return {
		check: async () => {
			await expect(separate).toBeChecked();
			await expect(choice).toBeChecked({ checked: billing });
		},
		next,
	};
}

for (const [locale, width, height, method, billing] of [
	["nl-NL", 320, 640, "email", false],
	["en-US", 390, 844, "totp", true],
	["nl-NL", 1280, 900, "totp", true],
	["en-US", 1280, 900, "email", false],
] as const) {
	test.describe(`${locale} at ${width}px`, () => {
		test.use({
			hasTouch: width < 600,
			locale,
			reducedMotion: "reduce",
			serviceWorkers: "block",
			viewport: { height, width },
		});
		for (const kind of ["room", "signer", "sign"] as const) {
			test(`the ${kind} form survives cancellation and a wrong code, then submits once`, async ({
				page,
			}) => {
				const nl = locale === "nl-NL";
				const action = actions[kind];
				const calls = await mockSession(page, kind, method);
				await page.goto(
					`/e2e/account-harness.html?as=admin&path=/${locale}/o/${org}/${action.path}`,
				);
				const { next, check } =
					kind === "sign"
						? await prepareSignature(page, billing)
						: await preparePerson(page, kind === "signer");
				await check();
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
				await check();
				expect(calls.submissions).toHaveLength(1);
				expect(calls.accepted).toBe(0);
				await next.click();
				await expect(input).toBeFocused();
				await expect(dialog).toContainText(nl ? "10 minuten" : "10 minutes");
				const button = dialog.getByRole("button", {
					name: action.button[nl ? 1 : 0],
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
				// The loading transition moves the label vertically for a moment.
				await expect
					.poll(() =>
						dialog
							.locator("form button, form button span")
							.evaluateAll((buttons) =>
								Math.max(
									...buttons.flatMap((x) => [
										x.scrollWidth - x.clientWidth,
										x.scrollHeight - x.clientHeight,
									]),
								),
							),
					)
					.toBeLessThanOrEqual(1);
				await checkAccessibility(page);
				await input.fill("000000");
				await input.press("Enter");
				await expect(dialog.getByRole("alert")).toBeVisible();
				await expect(input).toHaveValue("");
				expect(calls.submissions).toHaveLength(2);
				await input.fill("543210");
				await button.click();
				await expect(page.getByTestId(action.done)).toBeVisible();
				expect(calls.sends).toBe(method === "email" ? 2 : 0);
				expect(calls.submissions).toHaveLength(3);
				expect(calls.submissions[2]).toBe(calls.submissions[1]);
				expect(calls.accepted).toBe(1);
				if (kind === "sign") {
					for (const submission of calls.submissions) {
						const body = JSON.parse(submission);
						expect(body.dpa_authorised).toBe(false);
						expect(body.accept_billing_invite).toBe(
							billing ? billingOffer.id : undefined,
						);
					}
				}
			});
		}
	});
}
