// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { MemoryRouter } from "react-router";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { theme } from "@/theme";
import feedbackCases from "../workflows/specs/feedback.feature?raw";
import { runFeature } from "../workflows/specs/runFeature";
import { ComposerTranslationBar } from "./ComposerTranslationBar";
import { Customer360ContextRail } from "./Customer360ContextRail";
import { FeedbackFollowUpBar } from "./FeedbackFollowUpBar";
import { interpolateMacroBody, MacroSlashBar } from "./MacroSlashBar";
import {
	computeSlaBadgeState,
	formatSlaDuration,
	SlaCountdownBadge,
} from "./SlaCountdownBadge";
import {
	type ActiveThreadTranslation,
	TicketTranslationBar,
	TranslatedMessageCaption,
} from "./TicketTranslationBar";
import { TicketTriageToolbar } from "./TicketTriageToolbar";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	if (!window.matchMedia) {
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			value: (query: string) => ({
				addEventListener: () => {},
				addListener: () => {},
				dispatchEvent: () => false,
				matches: false,
				media: query,
				onchange: null,
				removeEventListener: () => {},
				removeListener: () => {},
			}),
			writable: true,
		});
	}
	if (!globalThis.ResizeObserver) {
		globalThis.ResizeObserver = class {
			disconnect() {}
			observe() {}
			unobserve() {}
		};
	}
});

