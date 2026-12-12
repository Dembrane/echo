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
	within,
} from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { editReceiptItem, getReceipt, type ReceiptView } from "@/lib/api";
import {
	clearAllParticipantTokens,
	getParticipantToken,
	setParticipantToken,
} from "@/lib/participantToken";
import {
	ParticipantPostConversation,
	receiptNextStep,
} from "./ParticipantPostConversation";

const projectState = vi.hoisted(() => ({
	data: {
		default_conversation_ask_for_participant_email: false,
		default_conversation_finish_text: null,
		id: "p-1",
		is_dembrane_event_cta_enabled: false,
		is_project_notification_subscription_allowed: false,
		is_verify_enabled: true as boolean,
		language: "en",
	},
}));

/** A fake receipt server: every route answers the whole view, `seq` rises on every write. */
const server = vi.hoisted(() => {
	const base = (id: string, status = "approved") => ({
		decided_at: null,
		id,
		last_source: "ai_fast",
		previous: null,
		rev: 1,
		revising_at: null,
		shown_at: "2026-12-03T10:00:00.000Z",
		status,
	});
	const seed = () => [
		{ ...base("title"), block: "title", text: "Market day" },
		{
			...base("summary:gems"),
			block: "summary",
			label: "Gems",
			text: "We spoke about the market.",
			topic_key: "gems",
		},
		{
			...base("p1"),
			block: "popcorn",
			importance_rank: 1,
			kind: "need",
			phrase: "More benches",
			quote: null,
		},
		{
			...base("demographics"),
			block: "demographics",
			rows: [
				{ key: "age", label: "Age", value: "" },
				{ key: "place", label: "Place", value: "Utrecht" },
			],
		},
		{
			...base("p2", "pending"),
			block: "popcorn",
			importance_rank: 2,
			kind: "idea",
			phrase: "A Sunday market",
			quote: null,
		},
	];
	const s = {
		calls: [] as string[],
		exists: false,
		items: seed() as Record<string, unknown>[],
		seq: 1,
	};
	const view = () => ({
		artifact_id: "a1",
		blocks: ["title", "summary:gems", "popcorns"],
		conversation_id: "c-1",
		finish_unlocked: true,
		items: s.items.map((i) => ({ ...i })),
		landscape_status: null,
		markdown: "# Market day\n\nWe spoke about the market.\n",
		plan: [],
		seq: s.seq,
		share_token: "share-token",
		title_max: 60,
		upgrade: { due: false, state: null },
	});
	const bump = () => {
		s.seq += 1;
		return view();
	};
	const reset = () => {
		s.calls = [];
		s.exists = false;
		s.items = seed();
		s.seq = 1;
	};
	return { bump, reset, s, view };
});

vi.mock("@/lib/api", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/api")>()),
	decideReceiptItem: vi.fn(
		async (_c: string, id: string, body: { status: string }) => {
			server.s.calls.push(`decide ${id} ${body.status}`);
			const item = server.s.items.find((i) => i.id === id);
			if (item) item.status = body.status;
			return server.bump();
		},
	),
	editReceiptItem: vi.fn(
		async (
			_c: string,
			id: string,
			body: { text?: string; approve?: boolean },
		) => {
			server.s.calls.push(`edit ${id} ${body.text} ${body.approve}`);
			const item = server.s.items.find((i) => i.id === id);
			if (item) {
				item.text = body.text;
				item.last_source = "manual_edit";
				if (body.approve) item.status = "approved";
			}
			return server.bump();
		},
	),
	getReceipt: vi.fn(async () => {
		if (!server.s.exists)
			throw {
				response: { data: { code: "verify.receipt_not_found" }, status: 404 },
			};
		return server.view();
	}),
}));

vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: projectState.data,
		isLoading: false,
	}),
}));

