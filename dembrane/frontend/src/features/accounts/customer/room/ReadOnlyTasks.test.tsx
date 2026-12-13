// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { TaskT } from "../../contract/contract.gen";
import * as fx from "../../contract/fixtures.gen";
import { taskText } from "../../format";

// What a room member sees of the tasks on the offer and the DPA: every one with its answer
// and review note, and nothing to press: ReadOnlyTasks({ tasks, documents }).
const load = async () => (await import("./ReadOnlyTasks")).ReadOnlyTasks;

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia ??= ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const answered: TaskT = {
	...fx.signTask,
	code: null,
	id: "0199a1b9-0000-7000-8000-0000000000aa",
	kind: "upload",
	params: null,
	response_file_name: "collegebesluit.pdf",
	response_text: "Besluit van het college",
	review_note: "Graag de getekende versie",
	reviewed_at: "2026-09-29T10:00:00.000Z",
	status: "changes_requested",
	submitted_at: "2026-09-29T09:00:00.000Z",
	title: "Stuur ons het collegebesluit",
};

const show = async (tasks: TaskT[]) => {
	const ReadOnlyTasks = await load();
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<MemoryRouter>
					<ReadOnlyTasks
						tasks={tasks}
						documents={fx.accountPage.documents.filter(
							(d) => d.kind !== "invoice",
						)}
					/>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);
};

describe("the tasks, read only", () => {
	it("shows each task with its answer, its file's name and the review note", async () => {
		await show([fx.whoSignsTask, fx.signTask, answered]);
		const list = screen.getByTestId("room-tasks");
		expect(list.textContent).toContain("Stuur ons het collegebesluit");
		expect(list.textContent).toContain("Besluit van het college");
		expect(list.textContent).toContain("Graag de getekende versie");
		const file = within(list).getByText("collegebesluit.pdf");
		// The name only: no route serves a task's file to the customer side.
		expect(file.closest("a")).toBeNull();
		expect(document.querySelector('a[download], a[href*="file"]')).toBeNull();
	});

	it("offers nothing to answer, upload, sign or send", async () => {
		await show([fx.whoSignsTask, fx.signTask, answered]);
		const list = screen.getByTestId("room-tasks");
		expect(list.querySelector('input[type="file"]')).toBeNull();
		expect(list.querySelector("textarea")).toBeNull();
		expect(list.querySelector('[data-testid^="action-"]')).toBeNull();
		expect(within(list).queryAllByRole("button")).toHaveLength(0);
	});

	it("titles each known task by what it is, not as a request to those who run the account", async () => {
		const dpa = {
			...fx.signTask,
			code: "sign_dpa" as const,
			id: "0199a1b9-0000-7000-8000-0000000000ab",
		};
		await show([fx.whoSignsTask, fx.signTask, dpa, answered]);
		// The title is the line's first text; the fact follows under it.
		const titles = screen
			.getAllByTestId("room-task")
			.map((r) => r.querySelector("p")?.textContent);
		expect(titles).toEqual([
			"Who signs the offer",
			"Signing the offer",
			"Signing the DPA",
			// No code: the task's own title.
			"Stuur ons het collegebesluit",
		]);
		const list = screen.getByTestId("room-tasks");
		expect(list.textContent).not.toContain("Tell us who signs");
		expect(list.textContent).not.toContain("Review and sign");
	});

	it("keeps the DPA in the description of an answer that covered both documents", async () => {
		await show([
			{ ...fx.whoSignsTask, params: { dpa_same: "true" }, status: "done" },
		]);
		expect(screen.getByText("Who signs the offer and the DPA")).toBeTruthy();
	});

	it("falls back to the task's own title for a code with no read-only form", () => {
		const billing = { ...fx.billingTask };
		expect(taskText(billing, "reads").title).toBe(taskText(billing).title);
	});
});