function renderWithProviders(
	ui: ReactNode,
	policies = ["staff:feedback", "staff:support"],
	readOnly: string[] = [],
) {
	const qc = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	qc.setQueryData(["v2", "me"], {
		directus_user_id: "viewer",
		is_staff: true,
		staff_policies: policies,
		staff_read_only: readOnly,
	});
	return render(
		<MemoryRouter initialEntries={["/en/staff/support"]}>
			<I18nProvider i18n={i18n}>
				<QueryClientProvider client={qc}>
					<MantineProvider theme={theme}>{ui}</MantineProvider>
				</QueryClientProvider>
			</I18nProvider>
		</MemoryRouter>,
	);
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	fetchMock = vi.fn();
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("SlaCountdownBadge", () => {
	it("formats durations cleanly and computes countdown, breached, and snoozed states", () => {
		expect(formatSlaDuration(100 * 60_000)).toBe("1h 40m");
		expect(formatSlaDuration(120 * 60_000)).toBe("2h");
		expect(formatSlaDuration(25 * 60_000)).toBe("25m");

		const now = new Date("2026-12-08T10:00:00.000Z");

		expect(
			computeSlaBadgeState(
				{
					slaDueAt: "2026-12-08T11:40:00.000Z",
					status: "waiting_on_dembrane",
				},
				now,
			),
		).toEqual({ kind: "countdown", label: "SLA 1h 40m", urgent: true });

		expect(
			computeSlaBadgeState(
				{
					slaDueAt: "2026-12-08T08:00:00.000Z",
					status: "waiting_on_dembrane",
				},
				now,
			),
		).toEqual({ kind: "breached", label: "SLA breached 2h" });

		const snoozed = computeSlaBadgeState(
			{
				slaDueAt: "2026-12-08T08:00:00.000Z",
				snoozedUntil: "2026-12-09T09:00:00.000Z",
				status: "waiting_on_dembrane",
			},
			now,
		);
		expect(snoozed.kind).toBe("snoozed");
		if (snoozed.kind === "snoozed") {
			expect(snoozed.label).toContain("Snoozed until");
		}

		expect(
			computeSlaBadgeState(
				{
					slaDueAt: "2026-12-08T08:00:00.000Z",
					status: "waiting_on_customer",
				},
				now,
			),
		).toEqual({ kind: "none" });
	});

	it("renders breached pill and hides badge when resolved", () => {
		const now = new Date("2026-12-08T10:00:00.000Z");
		const { rerender } = renderWithProviders(
			<SlaCountdownBadge
				slaDueAt="2026-12-08T08:00:00.000Z"
				status="waiting_on_dembrane"
				now={now}
			/>,
		);
		expect(screen.getByTestId("sla-badge-breached").textContent).toContain(
			"SLA breached 2h",
		);

		rerender(
			<MemoryRouter initialEntries={["/en/staff/support"]}>
				<I18nProvider i18n={i18n}>
					<QueryClientProvider client={new QueryClient()}>
						<MantineProvider theme={theme}>
							<SlaCountdownBadge
								slaDueAt="2026-12-08T08:00:00.000Z"
								status="resolved"
								now={now}
							/>
						</MantineProvider>
					</QueryClientProvider>
				</I18nProvider>
			</MemoryRouter>,
		);
		expect(screen.queryByTestId("sla-badge-breached")).toBeNull();
	});
});

describe("TicketTriageToolbar", () => {
	it("loads ticket meta, creates a label, and sends triage updates", async () => {
		const labels = [
			{ color: "red", id: "lbl-1", name: "Bug", slug: "bug" },
			{ color: "primary", id: "lbl-2", name: "Billing", slug: "billing" },
		];
		const meta = {
			labels: [labels[0]],
			priority: "high",
			sla_due_at: new Date(Date.now() + 90 * 60_000).toISOString(),
			snoozed_until: null,
			status: "waiting_on_dembrane",
			ticket_id: "t-1",
		};

		const patchBodies: unknown[] = [];

		fetchMock.mockImplementation(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				const method = init?.method ?? "GET";
				if (url.endsWith("/v2/admin/support/tickets/t-1/meta")) {
					return jsonResponse({ meta });
				}
				if (url.endsWith("/v2/admin/support/labels") && method === "GET") {
					return jsonResponse({ labels });
				}
				if (url.endsWith("/v2/admin/support/labels") && method === "POST") {
					const body = JSON.parse(String(init?.body ?? "{}"));
					const created = {
						color: body.color ?? "gray",
						id: "lbl-3",
						name: body.name,
						slug: body.slug ?? "vip",
					};
					labels.push(created);
					return jsonResponse({ label: created }, 201);
				}
				if (
					url.endsWith("/v2/admin/support/tickets/t-1/triage") &&
					method === "PATCH"
				) {
					const body = JSON.parse(String(init?.body ?? "{}"));
					patchBodies.push(body);
					if (body.priority) meta.priority = body.priority;
					if (body.label_ids) {
						meta.labels = labels.filter((l) => body.label_ids.includes(l.id));
					}
					if ("snoozed_until" in body) {
						meta.snoozed_until = body.snoozed_until;
					}
					return jsonResponse({ meta });
				}
				return jsonResponse({}, 404);
			},
		);

		renderWithProviders(<TicketTriageToolbar ticketId="t-1" />);

		await waitFor(() => {
			expect(screen.getByText("Bug")).toBeTruthy();
		});
		expect(screen.getByTestId("sla-badge-countdown")).toBeTruthy();

		// Open labels popover and create a new inline label
		fireEvent.click(screen.getByTestId("triage-labels-trigger"));
		await waitFor(() => {
			expect(screen.getByTestId("triage-new-label-button")).toBeTruthy();
		});
		fireEvent.click(screen.getByTestId("triage-new-label-button"));
		fireEvent.change(screen.getByTestId("triage-new-label-input"), {
			target: { value: "VIP" },
		});
		fireEvent.click(screen.getByTestId("triage-create-label-submit"));

		await waitFor(() => {
			expect(
				patchBodies.some((b) =>
					Array.isArray((b as { label_ids?: string[] }).label_ids),
				),
			).toBe(true);
		});

		// Snooze for later today
		fireEvent.click(screen.getByTestId("triage-snooze-trigger"));
		await waitFor(() => {
			expect(screen.getByTestId("snooze-later-today")).toBeTruthy();
		});
		fireEvent.click(screen.getByTestId("snooze-later-today"));

		await waitFor(() => {
			expect(
				patchBodies.some(
					(b) =>
						typeof (b as { snoozed_until?: unknown }).snoozed_until ===
						"string",
				),
			).toBe(true);
		});
	});
});

