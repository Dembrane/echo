// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Route, Routes, useLocation, useNavigate } from "react-router";
import { afterEach, beforeAll, expect, vi } from "vitest";
import {
	type Call,
	fakeApi,
	renderAt,
	setupDom,
} from "@/features/support/testing";
import { AdminSettingsRoute } from "@/routes/admin/AdminSettingsRoute";
import access from "./specs/access.feature?raw";
import accounting from "./specs/accounting.feature?raw";
import analytics from "./specs/analytics.feature?raw";
import renewals from "./specs/renewals.feature?raw";
import { runFeature } from "./specs/runFeature";
import sales from "./specs/sales.feature?raw";

beforeAll(setupDom);
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	sessionStorage.clear();
	localStorage.clear();
});

function HistoryControls() {
	const location = useLocation();
	const navigate = useNavigate();
	return (
		<>
			<output data-testid="route">
				{location.pathname}
				{location.search}
			</output>
			<button type="button" onClick={() => navigate(-1)}>
				Browser back
			</button>
		</>
	);
}

const todayPlus = (days: number) =>
	new Date(Date.now() + days * 86400000).toISOString();
function account(id: string, workspace: string, days: number) {
	return {
		account_scope: "organisation",
		active_workspace_count: 1,
		base_price_eur: 200,
		billing_account_id: id,
		is_active: true,
		is_managed: true,
		label: "North Library",
		org_id: `org-${id}`,
		org_name: "North Library",
		payment_mode: "offline",
		seat_count: 2,
		tier: "changemaker",
		tier_expires_at: todayPlus(days),
		total_forecast_eur: 200,
		workspace_count: 1,
		workspaces: [
			{
				audio_hours: 1,
				billing_account_id: id,
				seat_count: 2,
				tier: "changemaker",
				total_forecast_eur: 200,
				workspace_admins: [],
				workspace_id: `ws-${id}`,
				workspace_name: workspace,
			},
		],
	};
}
function invoice(id: string, days: number) {
	return {
		amount_eur: 200,
		channel: "managed",
		currency: "EUR",
		days_overdue: days,
		due_at: todayPlus(-days),
		id,
		invoice_number: `INV-${id}`,
		issued_at: todayPlus(-50),
		org_id: "org-B",
		org_name: "North Library",
		reference: `PO-${id}`,
		status: "overdue",
	};
}
const offer = {
	deal_id: "d1",
	kind: "offer",
	org_id: "org-B",
	org_name: "North Library",
	requires_signature: true,
	status: "viewed",
	total_cents: 5000,
};
const deal = {
	expected_value_cents: 10000,
	kind: "subscription",
	org_id: "org-B",
	org_name: "North Library",
	owner_name: "Jules",
	stage: "qualified",
};
const me = (policies: string[], readOnly: string[]) => ({
	directus_user_id: "user",
	email: "staff@example.test",
	id: "user",
	is_staff: true,
	orgs: [],
	staff_policies: policies,
	staff_read_only: readOnly,
});

