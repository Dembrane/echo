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
import {
	editReceipt,
	getReceipt,
	type ReceiptChange,
	type ReceiptView,
} from "@/lib/api";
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
		default_conversation_finish_text: null as string | null,
		default_conversation_title: null as string | null,
		id: "p-1",
		is_dembrane_event_cta_enabled: false,
		is_project_invite_enabled: false,
		is_project_notification_subscription_allowed: false,
		is_verify_enabled: true as boolean,
		language: "en",
		portal_card_plan: undefined as
			| {
					journey: {
						recordAnother?: boolean;
						thankYouTitle?: string;
						thankYouSubtitle?: string;
						receipt?: boolean;
						sessionQr?: boolean;
						map?: boolean;
					};
			  }
			| undefined,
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
		markdown: "Participant details",
		plan: [],
		seq: s.seq,
		share_markdown: "# Market day\n\nWe spoke about the market.\n",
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
	editReceipt: vi.fn(async (_id: string, changes: ReceiptChange[]) => {
		server.s.calls.push("save");
		for (const change of changes) {
			const card = server.s.items.find((i) => i.id === change.id);
			if (!card || card.rev !== change.rev || card.status !== change.from)
				throw { response: { status: 409 } };
			if (change.edit)
				Object.assign(card, change.edit, {
					last_source: "manual_edit",
					rev: change.rev + 1,
				});
			card.status = change.status;
		}
		return server.bump();
	}),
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
	vi.mocked(editReceipt).mockClear();
	sessionStorage.clear();
	clearAllParticipantTokens();
	projectState.data = {
		default_conversation_ask_for_participant_email: false,
		default_conversation_finish_text: null as string | null,
		default_conversation_title: null as string | null,
		id: "p-1",
		is_dembrane_event_cta_enabled: false,
		is_project_invite_enabled: false,
		is_project_notification_subscription_allowed: false,
		is_verify_enabled: true,
		language: "en",
		portal_card_plan: undefined,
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

it("counts saved approvals and marks pending points in place", async () => {
	server.s.exists = true;
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");

	expect(screen.getByText("Market day")).toBeTruthy();
	expect(screen.getByText("Gems")).toBeTruthy();
	const moments = screen.getByTestId("portal-receipt-popcorns");
	expect(within(moments).getByText("More benches")).toBeTruthy();
	expect(within(moments).getByText("A Sunday market")).toBeTruthy();
	expect(within(item("p2")).getByText("Unverified key point")).toBeTruthy();
	expect(screen.getByText("4 of 5 verified")).toBeTruthy();
	expect(
		screen
			.getByTestId("portal-receipt-checked")
			.querySelector("[data-verified=true]"),
	).toBeNull();

	fireEvent.click(
		within(item("p2")).getByRole("button", {
			description: "Unverified key point",
			name: "Approve",
		}),
	);
	await waitFor(() =>
		expect(screen.queryByTestId("portal-receipt-not-checked")).toBeNull(),
	);
	expect(server.s.calls).toEqual(["decide p2 approved"]);
	expect(screen.getByText("5 of 5 verified")).toBeTruthy();
	expect(
		screen
			.getByTestId("portal-receipt-checked")
			.querySelector("[data-verified=true]"),
	).toBeTruthy();
	expect(
		within(screen.getByTestId("portal-receipt-popcorns")).getByText(
			"A Sunday market",
		),
	).toBeTruthy();
});

const startEditing = () =>
	fireEvent.click(screen.getByTestId("portal-finish-edit-button"));

const done = () =>
	fireEvent.click(screen.getByTestId("portal-finish-done-button"));
const editText = (id: string, value: string) =>
	fireEvent.change(within(item(id)).getByTestId("portal-receipt-edit-field"), {
		target: { value },
	});

it("one Edit opens all fields including participant details and a no-op Done writes nothing", async () => {
	server.s.exists = true;
	renderFinish();
	await screen.findByTestId("portal-receipt-section");
	expect(screen.queryByTestId("portal-receipt-edit-field")).toBeNull();
	expect(
		within(item("p2")).getByTestId("portal-receipt-keep-button"),
	).toBeTruthy();
	startEditing();
	for (const id of ["title", "summary:gems", "p1", "p2"])
		expect(
			within(item(id)).getByTestId("portal-receipt-edit-field"),
		).toBeTruthy();
	expect(
		within(item("demographics")).getByDisplayValue("Utrecht"),
	).toBeTruthy();
	expect(screen.queryByTestId("portal-receipt-edit-button")).toBeNull();
	expect(screen.queryByTestId("portal-finish-share-button")).toBeNull();
	expect(screen.queryByTestId("portal-map-entry-button")).toBeNull();
	editText("title", "New");
	editText("title", "Market day");
	done();
	await screen.findByText("Market day");
	expect(server.s.calls).toEqual([]);
});

it.each([FINISH, RECEIPT, `${FINISH}?view=receipt`])(
	"puts thanks and the receipt on a single screen at %s",
	async (path) => {
		server.s.exists = true;
		renderFinish(path);
		const section = await screen.findByTestId("portal-receipt-section");
		expect(
			screen.getByRole("heading", { name: "Thank you for participating" }),
		).toBeTruthy();
		expect(screen.getByTestId("portal-finish-recorded").textContent).toBe(
			"Your response has been recorded.",
		);
		expect(
			within(section).getByRole("heading", { name: "Market day" }),
		).toBeTruthy();
		expect(within(section).getAllByText("Market day")).toHaveLength(1);
		expect(within(section).getByTestId("portal-receipt-tear")).toBeTruthy();
		expect(within(section).queryByText(/Your host can see/)).toBeNull();
		expect(
			screen.queryByTestId("portal-finish-view-receipt-button"),
		).toBeNull();
		expect(screen.queryByTestId("portal-finish-back-button")).toBeNull();
	},
);

it("reads the receipt as one document: a header with the date, then ruled parts", async () => {
	server.s.exists = true;
	server.s.items[0].decided_at = "2026-12-03T10:05:00.000Z";
	renderFinish(RECEIPT);
	const section = await screen.findByTestId("portal-receipt-section");
	expect(section.className).toContain("border-b");
	const header = within(section).getByRole("heading", {
		level: 2,
		name: "Market day",
	});
	expect(header).toBe(item("title"));
	expect(within(section).getByTestId("portal-receipt-checked")).toBeTruthy();
	for (const id of ["summary:gems", "demographics"])
		expect(item(id).parentElement?.className).toContain("border-t");
	expect(
		within(section).getByTestId("portal-receipt-popcorns").className,
	).toContain("border-t");
});

it("keeps edit and sharing on the receipt and separates the event link from navigation", async () => {
	server.s.exists = true;
	projectState.data.is_dembrane_event_cta_enabled = true;
	renderFinish();
	const section = await screen.findByTestId("portal-receipt-section");
	expect(within(section).getByText("Edit")).toBeTruthy();
	expect(within(section).getByText("Share or save")).toBeTruthy();
	const bar = screen.getByTestId("portal-finish-bar");
	expect(within(bar).queryByTestId("portal-finish-event-cta")).toBeNull();
	const link = screen.getByTestId("portal-finish-event-cta");
	expect(link.getAttribute("target")).toBe("_blank");
	expect(link.textContent).toContain("dembrane at your event?");
	expect(link.textContent).toContain("See how it works");
	expect(link.querySelector("img")).toBeTruthy();
	expect(
		(await within(bar).findByTestId("portal-map-entry-button")).dataset.variant,
	).toBe("filled");
	const actions = screen.getByTestId("portal-finish-actions");
	expect(
		within(actions).getByTestId("portal-finish-record-another-button").dataset
			.variant,
	).toBe("default");
	expect(
		within(actions).getByTestId("portal-finish-show-qr-button"),
	).toBeTruthy();
	expect(
		actions.compareDocumentPosition(screen.getByTestId("portal-receipt-tear")) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
	expect(within(bar).getAllByRole("button")).toHaveLength(1);
});

it("keeps the same event invitation below the content without a receipt", async () => {
	projectState.data.is_dembrane_event_cta_enabled = true;
	renderFinish();
	const invitation = await screen.findByTestId("portal-finish-event-cta");
	expect(invitation.getAttribute("target")).toBe("_blank");
	expect(screen.queryByTestId("portal-finish-bar")).toBeNull();
	expect(
		screen
			.getByTestId("portal-finish-actions")
			.compareDocumentPosition(invitation) & Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
});

it("leaves no empty footer or session invitation when both are disabled", async () => {
	projectState.data.portal_card_plan = {
		journey: { recordAnother: false, sessionQr: false },
	};
	renderFinish();
	await screen.findByText("You can close this tab.");
	expect(screen.queryByTestId("portal-finish-show-qr-button")).toBeNull();
	expect(screen.queryByTestId("portal-finish-bar")).toBeNull();
});

it("always shows approved cards on older receipts without switching on the map", async () => {
	server.s.exists = true;
	projectState.data.portal_card_plan = {
		journey: { map: false, receipt: false },
	};
	renderFinish();
	await screen.findByTestId("portal-finish-share-button");
	expect(screen.queryByTestId("portal-map-entry-button")).toBeNull();
});

it("can keep a map and share link without inviting a new recording", async () => {
	server.s.exists = true;
	projectState.data.portal_card_plan = {
		journey: { map: true, recordAnother: false, sessionQr: false },
	};
	renderFinish();
	await screen.findByTestId("portal-map-entry-button");
	expect(
		screen.queryByTestId("portal-finish-record-another-button"),
	).toBeNull();
	fireEvent.click(screen.getByTestId("portal-finish-share-button"));
	await screen.findByTestId("portal-receipt-share-qr");
	expect(
		screen.queryByTestId("portal-receipt-share-session-qr-button"),
	).toBeNull();
});

it("marks a pending title on the device and lets the participant approve it", async () => {
	server.s.exists = true;
	server.s.items[0].status = "pending";
	renderFinish();
	await screen.findByRole("heading", { name: "Market day" });
	expect(screen.getByText("Unverified title")).toBeTruthy();
	fireEvent.click(screen.getAllByTestId("portal-receipt-keep-button")[0]);
	await waitFor(() =>
		expect(screen.queryByText("Unverified title")).toBeNull(),
	);
	expect(server.s.calls).toEqual(["decide title approved"]);
});

it("does not count removed points or show a seal for an empty receipt", async () => {
	server.s.exists = true;
	for (const i of server.s.items) i.status = "dropped";
	renderFinish();
	await screen.findByTestId("portal-receipt-section");
	expect(screen.queryByTestId("portal-receipt-checked")).toBeNull();
});

it("shows the count only for the last ten percent of a title or a popcorn", async () => {
	server.s.exists = true;
	renderFinish();
	await screen.findByTestId("portal-finish-edit-button");
	startEditing();
	for (const [id, max] of [
		["title", 60],
		["p1", 140],
	] as const) {
		const near = Math.ceil(max * 0.9);
		editText(id, "a".repeat(near - 1));
		expect(within(item(id)).queryByText(`${near - 1} / ${max}`)).toBeNull();
		editText(id, "a".repeat(near));
		expect(within(item(id)).getByText(`${near} / ${max}`)).toBeTruthy();
	}
	expect(within(item("p1")).getByText("Remove popcorn")).toBeTruthy();
});

it("without a receipt, keeps the full thank-you", async () => {
	renderFinish();
	await screen.findByTestId("portal-finish-show-qr-button");
	expect(
		screen.getByRole("heading", {
			level: 2,
			name: "Thank you for participating",
		}),
	).toBeTruthy();
	expect(await screen.findByText("You can close this tab.")).toBeTruthy();
	expect(screen.getByTestId("portal-finish-recorded")).toBeTruthy();
});

it("can undo leaving out a popcorn and cancel all edits without a write", async () => {
	server.s.exists = true;
	renderFinish();
	await screen.findByTestId("portal-receipt-section");
	startEditing();
	editText("title", "Market morning");
	fireEvent.click(
		within(item("p1")).getByTestId("portal-receipt-leave-out-button"),
	);
	expect(
		within(item("p1"))
			.getByText("More benches")
			.closest("[style*='line-through']"),
	).toBeTruthy();
	fireEvent.click(
		within(item("p1")).getByTestId("portal-receipt-put-back-button"),
	);
	expect(within(item("p1")).getByDisplayValue("More benches")).toBeTruthy();
	fireEvent.click(within(item("p2")).getByTestId("portal-receipt-keep-button"));
	fireEvent.click(screen.getByTestId("portal-finish-cancel-button"));
	expect(screen.getByText("Market day")).toBeTruthy();
	expect(screen.getByTestId("portal-receipt-not-checked")).toBeTruthy();
	expect(server.s.calls).toEqual([]);
});

it("Done sends changed fields and decisions together and keeps unchecked edits out of the public copy", async () => {
	server.s.exists = true;
	renderFinish();
	await screen.findByTestId("portal-receipt-section");
	startEditing();
	editText("title", " ");
	expect(
		screen.getByTestId("portal-finish-done-button").hasAttribute("disabled"),
	).toBe(true);
	editText("title", "Market morning");
	fireEvent.click(
		within(item("p1")).getByTestId("portal-receipt-leave-out-button"),
	);
	editText("p2", "Try Sunday");
	done();
	await screen.findByText("Market morning");
	expect(vi.mocked(editReceipt)).toHaveBeenCalledWith("c-1", [
		{
			edit: { text: "Market morning" },
			from: "approved",
			id: "title",
			rev: 1,
			status: "approved",
		},
		{ from: "approved", id: "p1", rev: 1, status: "dropped" },
		{
			edit: { phrase: "Try Sunday" },
			from: "pending",
			id: "p2",
			rev: 1,
			status: "pending",
		},
	]);
	expect(within(item("p2")).getByText("Try Sunday")).toBeTruthy();
	expect(screen.getByText("3 of 4 verified")).toBeTruthy();
	expect(server.s.calls).toEqual(["save"]);
});

it("keeps the session QR and recording together above the tear even with no approved cards", async () => {
	renderFinish();
	const body = await screen.findByTestId("portal-confirmation");
	const actions = screen.getByTestId("portal-finish-actions");
	expect(
		actions.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
	expect(
		within(actions).getByTestId("portal-finish-show-qr-button"),
	).toBeTruthy();
	expect(
		within(actions)
			.getByTestId("portal-finish-record-another-button")
			.getAttribute("href"),
	).toContain("/p-1/start");
	expect(screen.queryByTestId("portal-finish-bar")).toBeNull();
	expect(screen.queryByTestId("portal-finish-share-button")).toBeNull();
});

it("uses the host's public opening when the approved cards have no title", async () => {
	server.s.exists = true;
	server.s.items = server.s.items.filter((i) => i.block !== "title");
	projectState.data.default_conversation_title = "A better bus ride";
	renderFinish();
	expect(
		await screen.findByRole("heading", { name: "A better bus ride" }),
	).toBeTruthy();
});

it("edits the two thank-you lines separately and renders them as plain text", async () => {
	projectState.data.default_conversation_finish_text = "Old message";
	projectState.data.portal_card_plan = {
		journey: {
			thankYouSubtitle: "**Recorded** for {{CONVERSATION_ID}}",
			thankYouTitle: "Thank you {{PROJECT_ID}}",
		},
	};
	renderFinish();
	expect(
		await screen.findByRole("heading", { name: "Thank you p-1" }),
	).toBeTruthy();
	expect(screen.getByTestId("portal-finish-recorded").textContent).toBe(
		"**Recorded** for c-1",
	);
	expect(screen.queryByText("Old message")).toBeNull();
});

it("preserves a legacy finish message and its links until edited", async () => {
	projectState.data.default_conversation_finish_text =
		"Thank you. [Read more](https://example.com/{{PROJECT_ID}})";
	renderFinish();
	const message = await screen.findByTestId("portal-finish-custom-message");
	expect(
		within(message)
			.getByRole("link", { name: "Read more" })
			.getAttribute("href"),
	).toBe("https://example.com/p-1");
	expect(screen.getByTestId("portal-finish-recorded")).toBeTruthy();
});

it("offers no read-only link when only participant details are approved", async () => {
	server.s.exists = true;
	server.s.items = server.s.items.filter((i) => i.block === "demographics");
	renderFinish();
	await screen.findByTestId("portal-receipt-section");
	expect(screen.queryByTestId("portal-finish-share-button")).toBeNull();
	expect(screen.getByTestId("portal-finish-show-qr-button")).toBeTruthy();
});

it("offers neither Share nor Save when nothing is approved", async () => {
	server.s.exists = true;
	for (const i of server.s.items) i.status = "pending";
	server.s.items[1].id = "summary";
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-not-checked");
	expect(screen.getByText("0 of 5 verified")).toBeTruthy();
	expect(
		screen.getByText("Unverified summary").closest("h2, h3, h4, h5"),
	).toBeNull();
	expect(screen.getByText("Unverified title")).toBeTruthy();
	expect(screen.getAllByText("Unverified key point")).toHaveLength(2);
	expect(
		screen.getByTestId("portal-receipt-checked").querySelector("time"),
	).toBeNull();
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

it("opens only the safe copy in a fresh tab for bookmarking", async () => {
	server.s.exists = true;
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	try {
		renderFinish();
		fireEvent.click(await screen.findByTestId("portal-finish-share-button"));
		fireEvent.click(await screen.findByTestId("portal-receipt-bookmark"));
		expect(open).toHaveBeenCalledWith(
			expect.stringMatching(/p-1\/receipt\?k=share-token$/),
			"_blank",
			"noopener,noreferrer",
		);
	} finally {
		open.mockRestore();
	}
});

it("the sharing menu downloads only the shareable markdown", async () => {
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
	expect(screen.queryByTestId("portal-finish-save-button")).toBeNull();
	fireEvent.click(await screen.findByTestId("portal-finish-share-button"));
	fireEvent.click(await screen.findByTestId("portal-finish-save-button"));
	await waitFor(() => expect(click).toHaveBeenCalled());
	expect(await (saved as unknown as Blob).text()).toBe(
		server.view().share_markdown,
	);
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

it("shows the kind icon and approved phrase without repeating the source quote", async () => {
	server.s.exists = true;
	server.s.items[2].quote = "We need somewhere to sit";
	renderFinish(RECEIPT);
	await screen.findByTestId("portal-receipt-section");
	const phrase = within(item("p1")).getByText("More benches");
	expect(phrase.querySelector("svg")).toBeTruthy();
	const toggle = within(item("p1")).getByRole("button", {
		name: /More benches/,
	});
	fireEvent.click(toggle);
	expect(
		within(item("p1")).getByText("“We need somewhere to sit”"),
	).toBeTruthy();
	expect(toggle.getAttribute("aria-expanded")).toBe("true");
	fireEvent.click(toggle);
	expect(item("p1").querySelector("svg")).toBeTruthy();
	expect(within(item("p1")).queryByText(/somewhere to sit/)).toBeNull();
	expect(
		within(item("p1")).queryByTestId("portal-receipt-kind-info"),
	).toBeNull();
});

it("receiptNextStep offers the map only for an approved Popcorn with a share token", () => {
	const view = server.view() as unknown as Pick<
		ReceiptView,
		"items" | "share_token"
	>;
	expect(receiptNextStep("p-1")).toEqual({
		kind: "end",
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
	expect(receiptNextStep("p-1", pending).kind).toBe("end");
	expect(receiptNextStep("p-1", { ...view, share_token: "" }).kind).toBe("end");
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
	const record = screen.getByTestId("portal-finish-record-another-button");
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

it.each([false, true])(
	"the host's opt-in controls the last action when there is no map (%s)",
	async (enabled) => {
		server.s.exists = true;
		projectState.data.is_project_invite_enabled = enabled;
		projectState.data.is_dembrane_event_cta_enabled = !enabled;
		server.s.items = server.s.items.filter((i) => i.block !== "popcorn");
		renderFinish();
		await screen.findByTestId("portal-receipt-section");
		expect(
			screen.getByTestId("portal-finish-record-another-button").dataset.variant,
		).toBe("default");
		if (enabled) {
			const bar = screen.getByTestId("portal-finish-bar");
			expect(
				(await within(bar).findByTestId("portal-start-project-link"))
					.textContent,
			).toBe("Create a dembrane portal");
		} else expect(screen.queryByTestId("portal-finish-bar")).toBeNull();
		fireEvent.click(screen.getByTestId("portal-finish-share-button"));
		await screen.findByTestId("portal-receipt-share-qr");
		expect(screen.queryAllByTestId("portal-start-project-link")).toHaveLength(
			enabled ? 1 : 0,
		);
	},
);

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

	const text = title.getByTestId(
		"portal-receipt-edit-field",
	) as HTMLInputElement;
	fireEvent.change(text, { target: { value: "A wet morning" } });
	vi.mocked(editReceipt).mockRejectedValueOnce(new Error("not saved"));
	done();
	await screen.findByText("Your change was not saved. Try again.");
	expect(text.closest("fieldset")?.disabled).toBe(false);
	expect(text.value).toBe("A wet morning");
	done();
	expect(await screen.findByText("A wet morning")).toBeTruthy();
});

it("reconciles an intervening revision before saving, keeping the other draft intact", async () => {
	server.s.exists = true;
	renderFinish();
	await screen.findByTestId("portal-receipt-section");
	startEditing();
	editText("title", "Market morning");
	editText("summary:gems", "We want a market.");
	Object.assign(server.s.items[0], { rev: 2, text: "Market at noon" });
	server.bump();
	done();
	await screen.findByText("Market at noon");
	expect(screen.getByDisplayValue("Market morning")).toBeTruthy();
	expect(
		screen.getByTestId("portal-finish-done-button").hasAttribute("disabled"),
	).toBe(true);
	fireEvent.click(screen.getByText("Use latest version"));
	expect(screen.getByDisplayValue("Market at noon")).toBeTruthy();
	done();
	expect(await screen.findByText("We want a market.")).toBeTruthy();
	expect(vi.mocked(editReceipt).mock.calls.at(-1)?.[1]).toHaveLength(1);
});