vi.mock("@/portal/routes/useSubmitNotificationParticipant", () => ({
	useSubmitNotificationParticipant: () => ({
		isPending: false,
		mutate: vi.fn(),
	}),
}));

vi.mock("@/portal/components/ParticipantShareModal", () => ({
	ParticipantShareModal: () => null,
}));

// jsdom has no canvas; the code's value is what matters here.
vi.mock("@/components/common/QRCode", () => ({
	QRCode: (props: { value: string; "data-testid"?: string }) => (
		<div data-testid={props["data-testid"]} data-value={props.value} />
	),
}));

vi.mock("@/portal/components/finish/DembraneEventCta", () => ({
	DembraneEventCta: () => <div data-testid="event-cta-card" />,
}));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
});

afterEach(() => {
	cleanup();
	server.reset();
	sessionStorage.clear();
	clearAllParticipantTokens();
	projectState.data = {
		default_conversation_ask_for_participant_email: false,
		default_conversation_finish_text: null,
		id: "p-1",
		is_dembrane_event_cta_enabled: false,
		is_project_notification_subscription_allowed: false,
		is_verify_enabled: true,
		language: "en",
	};
});

const FINISH = "/p-1/conversation/c-1/finish";
const RECEIPT = `${FINISH}?step=receipt`;

/** Where "See the map" lands, with what it carried. */
const MapProbe = () => {
	const location = useLocation();
	return (
		<div
			data-testid="map-probe"
			data-path={`${location.pathname}${location.search}`}
			data-own={String((location.state as { own?: boolean } | null)?.own)}
		/>
	);
};

const finish = (path = FINISH): ReactNode => (
	<QueryClientProvider
		client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
	>
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={[path]}>
					<Routes>
						<Route
							path="/:projectId/conversation/:conversationId/finish"
							element={<ParticipantPostConversation />}
						/>
						{/* useI18nNavigate puts the language in front. */}
						<Route path="*" element={<MapProbe />} />
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>
	</QueryClientProvider>
);

const renderFinish = (path?: string) => render(finish(path));

// The finish screen is where a participant still acts on their conversation (report
// sign-up, and the landscape choice that follows), so the token stays while it is open.
it("keeps the participant token on the finish screen and clears it on leaving", async () => {
	setParticipantToken("c-1", "p1.done.sig");
	const view = renderFinish();
	expect(getParticipantToken("c-1")).toBe("p1.done.sig");

	view.unmount();
	await new Promise((r) => setTimeout(r, 0));
	expect(getParticipantToken("c-1")).toBeNull();
});

it("a remount, as StrictMode does in dev, keeps the token", async () => {
	setParticipantToken("c-1", "p1.done.sig");
	render(<StrictMode>{finish()}</StrictMode>);
	await new Promise((r) => setTimeout(r, 0));
	expect(getParticipantToken("c-1")).toBe("p1.done.sig");
});

const item = (id: string) => screen.getByTestId(`portal-receipt-item-${id}`);

it("shows no receipt section when the conversation has none", async () => {
	renderFinish();
	await waitFor(() =>
		expect(screen.getByTestId("portal-finish-show-qr-button")).toBeTruthy(),
	);
	await new Promise((r) => setTimeout(r, 0));
	expect(getReceipt).toHaveBeenCalledWith("c-1");
	expect(screen.queryByTestId("portal-receipt-section")).toBeNull();
});

it("asks for no receipt when the project has Verify off", async () => {
	projectState.data.is_verify_enabled = false;
	server.s.exists = true;
	vi.mocked(getReceipt).mockClear();
	renderFinish();
	await waitFor(() =>
		expect(screen.getByTestId("portal-finish-show-qr-button")).toBeTruthy(),
	);
	await new Promise((r) => setTimeout(r, 0));
	expect(getReceipt).not.toHaveBeenCalled();
	expect(screen.queryByTestId("portal-receipt-section")).toBeNull();
});

