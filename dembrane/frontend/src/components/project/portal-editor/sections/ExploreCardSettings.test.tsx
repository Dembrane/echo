// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ExploreSettings, MAX_EXPLORE_ROUNDS } from "@/lib/talkCards";
import { ExploreCardSettings } from "./ExploreCardSettings";

const initial: ExploreSettings = {
	crossPollination: false,
	endsAt: null,
	mode: "summarize",
	prompt: "",
	rounds: 1,
};

function Card(props: Partial<ComponentProps<typeof ExploreCardSettings>>) {
	const [value, setValue] = useState(props.value ?? initial);
	return (
		<ExploreCardSettings
			cardNumber={3}
			readOnly={false}
			last
			verify
			{...props}
			value={value}
			onChange={(next) => {
				setValue(next);
				props.onChange?.(next);
			}}
		/>
	);
}

const mount = (ui: ReactNode) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">{ui}</MantineProvider>
		</I18nProvider>,
	);

beforeEach(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	vi.stubGlobal("matchMedia", () => ({
		addEventListener: vi.fn(),
		matches: true,
		removeEventListener: vi.fn(),
	}));
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("Explore card settings", () => {
	it("keeps a prompt on every tab and can undo a suggestion without changing other cards", () => {
		const other = vi.fn();
		mount(
			<>
				<Card value={{ ...initial, rounds: 3 }} />
				<Card cardNumber={4} defaultOpen onChange={other} />
			</>,
		);
		const toggle = screen.getByTestId("portal-editor-explore-toggle-3");
		expect(toggle.textContent).toContain("3 cards");
		fireEvent.click(toggle);
		const card = within(screen.getByTestId("portal-editor-explore-settings-3"));
		const prompt = () => card.getByLabelText("Prompt") as HTMLTextAreaElement;
		fireEvent.change(prompt(), {
			target: { value: "Who has a different experience?" },
		});
		fireEvent.click(card.getByRole("tab", { name: "Edit card 2" }));
		fireEvent.click(card.getByText("Brainstorming"));
		expect(prompt().value).toContain("what if");
		fireEvent.click(card.getByText("Undo suggestion"));
		expect(prompt().value).toBe("Who has a different experience?");
		fireEvent.click(card.getByText("Deep democracy"));
		fireEvent.click(card.getByRole("switch"));
		fireEvent.click(card.getByRole("tab", { name: "Default" }));
		expect(prompt().value).toBe("Who has a different experience?");
		expect((card.getByRole("switch") as HTMLInputElement).checked).toBe(false);
		fireEvent.click(card.getByRole("tab", { name: "Edit card 2" }));
		expect(prompt().value).toContain("hasn’t been heard");
		expect((card.getByRole("switch") as HTMLInputElement).checked).toBe(true);
		fireEvent.click(card.getByText("Use default"));
		expect(prompt().value).toBe("Who has a different experience?");
		expect(other).not.toHaveBeenCalled();
	});
	it("selects an open card when focus enters from another card without changing its settings", () => {
		const selected = vi.fn();
		const changed = vi.fn();
		const run = vi.fn();
		mount(
			<>
				<Card cardNumber={2} defaultOpen />
				<Card
					defaultOpen
					onSelect={selected}
					onChange={changed}
					tryAction={
						<button type="button" onClick={run}>
							Try it
						</button>
					}
				/>
			</>,
		);
		const [other, current] = screen.getAllByLabelText("Generate");
		const action = screen.getByRole("button", { name: "Try it" });
		fireEvent.focus(current, { relatedTarget: other });
		expect(selected).toHaveBeenCalledOnce();
		fireEvent.focus(action, { relatedTarget: current });
		fireEvent.click(action);
		expect(selected).toHaveBeenCalledOnce();
		expect(run).toHaveBeenCalledOnce();
		expect(changed).not.toHaveBeenCalled();
	});

	it("supports a duration from either start and a local cutoff without mixing the two", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2030, 3, 10, 14, 0));
		const changed = vi.fn();
		mount(<Card defaultOpen onChange={changed} />);
		const generate = screen.getByLabelText("Generate") as HTMLSelectElement;
		expect(generate.options.length).toBe(MAX_EXPLORE_ROUNDS + 2);
		const pick = (value: string) =>
			fireEvent.change(generate, { target: { value } });
		pick("3");
		expect(screen.getAllByRole("tab")).toHaveLength(4);
		pick("duration");
		expect(screen.queryByRole("tab")).toBeNull();
		expect(changed).toHaveBeenLastCalledWith({
			...initial,
			duration: { from: "open", minutes: 5 },
			rounds: 3,
		});
		fireEvent.change(screen.getByLabelText("Start timer from"), {
			target: { value: "recording" },
		});
		expect(changed).toHaveBeenLastCalledWith({
			...initial,
			duration: { from: "recording", minutes: 5 },
			rounds: 3,
		});
		pick("time");
		const time = screen.getByLabelText("End date and time");
		fireEvent.change(time, { target: { value: "2030-04-10T13:59" } });
		expect(screen.getByRole("status").textContent).toContain(
			"Choose a future time",
		);
		fireEvent.change(time, { target: { value: "2030-04-10T15:30" } });
		expect(changed).toHaveBeenLastCalledWith({
			...initial,
			duration: undefined,
			endsAt: new Date(2030, 3, 10, 15, 30).toISOString(),
			rounds: 3,
		});
		pick("3");
		expect(changed).toHaveBeenLastCalledWith({
			...initial,
			duration: undefined,
			rounds: 3,
		});
	});
	it("warns at the deadline, even when collapsed, without writing the project", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2030, 3, 10, 14, 0));
		const changed = vi.fn();
		mount(
			<Card
				value={{
					...initial,
					endsAt: new Date(2030, 3, 10, 14, 1).toISOString(),
				}}
				verify={false}
				onChange={changed}
			/>,
		);
		const toggle = screen.getByRole("button", { name: /Until/ });
		act(() => vi.advanceTimersByTime(60_000));
		expect(toggle.textContent).toContain("Ended");
		fireEvent.click(toggle);
		expect(screen.getByRole("status").textContent).toContain(
			"Groups will skip Explore",
		);
		expect(screen.queryByText(/Next ·/)).toBeNull();
		expect(changed).not.toHaveBeenCalled();
	});

	it("lets observers inspect the prompt without changing them or running a try", () => {
		const changed = vi.fn();
		mount(
			<Card
				readOnly
				value={{ ...initial, mode: "custom", prompt: "Keep it short." }}
				tryAction={<button type="button">Try it</button>}
				onChange={changed}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: /Explore/ }));
		expect(screen.queryByText("Brainstorming")).toBeNull();
		expect(screen.queryByRole("button", { name: "Try it" })).toBeNull();
		expect(
			(screen.getByLabelText("Prompt") as HTMLTextAreaElement).readOnly,
		).toBe(true);
		expect(
			(
				screen.getByRole("switch", {
					name: /^Cross-pollination/,
				}) as HTMLInputElement
			).disabled,
		).toBe(true);
		expect(
			(screen.getByLabelText("Generate") as HTMLSelectElement).disabled,
		).toBe(true);
		expect(changed).not.toHaveBeenCalled();
	});
});