describe("MacroSlashBar", () => {
	it("interpolates requester, organisation, and workspace variables", () => {
		const out = interpolateMacroBody(
			"Hi {{requester_name}}, we checked {{workspace_name}} for {{ org_name }}.",
			{
				orgName: "Gemeente Utrecht",
				requesterName: "Sanne",
				workspaceName: "City Dialogue",
			},
		);
		expect(out).toBe(
			"Hi Sanne, we checked City Dialogue for Gemeente Utrecht.",
		);
	});

	it("applies a selected macro with interpolated body and metadata", async () => {
		const macros = [
			{
				body: "Hello {{requester_name}} from {{org_name}} ({{workspace_name}}).",
				id: "m-1",
				set_category: "billing",
				set_priority: "high",
				set_status: "waiting_on_customer",
				shortcut: "/billing-check",
				title: "Billing check",
				visibility: "public",
			},
		];

		fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.endsWith("/v2/admin/support/macros")) {
				return jsonResponse({ macros });
			}
			return jsonResponse({}, 404);
		});

		const onApply = vi.fn();
		renderWithProviders(
			<MacroSlashBar
				requesterName="Sanne"
				orgName="Gemeente Utrecht"
				workspaceName="Citizen Assembly"
				onApplyMacro={onApply}
			/>,
		);

		fireEvent.click(screen.getByTestId("macro-picker-trigger"));
		await waitFor(() => {
			expect(screen.getByTestId("macro-option-/billing-check")).toBeTruthy();
		});
		fireEvent.click(screen.getByTestId("macro-option-/billing-check"));

		expect(onApply).toHaveBeenCalledWith({
			body: "Hello Sanne from Gemeente Utrecht (Citizen Assembly).",
			set_category: "billing",
			set_priority: "high",
			set_status: "waiting_on_customer",
			visibility: "public",
		});
	});

	it("creates and deletes canned responses inline inside the unified Canned responses popover without macro copy", async () => {
		const responses = [
			{
				body: "Old response body",
				id: "m-1",
				set_category: null,
				set_priority: null,
				set_status: null,
				shortcut: "/old",
				title: "Old response",
				visibility: "public",
			},
		];

		fetchMock.mockImplementation(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				const method = init?.method ?? "GET";
				if (url.endsWith("/v2/admin/support/macros") && method === "GET") {
					return jsonResponse({ macros: [...responses] });
				}
				if (url.endsWith("/v2/admin/support/macros") && method === "POST") {
					const body = JSON.parse(String(init?.body ?? "{}"));
					const created = {
						...body,
						id: "m-2",
						shortcut: body.shortcut.startsWith("/")
							? body.shortcut
							: `/${body.shortcut}`,
					};
					responses.push(created);
					return jsonResponse(created, 201);
				}
				if (
					url.endsWith("/v2/admin/support/macros/m-1") &&
					method === "DELETE"
				) {
					const idx = responses.findIndex((m) => m.id === "m-1");
					if (idx >= 0) responses.splice(idx, 1);
					return jsonResponse({ id: "m-1", status: "ok" });
				}
				return jsonResponse({}, 404);
			},
		);

		const { container } = renderWithProviders(
			<MacroSlashBar onApplyMacro={vi.fn()} />,
		);

		// Only one button exists: no separate Manage macros trigger.
		expect(screen.queryByTestId("manage-macros-trigger")).toBeNull();
		expect(container.textContent?.toLowerCase()).not.toContain("macro");

		fireEvent.click(screen.getByTestId("macro-picker-trigger"));
		await waitFor(() => {
			expect(screen.getByTestId("canned-responses-edit-toggle")).toBeTruthy();
		});
		expect(document.body.textContent?.toLowerCase()).not.toContain("macro");

		fireEvent.click(screen.getByTestId("canned-responses-edit-toggle"));
		await waitFor(() => {
			expect(screen.getByTestId("macro-new-button")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("macro-new-button"));
		fireEvent.change(screen.getByTestId("macro-shortcut-input"), {
			target: { value: "welcome" },
		});
		fireEvent.change(screen.getByTestId("macro-title-input"), {
			target: { value: "Welcome reply" },
		});
		fireEvent.change(screen.getByTestId("macro-body-input"), {
			target: { value: "Welcome {{requester_name}}" },
		});
		fireEvent.click(screen.getByTestId("macro-save-button"));

		await waitFor(() => {
			expect(screen.getByText(/Welcome reply/)).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("macro-delete-m-1"));
		await waitFor(() => {
			expect(screen.queryByTestId("macro-delete-m-1")).toBeNull();
		});
	});
});