it("shows decided items above and pending ones under Not checked yet", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");

	expect(screen.getByText("Market day")).toBeTruthy();
	expect(screen.getByText("Gems")).toBeTruthy();
	const moments = screen.getByTestId("portal-receipt-popcorns");
	expect(within(moments).getByText("More benches")).toBeTruthy();
	const notChecked = screen.getByTestId("portal-receipt-not-checked");
	expect(within(notChecked).getByText("A Sunday market")).toBeTruthy();
	expect(within(moments).queryByText("A Sunday market")).toBeNull();

	fireEvent.click(within(item("p2")).getByTestId("portal-receipt-keep-button"));
	await waitFor(() =>
		expect(screen.queryByTestId("portal-receipt-not-checked")).toBeNull(),
	);
	expect(server.s.calls).toEqual(["decide p2 approved"]);
	expect(
		within(screen.getByTestId("portal-receipt-popcorns")).getByText(
			"A Sunday market",
		),
	).toBeTruthy();
});

const startEditing = () =>
	fireEvent.click(screen.getByTestId("portal-finish-edit-button"));

it("reads as a document until Edit, which shows every item's controls until Done", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");

	expect(screen.queryAllByTestId("portal-receipt-edit-button")).toHaveLength(0);
	expect(
		screen.queryAllByTestId("portal-receipt-leave-out-button"),
	).toHaveLength(0);
	// A pending item still offers Keep.
	expect(
		within(item("p2")).getByTestId("portal-receipt-keep-button"),
	).toBeTruthy();
	expect(
		within(item("p1")).queryByTestId("portal-receipt-keep-button"),
	).toBeNull();

	const edit = screen.getByTestId("portal-finish-edit-button");
	expect(edit.textContent).toBe("Edit");
	startEditing();
	expect(edit.getAttribute("aria-pressed")).toBe("true");
	expect(edit.textContent).toBe("Done");
	for (const id of ["title", "summary:gems", "p1", "demographics", "p2"])
		expect(
			within(item(id)).getByTestId("portal-receipt-edit-button"),
		).toBeTruthy();
	expect(
		within(item("p1")).getByTestId("portal-receipt-leave-out-button"),
	).toBeTruthy();

	fireEvent.click(edit);
	expect(screen.queryAllByTestId("portal-receipt-edit-button")).toHaveLength(0);
	expect(edit.textContent).toBe("Edit");
});

it("with a receipt, opens on the thank-you and shows the receipt on its own step", async () => {
	server.s.exists = true;
	renderFinish();
	const view = await screen.findByTestId("portal-finish-view-receipt-button");
	expect(
		screen.getByRole("heading", {
			level: 2,
			name: "Thank you for participating!",
		}),
	).toBeTruthy();
	expect(screen.getByTestId("portal-finish-recorded").textContent).toBe(
		"Your response has been recorded.",
	);
	expect(screen.queryByTestId("portal-receipt-section")).toBeNull();
	expect(screen.queryByTestId("portal-finish-share-button")).toBeNull();
	expect(screen.queryByTestId("portal-finish-edit-button")).toBeNull();
	const bar = screen.getByTestId("portal-finish-bar");
	expect(
		within(bar).getByTestId("portal-finish-record-another-button").dataset
			.variant,
	).toBe("subtle");
	expect(view.dataset.variant).toBe("filled");

	fireEvent.click(view);
	const section = await screen.findByTestId("portal-receipt-section");
	expect(
		within(section).getByRole("heading", { level: 2, name: "Your receipt" }),
	).toBeTruthy();
	expect(screen.queryByText("Thank you for participating!")).toBeNull();
	expect(screen.queryByTestId("portal-finish-recorded")).toBeNull();
	expect(within(bar).getByTestId("portal-finish-share-button")).toBeTruthy();

	fireEvent.click(screen.getByTestId("portal-finish-back-button"));
	await screen.findByTestId("portal-finish-view-receipt-button");
	expect(screen.queryByTestId("portal-receipt-section")).toBeNull();
});

