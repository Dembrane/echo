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
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BulkDelete } from "./BulkDelete";
import { DeletedDataNotice } from "./DeletedDataNotice";
import { DeletedItemsList } from "./DeletedItemsList";
import { DeleteReportsChoice, DeletionNotice } from "./DeletionNotice";
import { GraceSetting } from "./DeletionPanels";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "" }),
}));

const api = vi.hoisted(() => ({
	bulk: vi.fn(),
	bulkOptions: vi.fn(),
	bulkPreview: vi.fn(),
	deletedWorkspaces: vi.fn(),
	destroy: vi.fn(),
	gracePreview: vi.fn(),
	notices: vi.fn(),
	orgSettings: vi.fn(),
	recentlyDeleted: vi.fn(),
	restore: vi.fn(),
	restoreBatch: vi.fn(),
	setGraceDays: vi.fn(),
	workspaceSettings: vi.fn(),
}));

vi.mock("./api", async (original) => {
	const real = await original<typeof import("./api")>();
	const { useQuery } = await import("@tanstack/react-query");
	return {
		...real,
		deletionApi: api,
		useDeletionNotices: (id: string) =>
			useQuery({
				queryFn: () => api.notices(id),
				queryKey: ["notices", id],
			}),
		useWorkspaceDeletionSettings: (id: string) =>
			useQuery({
				queryFn: () => api.workspaceSettings(id),
				queryKey: ["settings", id],
			}),
	};
});
vi.mock("@/components/common/Toaster", () => ({
	toast: { success: vi.fn() },
}));
// The date field is Mantine's own; these tests drive the count and the confirmation.
vi.mock("@mantine/dates", () => ({
	DatePickerInput: ({ onChange }: { onChange: (v: Date) => void }) => (
		<button type="button" onClick={() => onChange(new Date("2026-01-01"))}>
			pick-date
		</button>
	),
}));

i18n.load("en-US", {});
i18n.activate("en-US");

beforeAll(() => {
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
	window.ResizeObserver =
		window.ResizeObserver ||
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
});

afterEach(() => {
	cleanup();
	for (const mock of Object.values(api)) mock.mockReset();
});

const show = (node: ReactNode) =>
	render(
		<QueryClientProvider
			client={
				new QueryClient({ defaultOptions: { queries: { retry: false } } })
			}
		>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter>{node}</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);

describe("bulk delete", () => {
	it("takes the reports along only when ticked", async () => {
		api.workspaceSettings.mockResolvedValue({
			grace_days: 7,
			mode: "execute",
		});
		api.bulkOptions.mockResolvedValue({ projects: [], tags: [] });
		api.bulkPreview.mockResolvedValue({ conversations: 2 });
		api.bulk.mockResolvedValue({ batch_id: "b", deleted: 2 });
		show(<BulkDelete workspaceId="w1" />);
		fireEvent.click(screen.getByText("pick-date"));
		fireEvent.click(
			screen.getByRole("button", { name: "Count conversations" }),
		);
		const box = await screen.findByRole("checkbox", {
			name: "Also delete reports that used them",
		});
		expect(box).toHaveProperty("checked", false);
		fireEvent.click(box);
		fireEvent.change(screen.getByLabelText("Type 2 to confirm"), {
			target: { value: "2" },
		});
		fireEvent.click(
			screen.getByRole("button", { name: "Delete 2 conversations" }),
		);
		await waitFor(() =>
			expect(api.bulk).toHaveBeenCalledWith(
				"w1",
				expect.objectContaining({ delete_reports: true }),
			),
		);
	});

	it("deletes only after the count is typed", async () => {
		api.bulkOptions.mockResolvedValue({ projects: [], tags: [] });
		api.bulkPreview.mockResolvedValue({ conversations: 12 });
		api.bulk.mockResolvedValue({ batch_id: "b", deleted: 12 });
		show(<BulkDelete workspaceId="w1" />);
		const count = screen.getByRole("button", { name: "Count conversations" });
		expect(count).toHaveProperty("disabled", true);
		fireEvent.click(screen.getByText("pick-date"));
		fireEvent.click(count);
		const confirm = await screen.findByRole("button", {
			name: "Delete 12 conversations",
		});
		expect(confirm).toHaveProperty("disabled", true);
		const field = screen.getByLabelText("Type 12 to confirm");
		fireEvent.change(field, { target: { value: "1" } });
		expect(confirm).toHaveProperty("disabled", true);
		fireEvent.change(field, { target: { value: "12" } });
		fireEvent.click(confirm);
		await waitFor(() =>
			expect(api.bulk).toHaveBeenCalledWith("w1", {
				confirm_count: 12,
				delete_reports: false,
				ended_before: new Date("2026-01-01").toISOString(),
				project_ids: [],
				tag_ids: [],
			}),
		);
	});
});