describe("Customer360ContextRail", () => {
	it("renders Person 360, certification, Organisation 360, shared workspace, ticket counts, and negative feedback", async () => {
		fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.endsWith("/v2/admin/support/tickets/t-42/customer-card")) {
				// The shape GET /customer-card answers with (staff-parity.integration.test.ts).
				return jsonResponse({
					open_ticket_count: 2,
					organisation: {
						is_partner: false,
						name: "Gemeente Utrecht",
						org_id: "org-9",
						shared_workspace_id: "ws-shared-1",
						tier: "changemaker",
						workspace_count: 4,
					},
					recent_negative_feedback: [
						{
							comment: "Summary missed two workshop themes",
							created_at: "2026-12-07T14:00:00.000Z",
							id: "fb-1",
							reasons: ["incomplete"],
						},
					],
					requester: {
						app_user_id: "user-7",
						cert_expires_at: null,
						certified: true,
						display_name: "Sanne de Vries",
						email: "sanne@utrecht.nl",
						user_id: "directus-7",
					},
					resolved_ticket_count: 11,
				});
			}
			return jsonResponse({}, 404);
		});

		renderWithProviders(
			<Customer360ContextRail
				ticketId="t-42"
				extraSlot={<div data-testid="extra-slot">Extra note</div>}
			/>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("customer-360-rail")).toBeTruthy();
		});

		expect(screen.getByText("Sanne de Vries")).toBeTruthy();
		expect(
			screen.getByTestId("customer-360-certification").textContent,
		).toContain("Certified");
		expect(
			screen.getByTestId("customer-360-person-link").getAttribute("href"),
		).toContain("/staff/people/user-7");

		expect(screen.getByText("Gemeente Utrecht")).toBeTruthy();
		expect(screen.getByTestId("customer-360-org-tier").textContent).toBe(
			"changemaker",
		);
		expect(screen.getByTestId("customer-360-workspace-count").textContent).toBe(
			"4 workspaces",
		);
		expect(
			screen.getByTestId("customer-360-org-link").getAttribute("href"),
		).toContain("/staff/accounts/org-9");
		expect(
			screen
				.getByTestId("customer-360-shared-workspace-link")
				.getAttribute("href"),
		).toContain("/w/ws-shared-1");

		expect(screen.getByTestId("customer-360-open-count").textContent).toBe("2");
		expect(screen.getByTestId("customer-360-resolved-count").textContent).toBe(
			"11",
		);
		expect(screen.getByText("Summary missed two workshop themes")).toBeTruthy();
		expect(screen.getByTestId("extra-slot")).toBeTruthy();
	});
});

describe("FeedbackFollowUpBar", () => {
	it("marks feedback reviewed and creates a linked follow-up support ticket", async () => {
		// The shapes the triage routes answer with (triage.integration.test.ts).
		let state: { triage_status: string; linked_ticket_id: string | null } = {
			linked_ticket_id: null,
			triage_status: "untriaged",
		};

		const calls: { method: string; url: string; body?: unknown }[] = [];

		fetchMock.mockImplementation(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				const method = init?.method ?? "GET";
				const body = init?.body ? JSON.parse(String(init.body)) : undefined;
				calls.push({ body, method, url });

				if (
					url.includes("/v2/admin/response-feedback/triage-states?ids=fb-99")
				) {
					return jsonResponse({ "fb-99": state });
				}
				if (
					url.endsWith("/v2/admin/response-feedback/fb-99/triage") &&
					method === "PATCH"
				) {
					state = {
						...state,
						linked_ticket_id:
							body.linked_ticket_id !== undefined
								? body.linked_ticket_id
								: state.linked_ticket_id,
						triage_status: body.triage_status,
					};
					return jsonResponse({
						id: "fb-99",
						reviewed_by: "staff-1",
						...state,
					});
				}
				if (url.endsWith("/v2/admin/support/tickets") && method === "POST") {
					return jsonResponse({
						id: "ticket-500",
						number: 500,
						subject: body.subject,
					});
				}
				return jsonResponse({}, 404);
			},
		);

		renderWithProviders(
			<FeedbackFollowUpBar
				feedbackId="fb-99"
				userEmail="host@utrecht.nl"
				workspaceId="ws-1"
				comment="Citations were missing"
			/>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("feedback-triage-status").textContent).toBe(
				"Untriaged",
			);
		});

		// Mark reviewed
		fireEvent.click(screen.getByTestId("feedback-mark-reviewed"));
		await waitFor(() => {
			expect(screen.getByTestId("feedback-triage-status").textContent).toBe(
				"Reviewed",
			);
		});

		// Create follow-up ticket
		fireEvent.click(
			await screen.findByTestId("feedback-create-ticket-trigger"),
		);
		await waitFor(() => {
			expect(screen.getByTestId("feedback-ticket-submit")).toBeTruthy();
		});
		fireEvent.click(screen.getByTestId("feedback-ticket-submit"));

		await waitFor(() => {
			expect(screen.getByTestId("feedback-triage-status").textContent).toBe(
				"Ticket opened",
			);
		});

		const linkedAnchor = screen.getByTestId("feedback-linked-ticket-link");
		expect(linkedAnchor.getAttribute("href")).toContain(
			"/staff/support/ticket-500",
		);
		expect(
			calls.some(
				(c) =>
					c.method === "POST" && c.url.endsWith("/v2/admin/support/tickets"),
			),
		).toBe(true);
		expect(
			calls.some(
				(c) =>
					c.method === "PATCH" &&
					c.url.endsWith("/v2/admin/response-feedback/fb-99/triage") &&
					(c.body as { linked_ticket_id?: string })?.linked_ticket_id ===
						"ticket-500",
			),
		).toBe(true);
	});

	it("shows inline error on failure and reuses the same clientTicketId on retry within the same modal open", async () => {
		const ticketPostIds: string[] = [];
		let attempts = 0;

		fetchMock.mockImplementation(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input.toString();
				const method = (init?.method ?? "GET").toUpperCase();
				const body = init?.body ? JSON.parse(String(init.body)) : null;

				if (url.includes("/v2/admin/response-feedback/triage-states")) {
					return jsonResponse({ states: {} });
				}
				if (url.endsWith("/v2/admin/support/tickets") && method === "POST") {
					attempts += 1;
					const postedId = (body as { id?: string })?.id ?? "";
					ticketPostIds.push(postedId);
					if (attempts === 1) {
						return jsonResponse({ detail: "Temporary upstream failure" }, 503);
					}
					return jsonResponse({
						id: "ticket-retry-1",
						number: 501,
						subject: (body as { subject?: string })?.subject ?? "",
					});
				}
				if (
					url.endsWith("/v2/admin/response-feedback/fb-retry/triage") &&
					method === "PATCH"
				) {
					return jsonResponse({
						triage: {
							feedback_id: "fb-retry",
							linked_ticket_id: "ticket-retry-1",
							triage_status: "ticket_opened",
						},
					});
				}
				return jsonResponse({}, 404);
			},
		);

		renderWithProviders(
			<FeedbackFollowUpBar
				comment="Needs follow-up"
				feedbackId="fb-retry"
				userEmail="sara@utrecht.nl"
			/>,
		);

		fireEvent.click(
			await screen.findByTestId("feedback-create-ticket-trigger"),
		);
		await waitFor(() => {
			expect(screen.getByTestId("feedback-ticket-submit")).toBeTruthy();
		});

		// First attempt fails -> modal stays open and displays inline alert
		fireEvent.click(screen.getByTestId("feedback-ticket-submit"));
		await waitFor(() => {
			expect(screen.getByTestId("feedback-ticket-error")).toBeTruthy();
		});

		// Retry inside the same modal open -> sends exact same idempotent clientTicketId
		fireEvent.click(screen.getByTestId("feedback-ticket-submit"));
		await waitFor(() => {
			expect(screen.queryByTestId("feedback-ticket-error")).toBeNull();
		});

		expect(ticketPostIds).toHaveLength(2);
		expect(ticketPostIds[0]).toBeTruthy();
		expect(ticketPostIds[1]).toBe(ticketPostIds[0]);
	});
});