it("opens on the receipt, with no Back, when the link says so", async () => {
	server.s.exists = true;
	renderFinish(`${FINISH}?view=receipt`);
	// The thank-you never shows while the receipt loads.
	expect(screen.queryByText("Thank you for participating!")).toBeNull();
	await screen.findByTestId("portal-receipt-section");
	expect(screen.queryByText("Thank you for participating!")).toBeNull();
	expect(screen.queryByTestId("portal-finish-back-button")).toBeNull();
});

it("reads the receipt as one document: a header with the date, then ruled parts", async () => {
	server.s.exists = true;
	server.s.items[0].decided_at = "2026-12-03T10:05:00.000Z";
	renderFinish(RECEIPT);
	const section = await screen.findByTestId("portal-receipt-section");
	expect(section.className).toContain("border-b");
	const header = within(section).getByRole("heading", {
		level: 2,
		name: "Your receipt",
	});
	expect(header.closest(".border-t-2")).toBeTruthy();
	expect(within(section).getByTestId("portal-receipt-checked")).toBeTruthy();
	for (const id of ["title", "summary:gems", "demographics"])
		expect(item(id).parentElement?.className).toContain("border-t");
	expect(
		within(section).getByTestId("portal-receipt-popcorns").className,
	).toContain("border-t");
});

it("the receipt dock gives Share, Save and Edit equal room, each with its label", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	const bar = await screen.findByTestId("portal-finish-bar");
	await within(bar).findByTestId("portal-finish-share-button");
	for (const [id, label] of [
		["portal-finish-share-button", "Share"],
		["portal-finish-save-button", "Save"],
		["portal-finish-edit-button", "Edit"],
	]) {
		const button = within(bar).getByTestId(id);
		expect(button.className).toContain("flex-1");
		const text = within(button).getByText(label);
		expect(text.className).not.toContain("sr-only");
	}
	// The approved Popcorn makes the map the pill; Record another steps aside.
	expect(
		within(bar).getByTestId("portal-finish-record-another-button").dataset
			.variant,
	).toBe("subtle");
	expect(
		(await within(bar).findByTestId("portal-map-entry-button")).dataset.variant,
	).toBe("filled");
});

it("with a receipt, the event offer is a quiet link under the dock's buttons", async () => {
	server.s.exists = true;
	projectState.data.is_dembrane_event_cta_enabled = true;
	renderFinish();
	const pill = await screen.findByTestId("portal-finish-view-receipt-button");
	const bar = screen.getByTestId("portal-finish-bar");
	const link = within(bar).getByTestId("portal-finish-event-cta");
	expect(link.tagName).toBe("A");
	expect(link.className).not.toContain("mantine-Button");
	expect(link.getAttribute("target")).toBe("_blank");
	expect(link.textContent).toBe("dembrane at your event?");
	expect(
		pill.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
	expect(screen.getByTestId("portal-finish-event-cta-art")).toBeTruthy();
	expect(screen.queryByTestId("event-cta-card")).toBeNull();

	fireEvent.click(pill);
	await screen.findByTestId("portal-receipt-section");
	expect(screen.queryByTestId("portal-finish-event-cta-art")).toBeNull();
	expect(within(bar).getByTestId("portal-finish-event-cta")).toBeTruthy();
});

it("without a receipt, keeps the event card", async () => {
	projectState.data.is_dembrane_event_cta_enabled = true;
	renderFinish();
	await screen.findByTestId("portal-finish-show-qr-button");
	expect(screen.getByTestId("event-cta-card")).toBeTruthy();
	expect(screen.queryByTestId("portal-finish-event-cta")).toBeNull();
});

it("without a receipt, keeps the full thank-you", async () => {
	renderFinish();
	await screen.findByTestId("portal-finish-show-qr-button");
	expect(
		screen.getByRole("heading", {
			level: 2,
			name: "Thank you for participating!",
		}),
	).toBeTruthy();
	expect(screen.getByText(/share the QR code/)).toBeTruthy();
	expect(screen.queryByTestId("portal-finish-recorded")).toBeNull();
});

it("leaves a popcorn out and puts it back", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");
	startEditing();

	fireEvent.click(
		within(item("p1")).getByTestId("portal-receipt-leave-out-button"),
	);
	const putBack = await within(item("p1")).findByTestId(
		"portal-receipt-put-back-button",
	);
	expect(
		within(item("p1"))
			.getByText("More benches")
			.closest("[style*='line-through']"),
	).toBeTruthy();

	fireEvent.click(putBack);
	await waitFor(() =>
		expect(
			within(item("p1")).queryByTestId("portal-receipt-put-back-button"),
		).toBeNull(),
	);
	expect(server.s.calls).toEqual(["decide p1 dropped", "decide p1 approved"]);
	expect(
		within(screen.getByTestId("portal-receipt-popcorns")).getByText(
			"More benches",
		),
	).toBeTruthy();
	expect(
		within(item("p1"))
			.getByText("More benches")
			.closest("[style*='line-through']"),
	).toBeNull();
});

