// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ActionButton } from "./ActionButton";
import { RecordPage } from "./RecordPage";
import { SplitDrawer } from "./SplitDrawer";

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia ??= (() => ({
		addEventListener() {},
		addListener() {},
		matches: false,
		removeEventListener() {},
		removeListener() {},
	})) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);
function show(content: ReactNode) {
	render(
		<MantineProvider env="test">
			<I18nProvider i18n={i18n}>
				<MemoryRouter>{content}</MemoryRouter>
			</I18nProvider>
		</MantineProvider>,
	);
}
it("switches record sections with the keyboard while keeping the parent link", () => {
	show(
		<RecordPage
			title="Example"
			breadcrumbs={[{ label: "Library", to: "/library" }, { label: "Example" }]}
			tabs={[
				{ label: "Info", panel: "About", value: "info" },
				{ label: "Files", panel: "Documents", value: "files" },
			]}
		/>,
	);
	expect(
		screen.getByRole("link", { name: /Library/ }).getAttribute("href"),
	).toBe("/library");
	fireEvent.keyDown(screen.getByRole("tab", { name: "Info" }), { key: "End" });
	expect(document.activeElement).toBe(
		screen.getByRole("tab", { name: "Files" }),
	);
	expect(screen.getByRole("tabpanel").textContent).toBe("Documents");
});
it("navigates a preview without stealing shortcuts from text input", () => {
	const next = vi.fn();
	show(
		<SplitDrawer
			mode="split"
			opened
			title="Example"
			onClose={() => {}}
			onNext={next}
		>
			<input aria-label="Description" />
		</SplitDrawer>,
	);
	fireEvent.keyDown(screen.getByRole("textbox"), { key: "j" });
	expect(next).not.toHaveBeenCalled();
	fireEvent.keyDown(window, { key: "j" });
	expect(next).toHaveBeenCalledOnce();
});
it("explains a blocked action and omits unavailable actions", () => {
	const click = vi.fn();
	show(
		<>
			<ActionButton decision={null} onClick={click}>
				Hidden
			</ActionButton>
			<ActionButton
				decision={{
					code: "archived",
					reason: "This record is archived.",
					state: "blocked",
				}}
				onClick={click}
			>
				Edit
			</ActionButton>
		</>,
	);
	expect(screen.queryByText("Hidden")).toBeNull();
	const edit = screen.getByRole("button", { name: "Edit" });
	expect(edit.getAttribute("aria-describedby")).toBe(
		screen.getByText("This record is archived.").id,
	);
	fireEvent.click(edit);
	expect(click).not.toHaveBeenCalled();
});