function open(
	url: string,
	policies: string[],
	readOnly: string[] = [],
	firstFailure?: "quotes" | "matches" | "invoices",
) {
	let failure = firstFailure;
	const accounts = [
		account("A", "Old workspace", 75),
		account("B", "East branch", 12),
	];
	const calls = fakeApi(({ path }) => {
		if (path === "/v2/me") return me(policies, readOnly);
		if (path.includes("billing-rollup"))
			return {
				accounts,
				cycle_end_exclusive: todayPlus(20),
				cycle_start: todayPlus(-10),
				rows: accounts.flatMap((a) => a.workspaces),
				total_forecast_eur: 400,
			};
		if (path.endsWith("/remind"))
			return { reminded_at: todayPlus(0), reminder_count: 1 };
		if (failure === "invoices" && path.includes("/billing/invoices")) {
			failure = undefined;
			return Response.json({ message: "Unavailable" }, { status: 503 });
		}
		if (path.includes("/billing/invoices"))
			return { invoices: [invoice("100", 10), invoice("200", 45)] };
		if (path.includes("/billing/metrics"))
			return { by_tier: [], monthly_series: [] };
		if (path.includes("/crm/organisations"))
			return {
				organisations: [
					{ id: "org-A", name: "North Library", slug: "old" },
					{ id: "org-B", name: "North Library", slug: "east" },
				],
			};
		if (path.includes("/crm/deals?org_id=")) {
			if (failure === "matches") {
				failure = undefined;
				return { unavailable: true };
			}
			const east = path.endsWith("org-B");
			return {
				deals: [
					{
						...deal,
						id: east ? "d1" : "d9",
						name: "First order",
						org_id: east ? "org-B" : "org-A",
					},
				],
			};
		}
		if (path.includes("/crm/deals"))
			return {
				deals: [
					{ ...deal, id: "d1", name: "First order" },
					{ ...deal, id: "d2", name: "Second order" },
				],
			};
		if (path.includes("/crm/quotes")) {
			if (failure === "quotes") {
				failure = undefined;
				return Response.json({ message: "Unavailable" }, { status: 503 });
			}
			return {
				quotes: [
					{
						...offer,
						id: "q1",
						signed_at: todayPlus(-1),
						title: "Second signature due",
					},
					{
						...offer,
						id: "q2",
						signed_at: todayPlus(-1),
						status: "signed",
						title: "Completed offer",
					},
					{
						...offer,
						id: "q3",
						title: "Old offer",
						valid_until: todayPlus(-2).slice(0, 10),
					},
					{
						...offer,
						id: "q4",
						requires_signature: false,
						title: "For reference",
					},
				],
			};
		}
		if (path.includes("/practitioners"))
			return {
				practitioners: [
					{
						app_user_id: "pat",
						certificate_code: "CERT-02",
						days_until_expiry: 10,
						expires_at: todayPlus(10),
						id: "cert-2",
						status: "active",
						user_name: "Pat Lee",
					},
				],
			};
		if (path.includes("/ai-costs"))
			return {
				accounts: [
					{
						account_scope: "organisation",
						billing_account_id: "B",
						budget_micro_eur: null,
						by_feature: [],
						by_model: [],
						cost_micro_eur: 1000000,
						deleted: false,
						name: "North Library",
						percent_used: null,
						tier: "changemaker",
						unlimited: true,
					},
				],
				by_provider: [],
				deleted_accounts_micro_eur: 0,
				internal_micro_eur: 0,
				period_start: todayPlus(-10),
				unattributed_micro_eur: 0,
			};
		return {
			access: [],
			items: [],
			keys: [],
			people: [],
			policies: [],
			principals: [],
			records: [],
			rows: [],
			systems: [],
			total: 0,
			views: [],
		};
	});
	renderAt(
		`/en-US/staff/${url}`,
		<>
			<HistoryControls />
			<Routes>
				<Route
					path="/:language/staff/workflows/:workflow"
					element={<AdminSettingsRoute />}
				/>
				<Route path="/:language/staff/:tab" element={<AdminSettingsRoute />} />
				<Route path="*" element={<div>Record</div>} />
			</Routes>
		</>,
	);
	return calls;
}

const route = () => screen.getByTestId("route").textContent;
const back = () => fireEvent.click(screen.getByText("Browser back"));
const selected = async (name: RegExp) =>
	expect(
		(await screen.findByRole("tab", { name })).getAttribute("aria-selected"),
	).toBe("true");
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
const clickRow = async (label: string) =>
	fireEvent.click(
		await within(await screen.findByRole("table")).findByText(label),
	);
const checkCalls = async (calls: Call[], pattern: RegExp) =>
	waitFor(() => expect(calls.some((c) => pattern.test(c.path))).toBe(true));