it("edits an item and saves it", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");
	startEditing();

	fireEvent.click(
		within(item("title")).getByTestId("portal-receipt-edit-button"),
	);
	fireEvent.change(
		within(item("title")).getByTestId("portal-receipt-edit-field"),
		{ target: { value: "Market morning" } },
	);
	fireEvent.click(
		within(item("title")).getByTestId("portal-receipt-save-button"),
	);
	await screen.findByText("Market morning");
	expect(server.s.calls).toEqual(["edit title Market morning true"]);
});

it("without a receipt, the bar offers the session QR and record another", async () => {
	renderFinish();
	const bar = await screen.findByTestId("portal-finish-bar");
	expect(within(bar).getByTestId("portal-finish-show-qr-button")).toBeTruthy();
	expect(
		within(bar)
			.getByTestId("portal-finish-record-another-button")
			.getAttribute("href"),
	).toContain("/p-1/start");
	expect(within(bar).queryByTestId("portal-finish-share-button")).toBeNull();
	expect(within(bar).queryByTestId("portal-finish-save-button")).toBeNull();
	expect(within(bar).queryByTestId("portal-finish-edit-button")).toBeNull();
});

it("with an approved card, the bar offers Share, Save and Edit in place of the session QR", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-finish-share-button");
	const bar = screen.getByTestId("portal-finish-bar");
	expect(within(bar).getByTestId("portal-finish-save-button")).toBeTruthy();
	expect(within(bar).getByTestId("portal-finish-edit-button")).toBeTruthy();
	expect(within(bar).queryByTestId("portal-finish-show-qr-button")).toBeNull();
	expect(
		within(bar).getByTestId("portal-finish-record-another-button"),
	).toBeTruthy();
});

it("offers neither Share nor Save when nothing is approved", async () => {
	server.s.exists = true;
	for (const i of server.s.items) i.status = "pending";
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-not-checked");
	expect(screen.queryByTestId("portal-finish-share-button")).toBeNull();
	expect(screen.queryByTestId("portal-finish-save-button")).toBeNull();
	expect(screen.getByTestId("portal-finish-show-qr-button")).toBeTruthy();
	expect(screen.getByTestId("portal-finish-edit-button")).toBeTruthy();
});

it("the share tray's link carries the share token, not the conversation id", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	fireEvent.click(await screen.findByTestId("portal-finish-share-button"));
	expect(
		await screen.findByTestId("portal-receipt-share-link-button"),
	).toBeTruthy();
	const qr = screen.getByTestId("portal-receipt-share-qr");
	const link = new URL(qr.getAttribute("data-value") ?? "");
	expect(link.pathname).toBe("/en-US/p-1/receipt");
	expect(link.searchParams.get("k")).toBe("share-token");
	expect(link.toString()).not.toContain("c-1");
	expect(screen.getByTestId("portal-receipt-read-only")).toBeTruthy();
});

