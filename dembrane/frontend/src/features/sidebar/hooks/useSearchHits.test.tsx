// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { STAFF_POLICIES } from "@/features/staff/shell/navConfig";
import { type SearchWorkspace, useSearchHits } from "./useSearchHits";

i18n.loadAndActivate({ locale: "en", messages: {} });

const mockState = vi.hoisted(() => ({
	me: undefined as
		| {
				display_name?: string;
				is_staff?: boolean;
				staff_policies?: string[];
		  }
		| undefined,
	recents: [] as {
		href: string;
		id: string;
		kind: "project" | "workspace";
		label: string;
		parent?: string;
	}[],
}));

vi.mock("@lingui/react", () => ({
	useLingui: () => ({ i18n: { locale: "en" } }),
}));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({ data: mockState.me }),
}));
vi.mock("./useRecents", () => ({
	useRecents: () => ({ items: mockState.recents }),
}));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	mockState.me = undefined;
	mockState.recents = [];
});

const emptyAnswer = () =>
	new Response(
		JSON.stringify({
			chats: [],
			conversations: [],
			projects: [],
			transcripts: [],
		}),
	);

function makeWrapper(initialEntry = "/en-US/w/ws-1/home") {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>
			<MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter>
		</QueryClientProvider>
	);
}

it("a search for older text is aborted when the text changes", async () => {
	const signals = new Map<string, AbortSignal>();
	const fetchMock = vi.fn((url: string, init?: RequestInit) => {
		const query = new URL(url, "http://x").searchParams.get("query") ?? "";
		signals.set(query, init?.signal as AbortSignal);
		// The first request never answers, like a server stuck on a rare phrase.
		if (query === "harb") return new Promise<Response>(() => {});
		return Promise.resolve(emptyAnswer());
	});
	vi.stubGlobal("fetch", fetchMock);

	const { rerender } = renderHook(({ q }) => useSearchHits(q, []), {
		initialProps: { q: "harb" },
		wrapper: makeWrapper(),
	});

	await waitFor(() => expect(signals.has("harb")).toBe(true));
	expect(signals.get("harb")?.aborted).toBe(false);

	rerender({ q: "harbour" });

	await waitFor(() => expect(signals.has("harbour")).toBe(true));
	expect(signals.get("harb")?.aborted).toBe(true);
	expect(signals.get("harbour")?.aborted).toBe(false);
});

it("surfaces staff pages alongside recents on empty query when on /staff/*", () => {
	mockState.me = {
		display_name: "Jorim",
		is_staff: true,
		staff_policies: [...STAFF_POLICIES],
	};
	mockState.recents = [
		{
			href: "/w/ws-1/projects/p-1/home",
			id: "p-1",
			kind: "project",
			label: "Mobility Summit",
			parent: "Gemeente Utrecht",
		},
	];
	const workspaces: SearchWorkspace[] = [
		{
			id: "ws-1",
			name: "Civic Lab",
			org_id: "org-1",
			org_name: "Gemeente Utrecht",
		},
	];

	const { result } = renderHook(() => useSearchHits("", workspaces), {
		wrapper: makeWrapper("/en-US/staff/overview"),
	});

	expect(result.current.hits.some((h) => h.href === "/staff/overview")).toBe(
		true,
	);
	expect(result.current.hits.some((h) => h.href === "/staff/deals")).toBe(true);
	expect(
		result.current.hits.some((h) => h.href === "/w/ws-1/projects/p-1/home"),
	).toBe(true);
});