describe("the delete dialog's words", () => {
	const settings = (grace_days: number, mode: "report" | "execute") =>
		api.workspaceSettings.mockResolvedValue({ grace_days, mode });

	it("says how long it can be restored and what permanent deletion takes", async () => {
		settings(7, "execute");
		const { container } = show(
			<DeletionNotice kind="conversation" workspaceId="w1" />,
		);
		await waitFor(() =>
			expect(container.textContent).toContain(
				"A workspace admin can restore it for 7 days. After that it is permanently deleted",
			),
		);
	});

	it.each([7, 0])(
		"claims no time limit where permanent deletion is not switched on (%s days)",
		async (days) => {
			settings(days, "report");
			const { container } = show(
				<DeletionNotice kind="project" workspaceId="w1" />,
			);
			await waitFor(() =>
				expect(container.textContent).toMatch(
					/A workspace admin can restore it\.$/,
				),
			);
		},
	);

	it("says it cannot be undone with a window of zero days", async () => {
		settings(0, "execute");
		const { container } = show(
			<DeletionNotice kind="workspace" workspaceId="w1" />,
		);
		await waitFor(() =>
			expect(container.textContent).toContain(
				"Members lose access at once. This cannot be undone. It is permanently deleted within a day",
			),
		);
	});
});

describe("the reports tick box", () => {
	it("is offered only where permanent deletion is switched on", async () => {
		api.workspaceSettings.mockResolvedValue({ grace_days: 7, mode: "report" });
		show(
			<>
				<DeletionNotice kind="project" workspaceId="w1" />
				<DeleteReportsChoice
					workspaceId="w1"
					checked={false}
					onChange={() => {}}
				/>
			</>,
		);
		await screen.findByText(/admin can restore it/);
		expect(screen.queryByRole("checkbox")).toBeNull();
	});
});

describe("the undo window", () => {
	const field = () =>
		screen.findByLabelText("Days before a deleted item is deleted permanently");
	const setTo = async (days: string) => {
		fireEvent.change(await field(), { target: { value: days } });
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
	};
	const signedIn = () =>
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({ email: "a@b.nl", recent_sign_in: true }),
						{ headers: { "Content-Type": "application/json" } },
					),
			),
		);
	const open = () => {
		api.orgSettings.mockResolvedValue({ grace_days: 7, mode: "execute" });
		api.setGraceDays.mockResolvedValue({ grace_days: 2, mode: "execute" });
		signedIn();
		show(<GraceSetting orgId="o1" />);
	};
	afterEach(() => {
		sessionStorage.clear();
		vi.unstubAllGlobals();
	});

	it.each([
		["2", 3, "3 deleted items older than 2 days can no longer be restored."],
		["1", 1, "1 deleted item older than 1 day can no longer be restored."],
		["0", 5, "5 deleted items can no longer be restored."],
	])(
		"shortened to %s days, counts what goes and asks for the name",
		async (days, items, said) => {
			api.gracePreview.mockResolvedValue({
				confirm_word: "Gemeente Voorbeeldstad",
				items,
			});
			open();
			await setTo(days);
			const typed = await screen.findByRole("textbox", {
				name: /Gemeente Voorbeeldstad/,
			});
			const dialog = screen.getByRole("dialog");
			expect(dialog.textContent).toContain("Shorten the time to restore?");
			expect(dialog.textContent).toContain(said);
			expect(api.setGraceDays).not.toHaveBeenCalled();
			fireEvent.change(typed, { target: { value: "Gemeente Voorbeeldstad" } });
			fireEvent.click(screen.getByTestId("risky-confirm"));
			await waitFor(() =>
				expect(api.setGraceDays).toHaveBeenCalledWith(
					"o1",
					Number(days),
					"Gemeente Voorbeeldstad",
				),
			);
		},
	);

	it("lengthens in one step", async () => {
		open();
		await setTo("30");
		await waitFor(() =>
			expect(api.setGraceDays).toHaveBeenCalledWith("o1", 30, undefined),
		);
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(api.gracePreview).not.toHaveBeenCalled();
	});
});

describe("the undo window before permanent deletion is switched on", () => {
	it("says nothing is lost by shortening it", async () => {
		api.orgSettings.mockResolvedValue({ grace_days: 7, mode: "report" });
		api.gracePreview.mockResolvedValue({ confirm_word: "Harbour", items: 0 });
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({ email: "a@b.nl", recent_sign_in: true }),
						{ headers: { "Content-Type": "application/json" } },
					),
			),
		);
		show(<GraceSetting orgId="o1" />);
		fireEvent.change(
			await screen.findByLabelText(
				"Days before a deleted item is deleted permanently",
			),
			{ target: { value: "2" } },
		);
		screen.getByText(
			"Permanent deletion is not switched on yet: everything deleted can still be restored.",
		);
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		await screen.findByRole("textbox", { name: /Harbour/ });
		expect(screen.getByRole("dialog").textContent).toContain(
			"Nothing is lost now. This applies once permanent deletion is switched on.",
		);
		vi.unstubAllGlobals();
		sessionStorage.clear();
	});
});