it("Save downloads the receipt's markdown", async () => {
	server.s.exists = true;
	let saved: Blob | null = null;
	const create = vi.fn((blob: Blob) => {
		saved = blob;
		return "blob:receipt";
	});
	Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
	const click = vi
		.spyOn(HTMLAnchorElement.prototype, "click")
		.mockImplementation(function (this: HTMLAnchorElement) {
			expect(this.download).toBe("market-day.md");
		});
	renderFinish(RECEIPT);
	fireEvent.click(await screen.findByTestId("portal-finish-save-button"));
	await waitFor(() => expect(click).toHaveBeenCalled());
	expect(await (saved as unknown as Blob).text()).toBe(server.view().markdown);
	click.mockRestore();
});

it("reads an empty who-took-part row as not said yet, and a popcorn's kind as its kicker", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");
	const who = item("demographics");
	expect(within(who).getByText("Not said yet")).toBeTruthy();
	expect(within(who).getByText("Utrecht")).toBeTruthy();
	expect(within(item("p1")).getByText("Need")).toBeTruthy();
	expect(within(item("p1")).queryByText(/Popcorn/)).toBeNull();
});

it("starts a popcorn's quote where its highlighted phrase's text starts", async () => {
	server.s.exists = true;
	server.s.items[2].quote = "We need somewhere to sit";
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");
	const phrase = within(item("p1")).getByText("More benches");
	const quote = within(item("p1")).getByText("“We need somewhere to sit”");
	expect(phrase.className).toContain("px-2");
	expect(quote.className).toContain("ps-2");
});

it("receiptNextStep offers the map only for an approved Popcorn with a share token", () => {
	const view = server.view() as unknown as Pick<
		ReceiptView,
		"items" | "share_token"
	>;
	expect(receiptNextStep("p-1")).toEqual({
		kind: "record_another",
		to: "/p-1/start",
	});
	expect(receiptNextStep("p-1", view)).toEqual({
		kind: "map",
		to: "/p-1/receipt?k=share-token&view=map",
	});
	const pending = {
		...view,
		items: view.items.filter(
			(i) => i.block !== "popcorn" || i.status !== "approved",
		),
	};
	expect(receiptNextStep("p-1", pending).kind).toBe("record_another");
	expect(receiptNextStep("p-1", { ...view, share_token: "" }).kind).toBe(
		"record_another",
	);
});

it("with an approved Popcorn, the receipt's pill opens the map as the participant's own", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	const bar = await screen.findByTestId("portal-finish-bar");
	const pill = await within(bar).findByTestId("portal-map-entry-button");
	expect(pill.textContent).toBe("See the map");
	// The address holds the share token: a button, never an href.
	expect(pill.tagName).toBe("BUTTON");
	expect(pill.getAttribute("href")).toBeNull();
	const record = within(bar).getByTestId("portal-finish-record-another-button");
	expect(record.getAttribute("href")).toContain("/p-1/start");
	expect(
		record.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
	expect(screen.queryByTestId("portal-start-project-link")).toBeNull();

	fireEvent.click(pill);
	const probe = await screen.findByTestId("map-probe");
	expect(probe.dataset.path).toMatch(
		/^(\/[a-z]{2}(-[A-Z]{2})?)?\/p-1\/receipt\?k=share-token&view=map$/,
	);
	expect(probe.dataset.own).toBe("true");
});

