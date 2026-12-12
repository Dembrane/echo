import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { type InitialEntry, MemoryRouter } from "react-router";
import { vi } from "vitest";
import type { CustomerMessage, CustomerTicket } from "./api";
import type { StaffMessage, StaffTicket } from "./staff/api";

export function setupDom() {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia ??= ((media: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
	Element.prototype.scrollIntoView ??= () => {};
	URL.createObjectURL ??= () => "blob:preview";
	URL.revokeObjectURL ??= () => {};
	globalThis.ResizeObserver ??= class {
		disconnect() {}
		observe() {}
		unobserve() {}
	} as unknown as typeof ResizeObserver;
}

export type Call = { method: string; path: string; body: unknown };

export const png = (name: string) =>
	new File(["png"], name, { type: "image/png" });

// Multipart as sent: text fields as they are, images by file name.
function formBody(form: FormData) {
	const out: Record<string, unknown> = Object.create(null);
	for (const [k, v] of form.entries())
		if (v instanceof File)
			out[k] = [...((out[k] as string[] | undefined) ?? []), v.name];
		else out[k] = v;
	return out;
}

export function fakeApi(answer: (call: Call) => unknown) {
	const calls: Call[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const { pathname, search } = new URL(url, "http://localhost");
			const call = {
				body:
					init?.body instanceof FormData
						? formBody(init.body)
						: init?.body
							? JSON.parse(String(init.body))
							: undefined,
				method: init?.method ?? "GET",
				path: pathname.slice(pathname.indexOf("/v2/")) + search,
			};
			calls.push(call);
			// A promise answers when the test resolves it, like a slow request.
			const out = await answer(call);
			return out instanceof Response
				? out
				: new Response(JSON.stringify(out), {
						headers: { "Content-Type": "application/json" },
					});
		}),
	);
	return calls;
}

export function renderAt(url: InitialEntry, ui: ReactNode) {
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<QueryClientProvider
					client={
						new QueryClient({ defaultOptions: { queries: { retry: false } } })
					}
				>
					<MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

export const message = (
	over: Partial<CustomerMessage> = {},
): CustomerMessage => ({
	attachments: [],
	author_name: null,
	body: "The upload stops at 80%.",
	created_at: "2026-11-24T10:00:00.000Z",
	from: "customer",
	id: "0199a1bd-0000-7000-8000-0000000000b1",
	mine: true,
	...over,
});

export const ticket = (over: Partial<CustomerTicket> = {}): CustomerTicket => ({
	created_at: "2026-11-24T10:00:00.000Z",
	id: "0199a1bd-0000-7000-8000-0000000000a1",
	kind: "request",
	messages: [message()],
	mine: true,
	number: 12,
	org: { id: "0199a1bd-0000-7000-8000-0000000000c1", name: "Testdorp" },
	requester_name: null,
	resolved_at: null,
	scope: "workspace",
	source: "app",
	status: "waiting_on_dembrane",
	subject: "Upload stuck",
	suggested_category: "problem",
	unread: false,
	updated_at: "2026-11-24T11:00:00.000Z",
	workspace: {
		id: "0199a1bd-0000-7000-8000-0000000000d1",
		name: "Gemeente Testdorp",
	},
	...over,
});

export const STAFF_ID = "0199a1bd-0000-7000-8000-0000000000e1";
export const REQUESTER_ID = "0199a1bd-0000-7000-8000-0000000000f1";

export const staffMessage = (
	over: Partial<StaffMessage> = {},
): StaffMessage => ({
	...message({ author_name: "Ada Lovelace", mine: false }),
	visibility: "public",
	...over,
});

export const staffTicket = (over: Partial<StaffTicket> = {}): StaffTicket => ({
	about: null,
	assignee_name: null,
	assignee_user_id: null,
	came_from: [],
	category: null,
	client: null,
	created_at: "2026-11-24T10:00:00.000Z",
	first_response_at: null,
	id: "0199a1bd-0000-7000-8000-0000000000a1",
	kind: "request",
	mcp_client: null,
	messages: [staffMessage()],
	number: 12,
	opened_by: REQUESTER_ID,
	org_id: "0199a1bd-0000-7000-8000-0000000000c1",
	org_name: "Testdorp",
	page_context: null,
	page_url: null,
	requester_email: "ada@testdorp.example",
	requester_name: "Ada Lovelace",
	requester_user_id: REQUESTER_ID,
	resolved_at: null,
	scope: "workspace",
	source: "app",
	status: "waiting_on_dembrane",
	subject: "Upload stuck",
	suggested_category: "problem",
	trail: null,
	updated_at: "2026-11-24T11:00:00.000Z",
	version: 1,
	waiting_since: null,
	workspace_id: "0199a1bd-0000-7000-8000-0000000000d1",
	workspace_name: "Gemeente Testdorp",
	...over,
});

/** The signed-in staff member, as /v2/me answers. */
export const staffMe = {
	directus_user_id: STAFF_ID,
	is_staff: true,
	staff_policies: ["staff:support", "staff:automations"],
};
