// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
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

const rail = (children?: ReactNode) =>
	render(
		<MantineProvider>
			<DeckRail
				pips={[
					{ id: "a", state: "approved" },
					{ id: "b", state: "current" },
					{ id: "c", state: "waiting" },
				]}
				count="Card 2 of 3"
				name={{ count: "count", rail: "rail" }}
			>
				{children}
			</DeckRail>
		</MantineProvider>,
	);

it("has no buttons, a pip per card in order and the count", () => {
	rail();
	const box = screen.getByTestId("rail");
	expect(box.querySelectorAll("button")).toHaveLength(0);
	expect(
		[...box.querySelectorAll("[data-state]")].map((p) =>
			p.getAttribute("data-state"),
		),
	).toEqual(["approved", "current", "waiting"]);
	expect(screen.getByTestId("count").textContent).toBe("Card 2 of 3");
});

it("adds a second line only when given one", () => {
	rail();
	expect(screen.queryByTestId("second")).toBeNull();
	cleanup();
	rail(<span data-testid="second">Finish</span>);
	expect(screen.getByTestId("second").textContent).toBe("Finish");
});
