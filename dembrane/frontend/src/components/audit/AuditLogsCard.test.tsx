// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AuditLogEntry } from "@/components/settings/hooks";
import { AuditLogsCard } from "./AuditLogsCard";

const PROJECT = "0192f5a0-7b1c-7e3a-9c4d-2a5b9d7d0e9d";
const GONE = "0192f5a0-7b1c-7e3a-9c4d-2a5b11dbf5c4";

const entry = (over: Partial<AuditLogEntry>): AuditLogEntry => ({
	action: "project.update",
	action_label: "Change project",
	actor: { email: "ada@harbour.example", id: "u1", kind: "user", name: null },
	event_id: "e1",
	id: 1,
	ip: "198.51.100.23",
	object_id: PROJECT,
	object_label: "Project",
	object_name: "Quay plans",
	object_type: "project",
	project_id: PROJECT,
	project_name: "Quay plans",
	result: "ok",
	status: 200,
	timestamp: "2026-12-01T09:00:00Z",
	user_agent: null,
	workspace_id: "w1",
	workspace_name: "Harbour",
	...over,
});

const items = [
	entry({}),
	entry({
		action: "conversation.delete",
		action_label: "Delete conversation",
		id: 2,
		object_id: GONE,
		object_label: "Conversation",
		object_name: null,
		object_type: "conversation",
	}),
	entry({
		action: "session_policy.change",
		action_label: "Change time-outs",
		id: 3,
		object_id: "o1",
		object_label: "Time-outs",
		object_name: null,
		object_type: "session_policy",
		project_id: null,
		project_name: null,
		workspace_id: null,
		workspace_name: null,
	}),
];

const mocks = vi.hoisted(() => ({
	mutate: vi.fn(),
	organisations: [] as { id: string; name: string }[],
}));

vi.mock("@/components/settings/hooks", () => ({
	useAuditLogMetadata: () => ({
		data: { organisations: mocks.organisations },
		isLoading: false,
	}),
	useAuditLogsExport: () => ({ isPending: false }),
	useAuditLogsQuery: () => ({
		data: { has_more: false, items, next_cursor: null },
	}),
	useAuditRetention: () => ({
		data: {
			hold_months: 36,
			hold_until: null,
			max_months: 24,
			min_months: 6,
			months: 24,
		},
	}),
	useSetAuditRetention: () => ({ isPending: false, mutate: mocks.mutate }),
}));

i18n.load("en-US", {});
i18n.activate("en-US");

let phone = false;

beforeAll(() => {
	window.matchMedia = ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: phone && query.includes("max-width"),
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
	Element.prototype.scrollIntoView = () => {};
	window.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});

afterEach(() => {
	cleanup();
	phone = false;
	mocks.organisations = [];
	mocks.mutate.mockReset();
});

const renderCard = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<AuditLogsCard />
			</MantineProvider>
		</I18nProvider>,
	);

describe("AuditLogsCard", () => {
	it("names an object, with its kind and place below", async () => {
		renderCard();
		const [, named] = await screen.findAllByRole("row");
		const row = within(named as HTMLElement);
		expect(row.getByText("Quay plans")).toBeDefined();
		// The project is the object, so its name is not repeated as the place.
		expect(row.getByText("Project · Harbour")).toBeDefined();
	});

	it("tells an object without a name apart by the end of its id", async () => {
		renderCard();
		const [, , unnamed] = await screen.findAllByRole("row");
		const row = within(unnamed as HTMLElement);
		expect(row.getByText("Conversation 11dbf5c4")).toBeDefined();
		expect(row.getByText("Harbour / Quay plans")).toBeDefined();
	});

	it("has an address column only while addresses are shown", async () => {
		renderCard();
		await screen.findAllByRole("row");
		expect(screen.getAllByRole("columnheader")).toHaveLength(5);
		expect(screen.queryByText("198.51.100.23")).toBeNull();
		fireEvent.click(screen.getByLabelText("Show IP addresses"));
		expect(screen.getAllByRole("columnheader")).toHaveLength(6);
		expect(screen.getAllByText("198.51.100.23")).toHaveLength(items.length);
	});

	it("shows a cut address whole on hover and on tap", async () => {
		renderCard();
		const [, first] = await screen.findAllByRole("row");
		const address = within(first as HTMLElement).getByText(
			"ada@harbour.example",
		);
		expect(screen.queryByRole("tooltip")).toBeNull();
		fireEvent.pointerEnter(address, { pointerType: "mouse" });
		expect((await screen.findByRole("tooltip")).textContent).toBe(
			"ada@harbour.example",
		);
		fireEvent.pointerLeave(address, { pointerType: "mouse" });
		await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
		fireEvent.click(address);
		expect(await screen.findByRole("tooltip")).toBeDefined();
		fireEvent.blur(address);
		await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
	});

	it.each([
		["on a phone", true, "article", 2],
		// The first row is the table's header.
		["in the table", false, "row", 3],
	])(
		"keeps a word with a hyphen whole %s",
		async (_where, onPhone, role, at) => {
			phone = onPhone;
			renderCard();
			const third = (await screen.findAllByRole(role))[at] as HTMLElement;
			const word = within(third).getByText("time-outs");
			expect(word.className).toContain("inline-block");
			expect(third.textContent).toContain("Change time-outs");
		},
	);

	it("stacks the entries on a phone instead of a table", async () => {
		phone = true;
		renderCard();
		const [first] = await screen.findAllByRole("article");
		expect(screen.queryByRole("table")).toBeNull();
		// The action leads; who, what it was done to and when follow it.
		expect(first?.textContent).toMatch(
			/^Change project.*ada@harbour\.example.*Quay plans.*2026/,
		);
		const row = within(first as HTMLElement);
		expect(row.getByText("ada@harbour.example")).toBeDefined();
		expect(row.getByText("Change project")).toBeDefined();
		expect(row.getByText("Quay plans")).toBeDefined();
		expect(row.getByText("Succeeded")).toBeDefined();
		// Addresses stay off until asked for.
		expect(row.queryByText("198.51.100.23")).toBeNull();
	});

	it("asks before a shorter retention deletes entries", async () => {
		mocks.organisations = [{ id: "org1", name: "Harbour" }];
		renderCard();
		const pick = async (label: string) => {
			fireEvent.click(await screen.findByTestId("audit-retention-select"));
			fireEvent.click(await screen.findByRole("option", { name: label }));
		};

		await pick("6 months");
		expect(mocks.mutate).not.toHaveBeenCalled();
		expect(
			await screen.findByText(
				"Entries older than 6 months will be deleted for good tonight. This cannot be undone.",
			),
		).toBeTruthy();
		fireEvent.click(screen.getByTestId("audit-retention-confirm-confirm"));
		expect(mocks.mutate).toHaveBeenCalledWith(
			{ months: 6, orgId: "org1" },
			expect.anything(),
		);
	});
});