describe("TicketTranslationBar", () => {
	it("translates inbound threads to English, toggles English and Original, and prompts Refresh translation on new messages", async () => {
		const calls: { body: unknown; method: string; url: string }[] = [];
		let cachedTranslation: {
			detected_language_code: string;
			detected_language_name: string;
			messages_en: Record<string, string>;
			subject_en: string;
			translated_at: string;
		} | null = null;

		fetchMock.mockImplementation(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input.toString();
				const method = (init?.method ?? "GET").toUpperCase();
				const body = init?.body ? JSON.parse(String(init.body)) : null;
				calls.push({ body, method, url });

				if (
					url.endsWith("/v2/admin/support/tickets/ticket-nl-1/translation") &&
					method === "GET"
				) {
					return jsonResponse({
						cached: cachedTranslation,
						client_locale: "nl-NL",
						ticket_id: "ticket-nl-1",
					});
				}

				if (
					url.endsWith(
						"/v2/admin/support/tickets/ticket-nl-1/translate-thread",
					) &&
					method === "POST"
				) {
					cachedTranslation = {
						detected_language_code: "nl",
						detected_language_name: "Dutch",
						messages_en: {
							"msg-1": "The upload stops at eighty percent in our project.",
						},
						subject_en: "Upload stuck in municipality project",
						translated_at: "2026-12-08T10:05:00.000Z",
					};
					return jsonResponse({
						cached: cachedTranslation,
						client_locale: "nl-NL",
						from_cache: false,
						ticket_id: "ticket-nl-1",
					});
				}

				return jsonResponse({}, 404);
			},
		);

		function ThreadHarness({ messageIds }: { messageIds: string[] }) {
			const [active, setActive] = useState<ActiveThreadTranslation | null>(
				null,
			);
			const originalSubject = "Upload loopt vast in gemeenteproject";
			const originalMsg =
				"Het uploaden stopt bij tachtig procent in ons project.";
			const shownSubject =
				active?.viewMode === "english" && active.subjectEn
					? active.subjectEn
					: originalSubject;
			const shownBody =
				active?.viewMode === "english" && active.messagesEn["msg-1"]
					? active.messagesEn["msg-1"]
					: originalMsg;
			return (
				<div>
					<h2 data-testid="subject-heading">{shownSubject}</h2>
					<TicketTranslationBar
						clientLocale="nl-NL"
						messageIds={messageIds}
						onTranslationChange={setActive}
						subject={originalSubject}
						ticketId="ticket-nl-1"
					/>
					<div data-testid="customer-msg-body">{shownBody}</div>
					{active?.viewMode === "english" && (
						<TranslatedMessageCaption
							languageName={active.detectedLanguageName}
						/>
					)}
				</div>
			);
		}

		renderWithProviders(<ThreadHarness messageIds={["msg-1"]} />);

		// Automatically triggers translation on mount without requiring a manual button click.
		await waitFor(() => {
			expect(screen.getByTestId("subject-heading").textContent).toBe(
				"Upload stuck in municipality project",
			);
		});
		expect(screen.getByTestId("ticket-language-badge").textContent).toBe(
			"Dutch",
		);
		expect(screen.getByTestId("customer-msg-body").textContent).toBe(
			"The upload stops at eighty percent in our project.",
		);
		expect(screen.getByTestId("translated-message-caption").textContent).toBe(
			"Translated from Dutch",
		);
		// No bulky duplicate Subject (English) row.
		expect(screen.queryByTestId("ticket-translated-subject")).toBeNull();

		// Inline translate icon toggles to Original view and back to English.
		const toggleBtn = screen.getByTestId("toggle-subject-translation");
		expect(toggleBtn.getAttribute("aria-pressed")).toBe("false");

		fireEvent.click(toggleBtn);
		await waitFor(() => {
			expect(screen.getByTestId("subject-heading").textContent).toBe(
				"Upload loopt vast in gemeenteproject",
			);
			expect(screen.getByTestId("customer-msg-body").textContent).toBe(
				"Het uploaden stopt bij tachtig procent in ons project.",
			);
		});
		expect(toggleBtn.getAttribute("aria-pressed")).toBe("true");

		fireEvent.click(toggleBtn);
		await waitFor(() => {
			expect(screen.getByTestId("subject-heading").textContent).toBe(
				"Upload stuck in municipality project",
			);
			expect(screen.getByTestId("customer-msg-body").textContent).toBe(
				"The upload stops at eighty percent in our project.",
			);
		});

		const postCalls = calls.filter(
			(c) =>
				c.method === "POST" &&
				c.url.endsWith(
					"/v2/admin/support/tickets/ticket-nl-1/translate-thread",
				),
		);
		expect(postCalls).toHaveLength(1);
	});

	it("falls back to original text with a tiny retry icon when auto-translation fails", async () => {
		let attempts = 0;
		fetchMock.mockImplementation(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input.toString();
				const method = (init?.method ?? "GET").toUpperCase();
				if (
					url.endsWith("/v2/admin/support/tickets/ticket-fr-err/translation") &&
					method === "GET"
				) {
					return jsonResponse({
						cached: null,
						client_locale: "fr-FR",
						ticket_id: "ticket-fr-err",
					});
				}
				if (
					url.endsWith(
						"/v2/admin/support/tickets/ticket-fr-err/translate-thread",
					) &&
					method === "POST"
				) {
					attempts += 1;
					return jsonResponse({ message: "LLM offline" }, 503);
				}
				return jsonResponse({}, 404);
			},
		);

		renderWithProviders(
			<TicketTranslationBar
				clientLocale="fr-FR"
				messageIds={["m-1"]}
				subject="Export impossible"
				ticketId="ticket-fr-err"
			/>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("retry-translation-button")).toBeTruthy();
		});
		expect(screen.getByTestId("ticket-language-badge").textContent).toBe(
			"French",
		);
		expect(attempts).toBe(1);
	});
});

