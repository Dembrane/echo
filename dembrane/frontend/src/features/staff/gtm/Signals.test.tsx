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
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { V2_ME_KEY } from "@/hooks/useV2Me";
import { theme } from "@/theme";
import { OrgSignalsPanel } from "../org360/OrgSignalsPanel";
import { gtmKeys } from "./api";
import { DomainReviewPanel } from "./DomainReviewPanel";

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia ||= ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as typeof window.matchMedia;
	window.ResizeObserver ||= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function show(policies: string[], readOnly: string[] = [], standalone = false) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	qc.setQueryData(V2_ME_KEY, {
		directus_user_id: "viewer",
		is_staff: true,
		staff_policies: policies,
		staff_read_only: readOnly,
	});
	let done = false;
	let attempts = 0;
	const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		const path = String(input);
		if (path.includes("/orgs/org-id/signals"))
			return Response.json({
				contacts: [
					{
						counts: { meeting_booked: 1, meeting_held: 1 },
						id: "person",
						last_day: "2026-12-12",
						name: "Contact A",
						previous_total: 3,
						total: 2,
						type: "user",
					},
				],
				days: [
					{ day: "2026-12-10", kind: "meeting_booked", n: 1 },
					{ day: "2026-12-12", kind: "meeting_held", n: 1 },
				],
				from: "2026-11-15",
				previous_total: 4,
				through: "2026-12-12",
			});
		if (path.includes("/crm/organisations?")) {
			if (++attempts === 1)
				return Response.json({ message: "Unavailable" }, { status: 503 });
			return Response.json({
				organisations: [
					{ id: "north-1", name: "North", slug: "old" },
					{ id: "north-2", name: "North", slug: "east" },
				],
			});
		}
		if (path.includes("/domains?"))
			return Response.json({
				domains: done
					? []
					: [
							{
								id: "pending",
								name: "new.test",
								prospect_name: null,
								suggestions: [{ id: "org-id", name: "Known organisation" }],
							},
						],
			});
		if (path.endsWith("/domains/pending/decision") && init?.method === "POST") {
			done = true;
			return Response.json({ id: "pending", state: "matched" });
		}
		throw Error("Unexpected request");
	});
	vi.stubGlobal("fetch", fetch);
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme} env="test">
				<QueryClientProvider client={qc}>
					<DomainReviewPanel standalone={standalone} />
					<OrgSignalsPanel orgId="org-id" />
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
	return { fetch, qc };
}

describe("Daily signals in the staff dashboard", () => {
	it("a staff flag alone shows neither the review queue nor the contact panel", () => {
		const { fetch } = show([]);
		expect(screen.queryAllByRole("button")).toHaveLength(0);
		expect(fetch).not.toHaveBeenCalled();
	});
	it("an accounts grant alone never loads or offers contact counts", () => {
		const { fetch } = show(["staff:accounts"]);
		expect(screen.queryByText("Show activity")).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
	});
	it("loads contacts only on demand and releases the cached response on close", async () => {
		const { qc, fetch } = show(["staff:gtm_signals"], ["staff:gtm_signals"]);
		expect(screen.queryByText("Review domains")).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Show activity" }));
		expect(await screen.findByText("Contact A")).toBeTruthy();
		expect(
			screen.getByText(
				/2 signals in the last four weeks, 4 in the previous four/,
			),
		).toBeTruthy();
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(qc.getQueryData(gtmKeys.signals("org-id", "viewer"))).toBeDefined();
		fireEvent.click(screen.getByRole("button", { name: "Hide activity" }));
		await waitFor(() =>
			expect(
				qc.getQueryData(gtmKeys.signals("org-id", "viewer")),
			).toBeUndefined(),
		);
		expect(screen.queryByText("Contact A")).toBeNull();
	});
	it("a read-only reviewer sees the domain without a decision control or an account lookup", async () => {
		const { fetch } = show(["staff:gtm_match"], ["staff:gtm_match"], true);
		expect(await screen.findByText("new.test")).toBeTruthy();
		expect(screen.queryByLabelText("Decision")).toBeNull();
		expect(screen.queryByText("Show activity")).toBeNull();
		expect(fetch).toHaveBeenCalledTimes(1);
	});
	it("website suggestions require a positive match and the queue refreshes after saving", async () => {
		const { fetch } = show(["staff:gtm_match"]);
		expect(fetch).not.toHaveBeenCalled();
		fireEvent.click(screen.getByText("Review domains"));
		const button = await screen.findByRole("button", { name: "Confirm match" });
		expect(button.hasAttribute("disabled")).toBe(true);
		fireEvent.change(screen.getByLabelText("Organisation"), {
			target: { value: "org-id" },
		});
		fireEvent.click(button);
		expect(await screen.findByText("No domains to review.")).toBeTruthy();
		const post = fetch.mock.calls.find(([, init]) => init?.method === "POST");
		expect(JSON.parse(String(post?.[1]?.body))).toEqual({
			action: "match",
			expected_state: "pending",
			org_id: "org-id",
		});
	});
	it("a failed domain search cannot silently match a suggested organisation", async () => {
		const { fetch } = show(["staff:gtm_match", "staff:accounts"], [], true);
		const select = await screen.findByLabelText("Organisation");
		fireEvent.change(select, { target: { value: "org-id" } });
		fireEvent.change(screen.getByLabelText("Search organisations"), {
			target: { value: "North" },
		});
		const retry = await screen.findByRole("button", { name: "Try again" });
		expect(screen.queryByText("No matches found")).toBeNull();
		expect(
			screen
				.getByRole("button", { name: "Confirm match" })
				.hasAttribute("disabled"),
		).toBe(true);
		fireEvent.click(retry);
		await screen.findByRole("option", { name: /North.*east.*north-2/ });
		expect((select as HTMLSelectElement).value).toBe("");
		fireEvent.change(select, { target: { value: "north-2" } });
		fireEvent.click(screen.getByRole("button", { name: "Confirm match" }));
		await screen.findByText("No domains to review.");
		const post = fetch.mock.calls.filter(([, init]) => init?.method === "POST");
		expect(post).toHaveLength(1);
		expect(JSON.parse(String(post[0]?.[1]?.body))).toMatchObject({
			action: "match",
			org_id: "north-2",
		});
	});
	it("a reviewer may add a name without creating a CRM account", async () => {
		const { fetch } = show(["staff:gtm_match"], [], true);
		fireEvent.change(await screen.findByLabelText("Decision"), {
			target: { value: "prospect" },
		});
		fireEvent.change(screen.getByLabelText("Verified organisation name"), {
			target: { value: "New school" },
		});
		fireEvent.click(screen.getByText("Add to map"));
		await screen.findByText("No domains to review.");
		const post = fetch.mock.calls.filter(([, init]) => init?.method === "POST");
		expect(post).toHaveLength(1);
		expect(String(post[0]?.[0])).toContain("/domains/pending/decision");
		expect(JSON.parse(String(post[0]?.[1]?.body))).toEqual({
			action: "prospect",
			name: "New school",
		});
	});
});