it("without a Popcorn, the receipt step keeps Record another and offers the quiet start link", async () => {
	server.s.exists = true;
	projectState.data.is_dembrane_event_cta_enabled = true;
	server.s.items = server.s.items.filter((i) => i.block !== "popcorn");
	renderFinish(RECEIPT);
	const bar = await screen.findByTestId("portal-finish-bar");
	const link = await within(bar).findByTestId("portal-start-project-link");
	expect(link.tagName).toBe("BUTTON");
	expect(link.textContent).toBe("Start your own project");
	expect(within(bar).getByTestId("portal-finish-event-cta")).toBeTruthy();
	expect(
		within(bar).getByTestId("portal-finish-record-another-button").dataset
			.variant,
	).toBe("filled");
	expect(within(bar).queryByTestId("portal-map-entry-button")).toBeNull();
});

it("the quiet start link follows the host's dembrane offer switch", async () => {
	server.s.exists = true;
	server.s.items = server.s.items.filter((i) => i.block !== "popcorn");
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-finish-share-button");
	await new Promise((r) => setTimeout(r, 0));
	expect(screen.queryByTestId("portal-start-project-link")).toBeNull();
	expect(screen.queryByTestId("portal-finish-event-cta")).toBeNull();
});

it("offers the recording device a private abridgement beside the summary and only sends a rating and IDs", async () => {
	setParticipantToken("c-1", "p1.recording.sig");
	server.s.exists = true;
	const requests = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async (_url, init) =>
			init?.method === "POST"
				? new Response(null, { status: 204 })
				: Response.json({
						outcome: { id: "reading-1", text: "Our words … only." },
						rating: null,
					}),
		);
	try {
		renderFinish(RECEIPT);
		const heading = await screen.findByText("Abridged transcript");
		fireEvent.click(heading);
		expect(screen.getByText("Our words … only.")).toBeTruthy();
		expect(
			screen.getByText(/These passages stay off the shared receipt/),
		).toBeTruthy();
		const up = screen.getByLabelText("I like this format");
		fireEvent.click(up);
		await waitFor(() => expect(up.getAttribute("aria-pressed")).toBe("true"));
		const [url, init] =
			requests.mock.calls.find(([, init]) => init?.method === "POST") ?? [];
		expect(String(url)).toContain("/verify/flow/c-1/events");
		expect(init?.headers).toMatchObject({
			"X-Participant-Token": "p1.recording.sig",
		});
		const body = String(init?.body);
		expect(body).not.toContain("Our words");
		expect(JSON.parse(body).data).toEqual({
			outcome_id: "reading-1",
			rating: "up",
			type: "format_feedback",
		});
		fireEvent.click(up);
		await waitFor(() => expect(up.getAttribute("aria-pressed")).toBe("false"));
	} finally {
		requests.mockRestore();
	}
});

it("never loads the private transcript on a tokenless finish screen", async () => {
	server.s.exists = true;
	const requests = vi.spyOn(globalThis, "fetch");
	try {
		renderFinish(RECEIPT);
		await screen.findByTestId("portal-receipt-section");
		expect(screen.queryByText("Abridged transcript")).toBeNull();
		expect(
			requests.mock.calls.some(([url]) =>
				String(url).includes("/abridged-transcript"),
			),
		).toBe(false);
	} finally {
		requests.mockRestore();
	}
});

it("keeps an edit available for retry on the finish page after a failed request", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");
	startEditing();
	const title = within(item("title"));
	fireEvent.click(title.getByTestId("portal-receipt-edit-button"));
	const text = title.getByTestId(
		"portal-receipt-edit-field",
	) as HTMLInputElement;
	fireEvent.change(text, { target: { value: "A wet morning" } });
	vi.mocked(editReceiptItem).mockRejectedValueOnce(new Error("not saved"));
	fireEvent.click(title.getByTestId("portal-receipt-save-button"));
	await waitFor(() => expect(text.closest("fieldset")?.disabled).toBe(false));
	expect(text.value).toBe("A wet morning");
	fireEvent.click(title.getByTestId("portal-receipt-save-button"));
	expect(await screen.findByText("A wet morning")).toBeTruthy();
});