describe("ComposerTranslationBar", () => {
	it("defaults Auto-translate ON for non-English tickets, previews with back-translation check, sends translated text, and sends raw text when toggled OFF", async () => {
		const calls: { body: unknown; method: string; url: string }[] = [];
		const sentBodies: string[] = [];

		fetchMock.mockImplementation(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input.toString();
				const method = (init?.method ?? "GET").toUpperCase();
				const body = init?.body ? JSON.parse(String(init.body)) : null;
				calls.push({ body, method, url });

				if (
					url.endsWith("/v2/admin/support/tickets/ticket-de-2/translation") &&
					method === "GET"
				) {
					return jsonResponse({
						cached: null,
						client_locale: "de-DE",
						ticket_id: "ticket-de-2",
					});
				}

				if (
					url.endsWith(
						"/v2/admin/support/tickets/ticket-de-2/translate-reply",
					) &&
					method === "POST"
				) {
					return jsonResponse({
						back_translation_en:
							"Hello Anna, we fixed the transcript export in your workspace.",
						target_language_code: "de",
						target_language_name: "German",
						translated_body:
							"Hallo Anna, wir haben den Transkript-Export in Ihrem Arbeitsbereich behoben.",
					});
				}

				return jsonResponse({}, 404);
			},
		);

		const originalEnglish =
			"Hi Anna, we fixed the transcript export in your workspace.";

		function ComposerHarness() {
			const [replyBody, setReplyBody] = useState(originalEnglish);
			return (
				<div>
					<textarea
						aria-label="Reply draft"
						data-testid="reply-draft"
						onChange={(e) => setReplyBody(e.currentTarget.value)}
						value={replyBody}
					/>
					<ComposerTranslationBar
						body={replyBody}
						clientLocale="de-DE"
						onBodyChange={setReplyBody}
						onSend={(text) => sentBodies.push(text)}
						ticketId="ticket-de-2"
					/>
				</div>
			);
		}

		renderWithProviders(<ComposerHarness />);

		const toggle = (await screen.findByTestId(
			"auto-translate-toggle",
		)) as HTMLInputElement;
		expect(toggle.checked).toBe(true);
		expect(screen.getByText("Auto-translate to German")).toBeTruthy();

		// First click: Preview translation
		fireEvent.click(screen.getByTestId("preview-translation-button"));

		await waitFor(() => {
			expect(screen.getByTestId("translated-reply-preview").textContent).toBe(
				"Hallo Anna, wir haben den Transkript-Export in Ihrem Arbeitsbereich behoben.",
			);
		});
		expect(screen.getByTestId("back-translation-text").textContent).toBe(
			"Hello Anna, we fixed the transcript export in your workspace.",
		);
		expect(screen.getByTestId("send-translated-button").textContent).toContain(
			"Send in German",
		);

		// Clicking Edit English closes preview and keeps original English intact
		fireEvent.click(screen.getByTestId("edit-english-button"));
		expect(screen.queryByTestId("reply-translation-preview")).toBeNull();
		expect(
			(screen.getByTestId("reply-draft") as HTMLTextAreaElement).value,
		).toBe(originalEnglish);

		// Preview again and send in German
		fireEvent.click(screen.getByTestId("preview-translation-button"));
		await waitFor(() => {
			expect(screen.getByTestId("send-translated-button")).toBeTruthy();
		});
		fireEvent.click(screen.getByTestId("send-translated-button"));
		expect(sentBodies).toEqual([
			"Hallo Anna, wir haben den Transkript-Export in Ihrem Arbeitsbereich behoben.",
		]);

		// Turn Auto-translate OFF -> sends raw text immediately without calling translation
		const callsBeforeRaw = calls.filter((c) =>
			c.url.endsWith("/translate-reply"),
		).length;
		fireEvent.click(toggle);
		expect(toggle.checked).toBe(false);
		fireEvent.change(screen.getByTestId("reply-draft"), {
			target: { value: "Hallo Anna, alles klar!" },
		});
		fireEvent.click(screen.getByTestId("send-raw-button"));
		expect(sentBodies.at(-1)).toBe("Hallo Anna, alles klar!");
		expect(calls.filter((c) => c.url.endsWith("/translate-reply")).length).toBe(
			callsBeforeRaw,
		);
	});

	it("stays hidden for English tickets", async () => {
		fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/v2/admin/support/tickets/ticket-en-1/translation")) {
				return jsonResponse({
					cached: null,
					client_locale: "en-US",
					ticket_id: "ticket-en-1",
				});
			}
			return jsonResponse({}, 404);
		});

		renderWithProviders(
			<ComposerTranslationBar
				body="Hello there"
				clientLocale="en-US"
				ticketId="ticket-en-1"
			/>,
		);

		await waitFor(() => {
			expect(screen.queryByTestId("auto-translate-toggle")).toBeNull();
		});
	});
});