runFeature(sales, () => {
	let unavailable = false;
	let salesCalls: Call[] = [];
	const dialog = () => within(screen.getByRole("dialog"));
	const createDeal = () =>
		dialog().getByRole("button", { name: "Create deal" }) as HTMLButtonElement;
	const separate = () =>
		dialog().getByRole("checkbox", {
			name: /separate deal/i,
		}) as HTMLInputElement;
	return {
		"Given four offers for the same organisation need different follow-up":
			() => open("workflows/sales", ["staff:accounts"]),
		"Given Jules can only read accounts": () => {
			salesCalls = open("deals?new=1", ["staff:accounts"], ["staff:accounts"]);
		},
		"Given only one of two deals at the same organisation has a quote": () => {
			unavailable = false;
		},
		"Given the first check for existing deals fails": () => {
			salesCalls = open("deals", ["staff:accounts"], [], "matches");
		},
		"Given the first quote lookup fails": () => {
			unavailable = true;
		},
		"Then creating a second deal requires a separate decision": () =>
			expect(createDeal().disabled).toBe(true),
		"Then creation is available": () =>
			expect(createDeal().disabled).toBe(false),
		"Then no deal has been written": () =>
			expect(
				writes(salesCalls).filter((call) => call.path.includes("/crm/deals")),
			).toEqual([]),
		"Then the draft stays open and creation is blocked": async () => {
			await dialog().findByRole("button", { name: "Try again" });
			expect(createDeal().disabled).toBe(true);
			expect(
				(dialog().getByLabelText(/Deal name/) as HTMLInputElement).value,
			).toBe(" first   ORDER ");
		},
		"Then the existing deal can be opened instead": async () => {
			const link = await dialog().findByRole("link", {
				name: /Open existing deal/,
			});
			expect(link.getAttribute("href")).toMatch(/staff\/deals\/d1$/);
		},
		"Then the fully signed, expired and information-only offers are absent":
			() =>
				expect(
					screen.queryByText(/Completed offer|Old offer|For reference/),
				).toBeNull(),
		"Then the link names the exact organisation and document": () =>
			expect(route()).toBe("/en-US/staff/accounts/org-B/documents/q1"),
		"Then the old confirmation does not apply": async () => {
			await dialog().findByRole("checkbox", { name: /separate deal/i });
			expect(separate().checked).toBe(false);
			expect(createDeal().disabled).toBe(true);
		},
		"Then the owner has half of their deals quoted": async () =>
			expect(await screen.findByText(/50% quoted/)).toBeTruthy(),
		"Then the partly signed offer is still in the queue": async () =>
			expect(await screen.findByText("Second signature due")).toBeTruthy(),
		"Then the pipeline reappears": () => screen.findByText("First order"),
		"Then the queue offers to try again": () =>
			screen.findByRole("button", { name: /Try again/i }),
		"Then the quotes queue is still open": () => selected(/Quotes awaiting/),
		"Then there is no creation form or stage shortcut": () => {
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(
				screen.queryByRole("button", { name: /New deal|Add deal/ }),
			).toBeNull();
		},
		"When Jules changes the organisation": () =>
			fireEvent.change(dialog().getByLabelText(/Organisation/), {
				target: { value: "org-A" },
			}),
		"When Jules confirms this is a separate deal": () =>
			fireEvent.click(separate()),
		"When Jules goes back": back,
		"When Jules opens quotes awaiting signature": async () =>
			fireEvent.click(
				await screen.findByRole("tab", { name: /Quotes awaiting/ }),
			),
		"When Jules opens the deal board with a link to create a deal":
			async () => {
				const card = await screen.findByText("First order");
				fireEvent.keyDown(card, { key: "ArrowRight", shiftKey: true });
			},
		"When Jules opens the partly signed offer": () =>
			clickRow("Second signature due"),
		"When Jules opens the sales pipeline": () =>
			open(
				"workflows/sales",
				["staff:accounts"],
				[],
				unavailable ? "quotes" : undefined,
			),
		"When Jules retries the lookup": () =>
			fireEvent.click(screen.getByRole("button", { name: /Try again/i })),
		"When Jules starts a deal for the east branch of North Library":
			async () => {
				fireEvent.click(
					await screen.findByRole("button", { name: "New deal" }),
				);
				await screen.findByRole("dialog");
				await dialog().findByRole("option", { name: /North Library.*east/ });
				fireEvent.change(dialog().getByLabelText(/Organisation/), {
					target: { value: "org-B" },
				});
				fireEvent.change(dialog().getByLabelText(/Deal name/), {
					target: { value: " first   ORDER " },
				});
			},
	};
});