it("queries /v2/admin/search in parallel on /staff/* and places all 13 staff record kinds above workspace/project hits", async () => {
	mockState.me = {
		display_name: "Jorim",
		is_staff: true,
		staff_policies: [...STAFF_POLICIES],
	};
	const workspaces: SearchWorkspace[] = [
		{
			id: "ws-1",
			name: "Utrecht Participation",
			org_id: "org-1",
			org_name: "Gemeente Utrecht",
		},
	];

	const calledUrls: string[] = [];
	const fetchMock = vi.fn((url: string) => {
		calledUrls.push(url);
		if (url.includes("/v2/admin/search")) {
			return Promise.resolve(
				new Response(
					JSON.stringify({
						items: [
							{
								href: "/staff/accounts/org-1",
								id: "org-1",
								kind: "organisation",
								subtitle: "active",
								title: "Gemeente Utrecht",
							},
							{
								href: "/staff/partners/part-1",
								id: "part-1",
								kind: "partner",
								subtitle: "Partner",
								title: "Utrecht Consulting",
							},
							{
								href: "/staff/people/u-1",
								id: "u-1",
								kind: "person",
								subtitle: "ada@utrecht.nl",
								title: "Ada Utrecht",
							},
							{
								href: "/staff/deals/deal-1",
								id: "deal-1",
								kind: "deal",
								subtitle: "Negotiation",
								title: "Utrecht 2027 Renewal",
							},
							{
								href: "/staff/accounts/org-1/documents/q-1",
								id: "q-1",
								kind: "quote",
								subtitle: "Sent",
								title: "Q-2026-44 · Utrecht Offer",
							},
							{
								href: "/staff/accounts/org-1/documents/inv-1",
								id: "inv-1",
								kind: "invoice",
								subtitle: "Overdue",
								title: "INV-2026-12 · Utrecht Invoice",
							},
							{
								href: "/staff/accounts/org-1",
								id: "sub-1",
								kind: "subscription",
								subtitle: "civic · active",
								title: "Gemeente Utrecht",
							},
							{
								href: "/staff/shared-workspaces",
								id: "sw-1",
								kind: "shared_workspace",
								subtitle: "Gemeente Utrecht",
								title: "Utrecht Onboarding Room",
							},
							{
								href: "/staff/training",
								id: "cert-1",
								kind: "certificate",
								subtitle: "Gemeente Utrecht · active",
								title: "CERT-UTR-01 · Ada Utrecht",
							},
							{
								href: "/staff/training",
								id: "tr-1",
								kind: "training",
								subtitle: "foundational · remote",
								title: "Utrecht Facilitator Course",
							},
							{
								href: "/staff/support/t-88",
								id: "t-88",
								kind: "ticket",
								subtitle: "FR",
								title: "#88 Utrecht login issue",
							},
							{
								href: "/staff/response-feedback",
								id: "fb-1",
								kind: "feedback",
								subtitle: "negative · untriaged",
								title: "Utrecht summary missed attribution",
							},
							{
								href: "/staff/compliance",
								id: "comp-1",
								kind: "compliance",
								subtitle: "in_progress · DPA 2026",
								title: "Gemeente Utrecht · BIO",
							},
						],
					}),
				),
			);
		}
		return Promise.resolve(
			new Response(
				JSON.stringify({
					chats: [],
					conversations: [],
					projects: [
						{
							id: "proj-1",
							name: "Utrecht Climate Assembly",
							workspaceId: "ws-1",
						},
					],
					transcripts: [],
				}),
			),
		);
	});
	vi.stubGlobal("fetch", fetchMock);

	const { result } = renderHook(() => useSearchHits("utrecht", workspaces), {
		wrapper: makeWrapper("/en-US/staff/overview"),
	});

	await waitFor(() => {
		expect(
			result.current.hits.some(
				(h) => h.id === "staff-record-compliance-comp-1",
			),
		).toBe(true);
		expect(result.current.hits.some((h) => h.id === "proj-proj-1")).toBe(true);
	});

	expect(
		calledUrls.some((u) => u.includes("/v2/admin/search?q=utrecht&limit=20")),
	).toBe(true);
	expect(
		calledUrls.some((u) => u.includes("/home/search?query=utrecht&limit=5")),
	).toBe(true);

	const hits = result.current.hits;
	// All 13 staff record kinds are preserved (including certificate + training sharing /staff/training).
	const staffRecordHits = hits.filter((h) => h.id.startsWith("staff-record-"));
	expect(staffRecordHits).toHaveLength(13);

	expect(
		staffRecordHits.find((h) => h.id === "staff-record-deal-deal-1")?.subtitle,
	).toBe("Deal · Negotiation");
	expect(
		staffRecordHits.find((h) => h.id === "staff-record-invoice-inv-1")
			?.subtitle,
	).toBe("Invoice · Overdue");
	expect(
		staffRecordHits.find((h) => h.id === "staff-record-ticket-t-88")?.subtitle,
	).toBe("Ticket · FR");
	expect(
		staffRecordHits.find((h) => h.id === "staff-record-partner-part-1")
			?.subtitle,
	).toBe("Partner");
	expect(
		staffRecordHits.find((h) => h.id === "staff-record-feedback-fb-1")
			?.subtitle,
	).toBe("Response feedback · negative · untriaged");
	expect(
		staffRecordHits.find((h) => h.id === "staff-record-shared_workspace-sw-1")
			?.subtitle,
	).toBe("Shared workspace · Gemeente Utrecht");

	// Staff record hits appear ABOVE workspace and project hits.
	const lastStaffRecordIdx = hits.findIndex(
		(h) => h.id === "staff-record-compliance-comp-1",
	);
	const workspaceIdx = hits.findIndex((h) => h.id === "ws-ws-1");
	const projectIdx = hits.findIndex((h) => h.id === "proj-proj-1");
	expect(lastStaffRecordIdx).toBeGreaterThanOrEqual(0);
	expect(workspaceIdx).toBeGreaterThan(lastStaffRecordIdx);
	expect(projectIdx).toBeGreaterThan(lastStaffRecordIdx);
});

it("does not query /v2/admin/search outside /staff/* and /admin/* routes", async () => {
	mockState.me = {
		display_name: "Jorim",
		is_staff: true,
		staff_policies: [...STAFF_POLICIES],
	};
	const calledUrls: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn((url: string) => {
			calledUrls.push(url);
			return Promise.resolve(emptyAnswer());
		}),
	);

	renderHook(() => useSearchHits("utrecht", []), {
		wrapper: makeWrapper("/en-US/w/ws-1/home"),
	});

	await waitFor(() => {
		expect(calledUrls.some((u) => u.includes("/home/search"))).toBe(true);
	});
	expect(calledUrls.some((u) => u.includes("/v2/admin/search"))).toBe(false);
});
it("clears staff hits immediately on revocation without querying staff search again", async () => {
	mockState.me = { is_staff: true, staff_policies: ["staff:accounts"] };
	const search = vi.fn((url: string) =>
		url.includes("/v2/admin/search")
			? Promise.resolve(
					new Response(
						JSON.stringify({
							items: [{ id: "d1", kind: "deal", title: "Restricted offer" }],
						}),
						{ status: 200 },
					),
				)
			: Promise.resolve(emptyAnswer()),
	);
	vi.stubGlobal("fetch", search);
	const { result, rerender } = renderHook(() => useSearchHits("offer", []), {
		wrapper: makeWrapper("/en-US/staff/overview"),
	});
	await waitFor(() =>
		expect(
			result.current.hits.some((hit) => hit.id === "staff-record-deal-d1"),
		).toBe(true),
	);
	mockState.me = { is_staff: true, staff_policies: ["staff:support_open"] };
	rerender();
	expect(result.current.hits.some((hit) => hit.id.startsWith("staff-"))).toBe(
		false,
	);
	expect(
		search.mock.calls.filter(([url]) => url.includes("/v2/admin/search")),
	).toHaveLength(1);
});
