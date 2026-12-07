// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DeckRail } from "./DeckRail";

beforeAll(() => {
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

const rail = (disabled: boolean, onClick = vi.fn(), children?: ReactNode) => {
	render(
		<MantineProvider>
			<DeckRail
				back={{ disabled, icon: "<", label: "Previous card", onClick }}
				pips={[
					{ id: "a", state: "approved" },
					{ id: "b", state: "current" },
					{ id: "c", state: "waiting" },
				]}
				count="Card 2 of 3"
				name={{ back: "back", count: "count", rail: "rail" }}
			>
				{children}
			</DeckRail>
		</MantineProvider>,
	);
	return onClick;
};

it("has one button, back, a pip per card in order and the count", () => {
	const onClick = rail(false);
	const box = screen.getByTestId("rail");
	expect(box.querySelectorAll("button")).toHaveLength(1);
	expect(screen.getByTestId("back").getAttribute("aria-label")).toBe(
		"Previous card",
	);
	expect(
		[...box.querySelectorAll("[data-state]")].map((p) =>
			p.getAttribute("data-state"),
		),
	).toEqual(["approved", "current", "waiting"]);
	expect(screen.getByTestId("count").textContent).toBe("Card 2 of 3");
	fireEvent.click(screen.getByTestId("back"));
	expect(onClick).toHaveBeenCalledTimes(1);
});

it("disables back, and adds a second line only when given one", () => {
	rail(true);
	expect((screen.getByTestId("back") as HTMLButtonElement).disabled).toBe(true);
	expect(screen.queryByTestId("second")).toBeNull();
	cleanup();
	rail(false, vi.fn(), <span data-testid="second">Finish</span>);
	expect(screen.getByTestId("second").textContent).toBe("Finish");
});