describe("the notice beside what was built on deleted data", () => {
	it("shows for a marked report and for marked analysis only", async () => {
		api.notices.mockResolvedValue({ analysis: false, report_ids: [4] });
		show(
			<>
				<DeletedDataNotice projectId="p1" reportId={4} />
				<DeletedDataNotice projectId="p1" reportId={5} />
				<DeletedDataNotice projectId="p1" />
			</>,
		);
		await waitFor(() =>
			expect(
				screen.getAllByText(
					"Partly built on data that has since been deleted.",
				),
			).toHaveLength(1),
		);
	});
});

describe("recently deleted", () => {
	const item = {
		batch_id: null,
		deleted_at: "2026-11-01T10:00:00.000Z",
		deleted_by_name: "Anne Admin",
		destroy_after: "2026-11-08T10:00:00.000Z",
		destroying: false,
		id: "c1",
		name: "Over de kade",
		type: "conversation" as const,
	};
	const page = (mode: "report" | "execute") => ({
		backup_retention_days: 7,
		grace_days: 7,
		items: [item],
		mode,
		page: 1,
		page_size: 100,
		total: 1,
	});

	it("shows no end date for an item nothing will delete", async () => {
		api.recentlyDeleted.mockResolvedValue({
			...page("report"),
			items: [{ ...item, destroy_after: null }],
		});
		show(<DeletedItemsList scope={{ workspaceId: "w1" }} />);
		await screen.findByText("No time limit");
		expect(screen.queryByText(/Can be restored until/)).toBeNull();
	});

	it("restores from the row", async () => {
		api.recentlyDeleted.mockResolvedValue(page("execute"));
		api.restore.mockResolvedValue({});
		show(<DeletedItemsList scope={{ workspaceId: "w1" }} />);
		fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
		await waitFor(() =>
			expect(api.restore).toHaveBeenCalledWith({ workspaceId: "w1" }, item),
		);
	});

	const openDelete = async (shown: object) => {
		api.recentlyDeleted.mockResolvedValue({
			...page("execute"),
			items: [shown],
		});
		show(<DeletedItemsList scope={{ workspaceId: "w1" }} />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete permanently" }),
		);
		return screen.findByRole("dialog");
	};

	it.each([false, true])(
		"confirms what goes, reports ticked: %s",
		async (with_reports) => {
			const dialog = await openDelete({ ...item, with_reports });
			expect(dialog.textContent).toContain(
				"Over de kade will be deleted for good, with its audio and transcript.",
			);
			expect(dialog.textContent?.includes("Reports that used it")).toBe(
				with_reports,
			);
			expect(dialog.textContent).not.toContain("analysis");
		},
	);

	it("counts what a project holds, in the singular where there is one", async () => {
		const dialog = await openDelete({
			...item,
			contents: { conversations: 1, reports: 2 },
			name: "Kade",
			type: "project",
		});
		expect(dialog.textContent).toContain(
			"Kade and everything in it will be deleted for good: 1 conversation and 2 reports.",
		);
	});

	it("counts what a workspace holds, and deletes it once its name is typed", async () => {
		const workspace = {
			...item,
			contents: { conversations: 61, projects: 4, reports: 9 },
			id: "w9",
			name: "Pilot 2025",
			type: "workspace" as const,
		};
		api.deletedWorkspaces.mockResolvedValue({
			...page("execute"),
			items: [workspace],
		});
		api.destroy.mockResolvedValue({});
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({ email: "a@b.nl", recent_sign_in: true }),
						{ headers: { "Content-Type": "application/json" } },
					),
			),
		);
		show(<DeletedItemsList scope={{ orgId: "o1" }} />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete permanently" }),
		);
		const typed = await screen.findByRole("textbox");
		expect(screen.getByRole("dialog").textContent).toContain(
			"Pilot 2025 and everything in it will be deleted for good: 4 projects, 61 conversations and 9 reports.",
		);
		fireEvent.change(typed, { target: { value: "Pilot 2025" } });
		fireEvent.click(screen.getByTestId("risky-confirm"));
		await waitFor(() =>
			expect(api.destroy).toHaveBeenCalledWith(
				{ orgId: "o1" },
				workspace,
				"Pilot 2025",
			),
		);
		vi.unstubAllGlobals();
	});

	it("offers no permanent delete where it is not switched on", async () => {
		api.recentlyDeleted.mockResolvedValue(page("report"));
		show(<DeletedItemsList scope={{ workspaceId: "w1" }} />);
		await screen.findByRole("button", { name: "Restore" });
		expect(
			screen.queryByRole("button", { name: "Delete permanently" }),
		).toBeNull();
	});
});