runFeature(accounting, () => {
	let calls: Call[] = [];
	let readOnly: string[] = [];
	const start = (url: string) => {
		calls = open(url, ["staff:billing"], readOnly);
	};
	return {
		"Given Sam can change billing": () => {
			readOnly = [];
		},
		"Given Sam can read billing and has no account access": () => {
			readOnly = ["staff:billing"];
		},
		"Given the invoice service is temporarily unavailable": () => {
			readOnly = ["staff:billing"];
		},
		"Then no payment is recorded": () =>
			expect(
				writes(calls).filter((c) =>
					/mark-invoice-paid|issue-invoice/.test(c.path),
				),
			).toHaveLength(0),
		"Then one reminder is logged against that invoice": async () => {
			await checkCalls(calls, /remind/);
			expect(writes(calls).map((c) => c.path)).toEqual([
				"/v2/admin/billing/invoices/200/remind",
			]);
			await within(screen.getByRole("dialog")).findByText("Reminder logged");
		},
		"Then Sam sees an unavailable record and no invoice drawer": async () => {
			await screen.findByText(/invoice is unavailable/i);
			expect(screen.queryByRole("dialog")).toBeNull();
		},
		"Then the invoice queue shows an error without a zero count": async () => {
			await screen.findByText(/Invoices and receivables are unavailable/);
			expect(
				screen.getByRole("tab", { name: /Open & overdue invoices/ })
					.textContent,
			).not.toContain("(0)");
			expect(screen.queryByText(/No open or overdue invoices/)).toBeNull();
		},
		"Then the ledger shows that exact invoice and its reference": () => {
			const dialog = screen.getByRole("dialog");
			expect(dialog.textContent).toContain("INV-200");
			expect(dialog.textContent).toContain("PO-200");
			expect(dialog.textContent).not.toContain("INV-100");
			const query = new URLSearchParams(route()?.split("?")[1]);
			expect(query.get("workflow")).toBe("accounting");
			expect(query.get("invoice_id")).toBe("200");
		},
		"Then the original ageing band is still selected": async () => {
			await screen.findByText("INV-200");
			expect(route()).toContain("age=31-60");
			expect(screen.queryByText("INV-100")).toBeNull();
		},
		"Then the review names North Library and says existing invoices will stay unchanged":
			async () => {
				const dialog = await screen.findByRole("dialog");
				expect(dialog.textContent).toContain("North Library");
				expect(dialog.textContent).toContain("East branch");
				expect(dialog.textContent).not.toContain("Old workspace");
				expect(dialog.textContent).toContain(
					"Existing invoices will stay unchanged",
				);
			},
		"Then the two overdue invoices appear without any payment request":
			async () => {
				await screen.findByText("INV-100");
				expect(screen.getByText("INV-200")).toBeTruthy();
				expect(
					screen.getByRole("tab", { name: /Open & overdue invoices/ })
						.textContent,
				).toContain("(2)");
				expect(
					writes(calls).filter((call) => call.path.includes("/billing/")),
				).toEqual([]);
			},
		"Then there is no payment, reminder or account change": () => {
			expect(
				screen.queryByRole("button", {
					name: /Log reminder|Mark paid|Create paid invoice/,
				}),
			).toBeNull();
			expect(
				screen.queryByRole("link", { name: /Organisation 360/ }),
			).toBeNull();
			expect(writes(calls)).toHaveLength(0);
		},
		"When Sam cancels the review": () =>
			fireEvent.click(
				within(screen.getByRole("dialog")).getByRole("button", {
					name: "Cancel",
				}),
			),
		"When Sam goes back": back,
		"When Sam logs a reminder": () =>
			fireEvent.click(
				within(screen.getByRole("dialog")).getByRole("button", {
					name: "Log reminder",
				}),
			),
		"When Sam opens Accounting": () => {
			calls = open(
				"workflows/accounting",
				["staff:billing"],
				readOnly,
				"invoices",
			);
		},
		"When Sam opens an old link to a missing invoice": () =>
			start("invoices?invoice_id=gone"),
		"When Sam opens the overdue invoice from Accounting": async () => {
			start("workflows/accounting?age=31-60");
			await clickRow("INV-200");
			await screen.findByRole("dialog");
		},
		"When Sam retries the invoice lookup": () =>
			fireEvent.click(screen.getByRole("button", { name: "Try again" })),
		"When Sam reviews a new paid invoice for North Library": async () => {
			start("invoices?view=managed-billing");
			const table = within(await screen.findByRole("table"));
			fireEvent.click(await table.findByText(/North Library.*East branch/));
			fireEvent.click(
				await screen.findByRole("button", { name: "Create paid invoice" }),
			);
		},
	};
});

