// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { type Lens, LensRail } from "./LensRail";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	vi.stubGlobal("matchMedia", (query: string) => ({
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

afterEach(cleanup);

const LENSES: Lens[] = [
	{ id: "listen", label: "Listen" },
	{ id: "explore", label: "Explore" },
	{ chip: "Ready", id: "verify", label: "Verify" },
];

const rail = (active: string, onSelect = vi.fn()) => {
	render(
		<MantineProvider>
			<LensRail items={LENSES} active={active} onSelect={onSelect} />
		</MantineProvider>,
	);
	return onSelect;
};

it("is a tablist of the lenses in order, with the active one selected", () => {
	rail("explore");
	expect(screen.getByRole("tablist", { name: "Mode" })).toBeTruthy();
	const tabs = screen.getAllByRole("tab");
	expect(tabs.map((t) => t.getAttribute("data-testid"))).toEqual([
		"portal-lens-listen",
		"portal-lens-explore",
		"portal-lens-verify",
	]);
	expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual([
		"false",
		"true",
		"false",
	]);
});

it("puts a hidden separator between lenses, not before the first", () => {
	rail("listen");
	const separators = screen
		.getByTestId("portal-lens-rail")
		.querySelectorAll("[aria-hidden]");
	expect(separators).toHaveLength(2);
	expect(screen.getByRole("tab", { name: /listen/i }).textContent).toBe(
		"Listen",
	);
});

it("shows a chip after the label, inside the tab", () => {
	rail("listen");
	const chip = screen.getByTestId("portal-lens-verify-chip");
	expect(chip.textContent).toBe("Ready");
	expect(screen.getByTestId("portal-lens-verify").contains(chip)).toBe(true);
	expect(screen.queryByTestId("portal-lens-explore-chip")).toBeNull();
});

it("selecting a lens reports its id", () => {
	const onSelect = rail("listen");
	fireEvent.click(screen.getByTestId("portal-lens-verify"));
	expect(onSelect).toHaveBeenCalledWith("verify");
});