runFeature(feedbackCases, () => {
	const tickets: Record<string, unknown>[] = [];
	let links = 0;
	let failLink = false;
	let unavailable = false;
	let reader = false;
	const show = () => {
		let linked = reader;
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			if (url.includes("/triage-states?"))
				return unavailable
					? jsonResponse({}, 503)
					: jsonResponse({
							sample: {
								linked_ticket_id: linked ? "test-ticket" : null,
								triage_status: linked ? "ticket_opened" : "untriaged",
							},
						});
			if (url.endsWith("/tickets") && init?.method === "POST") {
				tickets.push(JSON.parse(String(init.body)));
				return jsonResponse({ id: "test-ticket", number: 533 }, 201);
			}
			if (url.endsWith("/sample/triage") && init?.method === "PATCH") {
				links += 1;
				if (failLink && links === 1) return jsonResponse({}, 503);
				linked = true;
				return jsonResponse({
					feedback_id: "sample",
					linked_ticket_id: "test-ticket",
					triage_status: "ticket_opened",
				});
			}
			return jsonResponse({}, 404);
		});
		renderWithProviders(
			<FeedbackFollowUpBar
				feedbackId="sample"
				comment="Private evaluation details"
				userEmail="user@example.test"
				workspaceId="ws-one"
			/>,
			reader ? ["staff:feedback"] : ["staff:feedback", "staff:support"],
			reader ? ["staff:feedback"] : [],
		);
	};
	const field = (part: string) =>
		screen.getByTestId(`feedback-ticket-${part}-input`) as HTMLInputElement;
	const switchAudience = () =>
		fireEvent.click(screen.getByRole("checkbox", { name: /Internal ticket/ }));
	const submit = () =>
		fireEvent.click(screen.getByTestId("feedback-ticket-submit"));
	return {
		"Given a feedback comment contains private details": () => show(),
		"Given Jules can only read feedback": () => {
			reader = true;
		},
		"Given the first attempt to link a ticket will fail": () => {
			failLink = true;
			show();
		},
		"Given the ticket status cannot be checked": () => {
			unavailable = true;
		},
		"Then each audience has kept its own text": () => {
			expect(field("body").value).toBe("Private evaluation details");
			switchAudience();
			expect(field("subject").value).toBe("A question");
			expect(field("body").value).toBe("May we look into the issue?");
		},
		"Then one internal ticket exists and the link succeeds on the second attempt":
			async () => {
				expect(
					(
						await screen.findByTestId("feedback-linked-ticket-link")
					).getAttribute("href"),
				).toContain("/staff/support/test-ticket");
				expect(tickets).toHaveLength(1);
				expect(tickets[0]).toMatchObject({
					internal: true,
					requester_email: null,
					workspace_id: null,
				});
				expect(links).toBe(2);
			},
		"Then only a lookup retry is offered": async () => {
			await screen.findByRole("button", { name: "Try again" });
			expect(screen.getAllByRole("button")).toHaveLength(1);
			expect(tickets).toHaveLength(0);
		},
		"Then only the new message is shared with the requester": async () => {
			await screen.findByTestId("feedback-linked-ticket-link");
			expect(tickets).toEqual([
				{
					body: "May we look into the issue?",
					id: expect.any(String),
					internal: false,
					requester_email: "user@example.test",
					subject: "A question",
					workspace_id: "ws-one",
				},
			]);
		},
		"Then the comment is in an internal draft": () => {
			expect(field("body").value).toBe("Private evaluation details");
			expect(screen.queryByTestId("feedback-ticket-email-input")).toBeNull();
		},
		"Then the form identifies the created ticket and offers a link retry":
			async () => {
				expect(
					(await screen.findByTestId("feedback-ticket-error")).textContent,
				).toContain("#533");
				expect(
					screen.getByTestId("feedback-ticket-submit").textContent,
				).toContain("Retry link");
				expect(field("body").disabled).toBe(true);
			},
		"Then the status is visible without a support link or write actions":
			async () => {
				expect(
					(await screen.findByTestId("feedback-triage-status")).textContent,
				).toBe("Ticket opened");
				expect(screen.queryByTestId("feedback-linked-ticket-link")).toBeNull();
				expect(screen.queryByRole("button")).toBeNull();
			},
		"Then the subject and message are blank and the requester is visible":
			() => {
				expect(field("subject").value).toBe("");
				expect(field("body").value).toBe("");
				expect(field("email").value).toBe("user@example.test");
				expect(
					(screen.getByTestId("feedback-ticket-submit") as HTMLButtonElement)
						.disabled,
				).toBe(true);
			},
		"When creates the internal ticket": submit,
		"When Jules creates the customer ticket": submit,
		"When Jules retries the link": submit,
		"When Jules starts a follow-up ticket": async () => {
			fireEvent.click(
				await screen.findByTestId("feedback-create-ticket-trigger"),
			);
			await screen.findByTestId("feedback-ticket-submit");
		},
		"When Jules switches to a customer ticket": switchAudience,
		"When Jules views feedback linked to a support ticket": show,
		"When Jules views the feedback": show,
		"When Jules writes a new message and checks the internal draft": () => {
			fireEvent.change(field("subject"), { target: { value: "A question" } });
			fireEvent.change(field("body"), {
				target: { value: "May we look into the issue?" },
			});
			switchAudience();
		},
	};
});