const subscriptionOpens = async () => {
	const dialog = await screen.findByRole("dialog");
	expect(dialog.textContent).toContain("East branch");
	expect(dialog.textContent).not.toContain("Old workspace");
	expect(route()).toContain("billing_account_id=B");
	expect(
		within(dialog).queryByRole("link", { name: /Organisation 360/ }),
	).toBeNull();
};
runFeature(renewals, () => {
	let policies: string[] = [];
	let calls: Call[] = [];
	return {
		"Given Kim can only read training records": () => {
			policies = ["staff:training"];
		},
		"Given Kim can read billing and has no account access": () => {
			policies = ["staff:billing"];
		},
		"Then its subscription opens with only its own workspaces":
			subscriptionOpens,
		"Then Kim sees that certificate without a revoke button or a customer link":
			async () => {
				const dialog = await screen.findByRole("dialog");
				expect(dialog.textContent).toContain("CERT-02");
				expect(
					within(dialog).queryByRole("button", { name: /Revoke|Renew/ }),
				).toBeNull();
				expect(
					within(dialog).queryByRole("link", { name: /Person 360/ }),
				).toBeNull();
			},
		"Then Kim sees the certificates queue and no billing data": async () => {
			await selected(/Certificates/);
			await checkCalls(calls, /practitioners/);
			expect(calls.some((c) => /billing-rollup|compliance/.test(c.path))).toBe(
				false,
			);
		},
		"Then the invoice shortcut uses the organisation ID": () =>
			expect(
				within(screen.getByRole("dialog"))
					.getByRole("link", { name: /View invoices/ })
					.getAttribute("href"),
			).toContain("invoices?org_id=org-B"),
		"Then the thirty-day queue is still selected": async () => {
			await selected(/Trials/);
			expect(screen.getByRole("radio", { name: "30d" })).toHaveProperty(
				"checked",
				true,
			);
		},
		"When Kim goes back": back,
		"When Kim opens Renewals from an old subscriptions link": () => {
			calls = open("workflows/renewals?tab=subscriptions", policies, policies);
		},
		"When Kim opens the expiring certificate": () => clickRow("Pat Lee"),
		"When Kim selects the account that renews within thirty days": async () => {
			calls = open("workflows/renewals?horizon=30", policies, policies);
			await clickRow("North Library");
		},
	};
});
runFeature(analytics, () => {
	let policies: string[] = [];
	let calls: Call[] = [];
	return {
		"Given Alex can only read billing": () => {
			policies = ["staff:billing"];
		},
		"Given Alex can only read feedback": () => {
			policies = ["staff:feedback"];
		},
		"Then Alex sees the right subscription": subscriptionOpens,
		"Then no billing accounts or AI costs are requested": async () => {
			await checkCalls(calls, /feedback\/responses/);
			expect(calls.some((c) => /ai-costs|billing-rollup/.test(c.path))).toBe(
				false,
			);
		},
		"Then only the cost tab is available": async () => {
			await selected(/AI costs/);
			expect(
				screen.queryByRole("tab", { name: /Response feedback/ }),
			).toBeNull();
		},
		"Then the report does not load the feedback list": async () => {
			await checkCalls(calls, /ai-costs/);
			expect(
				calls.some((c) => /feedback\/responses|billing-rollup/.test(c.path)),
			).toBe(false);
		},
		"Then the response feedback tab is selected": () =>
			selected(/Response feedback/),
		"When Alex opens the account behind that cost": async () =>
			fireEvent.click(
				await screen.findByRole("button", { name: /Open account actions/ }),
			),
		"When Alex opens the cost report": () => {
			calls = open("workflows/analytics", policies, policies);
		},
		"When Alex opens the cost tab from a saved link": () => {
			calls = open("workflows/analytics?tab=ai-costs", policies, policies);
		},
	};
});
runFeature(access, () => {
	let permissions: string[] = [];
	let calls: Call[] = [];
	return {
		"Given Charlie may read grants and has no audit grant": () => {
			permissions = ["staff:grant"];
		},
		"Then Charlie cannot change a grant": () => {
			expect(
				screen.queryByRole("button", {
					name: /Apply staff type|Record quarterly review/,
				}),
			).toBeNull();
			expect(writes(calls)).toHaveLength(0);
		},
		"Then no staff grant is written": () =>
			expect(writes(calls)).toHaveLength(0),
		"Then private visit and audit records are not requested": async () => {
			await checkCalls(calls, /access\/matrix/);
			expect(calls.some((c) => /staff-roster|audit-events/.test(c.path))).toBe(
				false,
			);
			expect(
				screen.queryByRole("tab", {
					name: /Active support sessions|Audit log/,
				}),
			).toBeNull();
		},
		"Then the authorisation matrix is selected": () =>
			selected(/Authorisation matrix/),
		"Then the company stack is selected": async () => {
			await selected(/Company stack/);
			expect(route()).toContain("tab=stack");
		},
		"When Charlie follows an old link to active visits": () => {
			calls = open("workflows/access?tab=sessions", permissions, permissions);
		},
		"When Charlie opens the company stack": async () => {
			calls = open("workflows/access", permissions, permissions);
			fireEvent.click(
				await screen.findByRole("tab", { name: /Company stack/ }),
			);
		},
	};
});
