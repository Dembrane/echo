// @vitest-environment jsdom
import type { Message } from "@ai-sdk/react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PortalFrame } from "../../frame/PortalFrame";
import {
	type ExploreDeckPosition,
	ExploreQuestionDeck,
	extractStarterQuestions,
} from "./ExploreQuestionDeck";

const capture = vi.hoisted(() => vi.fn());
vi.mock("posthog-js", () => ({ default: { capture } }));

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
	capture.mockReset();
});

describe("extractStarterQuestions", () => {
	it("takes each open question once, without list markers or the lead-in", () => {
		expect(
			extractStarterQuestions(
				"Welcome to the session.\n1. What brought you here?\n- How do you feel?\n* what brought you here?\nThanks. What would you change? Tell us more.",
			),
		).toEqual([
			"What brought you here?",
			"How do you feel?",
			"What would you change?",
		]);
	});

	it("has none for an empty or question-free description", () => {
		expect(extractStarterQuestions(null)).toEqual([]);
		expect(extractStarterQuestions("Just talk freely.")).toEqual([]);
	});

	it("stops at six", () => {
		const many = Array.from({ length: 9 }, (_, i) => `Question ${i}?`).join(
			"\n",
		);
		expect(extractStarterQuestions(many)).toHaveLength(6);
	});
});

const STARTERS = "What brought you here?\nWhat would you change?";
const ai = (id: string, content: string): Message => ({
	content,
	id,
	role: "assistant",
});

type Props = Partial<ComponentProps<typeof ExploreQuestionDeck>>;

const Deck = (props: Props) => {
	const [position, setPosition] = useState<ExploreDeckPosition>({
		index: 0,
		rated: [],
	});
	return (
		<ExploreQuestionDeck
			description={STARTERS}
			messages={[]}
			status="ready"
			error={undefined}
			waiting={false}
			aiUnavailable={false}
			canAsk={false}
			cooldownTime={null}
			position={position}
			onPosition={setPosition}
			onAsk={() => {}}
			{...props}
		/>
	);
};

const page = (props: Props = {}) => (
	<I18nProvider i18n={i18n}>
		<MantineProvider>
			<PortalFrame channel={null}>
				<Deck {...props} />
			</PortalFrame>
		</MantineProvider>
	</I18nProvider>
);

const question = () =>
	screen.getByTestId("portal-explore-question").textContent;
const count = () => screen.getByTestId("portal-explore-count").textContent;
const button = (id: string) =>
	screen.getByTestId(`portal-explore-${id}-button`) as HTMLButtonElement;

/** jsdom has no PointerEvent: a MouseEvent named like one carries the coordinates. */
const pointer = (type: string, x: number) =>
	act(() => {
		const event = new MouseEvent(type, { bubbles: true, clientX: x });
		Object.defineProperty(event, "pointerId", { value: 1 });
		screen.getByTestId("portal-explore-card").dispatchEvent(event);
	});
const swipe = (dx: number) => {
	pointer("pointerdown", 200);
	pointer("pointermove", 200 + dx / 2);
	pointer("pointermove", 200 + dx);
	pointer("pointerup", 200 + dx);
};

it("opens on the first starter question with no wait", () => {
	const onAsk = vi.fn();
	render(page({ canAsk: true, onAsk }));
	expect(question()).toBe("What brought you here?");
	expect(screen.getByTestId("portal-explore-kicker").textContent).toBe(
		"Starter question",
	);
	expect(count()).toBe("Question 1 of 2");
	expect(onAsk).not.toHaveBeenCalled();
});

it("asks by itself when the host wrote no starter questions", () => {
	const onAsk = vi.fn();
	render(page({ canAsk: true, description: "", onAsk }));
	expect(onAsk).toHaveBeenCalledTimes(1);
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Listening for your first question...",
	);
});

it("rates with the buttons, reports only the source and rating, and moves on", () => {
	render(page({ messages: [ai("a1", "And why is that?")] }));
	fireEvent.click(button("good"));
	expect(capture).toHaveBeenLastCalledWith("portal_explore_question_rated", {
		rating: "good",
		source: "starter",
	});
	expect(question()).toBe("What would you change?");
	fireEvent.click(button("bad"));
	expect(capture).toHaveBeenLastCalledWith("portal_explore_question_rated", {
		rating: "bad",
		source: "starter",
	});
	expect(question()).toBe("And why is that?");
	expect(screen.getByTestId("portal-explore-kicker").textContent).toBe(
		"Follow-up question",
	);
	fireEvent.click(button("previous"));
	expect(question()).toBe("What would you change?");
	fireEvent.click(button("good"));
	expect(question()).toBe("And why is that?");
	expect(capture).toHaveBeenCalledTimes(2);
});

it("rates with a swipe: right is good, left is not helpful, a short drag is neither", () => {
	render(page({ messages: [ai("a1", "And why is that?")] }));
	swipe(30);
	expect(question()).toBe("What brought you here?");
	expect(capture).not.toHaveBeenCalled();
	swipe(120);
	expect(capture).toHaveBeenLastCalledWith("portal_explore_question_rated", {
		rating: "good",
		source: "starter",
	});
	expect(question()).toBe("What would you change?");
	swipe(-120);
	expect(capture).toHaveBeenLastCalledWith("portal_explore_question_rated", {
		rating: "bad",
		source: "starter",
	});
	expect(question()).toBe("And why is that?");
});

it("asks for the next follow-up on the last card, once, and lands on it as it arrives", () => {
	const onAsk = vi.fn();
	const { rerender } = render(page({ canAsk: true, onAsk }));
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("good"));
	expect(onAsk).toHaveBeenCalledTimes(1);
	rerender(page({ canAsk: true, onAsk }));
	expect(onAsk).toHaveBeenCalledTimes(1);

	rerender(page({ onAsk, status: "submitted" }));
	fireEvent.click(button("good"));
	expect(count()).toBe("Question 3 of 3");
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Finding the next question...",
	);

	rerender(
		page({
			messages: [ai("a1", "What did that cost you?")],
			onAsk,
			status: "streaming",
		}),
	);
	expect(question()).toBe("What did that cost you?");
	expect(count()).toBe("Question 3 of 3");
});

it("asks again after a failed request, up to three times, without a pulsing wait beside the error", () => {
	const onAsk = vi.fn();
	const props = { description: "One question?", onAsk };
	const { rerender } = render(page({ ...props, canAsk: true }));
	expect(onAsk).toHaveBeenCalledTimes(1);
	fireEvent.click(button("good"));
	for (const tries of [2, 3, 3]) {
		rerender(page({ ...props, error: new Error("Internal Server Error") }));
		expect(screen.queryByTestId("portal-explore-thinking")).toBeNull();
		rerender(page({ ...props, canAsk: true }));
		expect(onAsk).toHaveBeenCalledTimes(tries);
	}
});

it("shows the cooldown while the next question waits for it", () => {
	render(page({ cooldownTime: "0:08", description: "One question?" }));
	fireEvent.click(button("bad"));
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Finding the next question...",
	);
	expect(screen.getByTestId("portal-explore-cooldown").textContent).toBe(
		"Next question in 0:08",
	);
});

it("labels both ratings in words and keeps Check receipt one tap away", () => {
	const onVerify = vi.fn();
	render(page({ onVerify }));
	expect(button("bad").textContent).toBe("Not helpful");
	expect(button("good").textContent).toBe("Good question");
	fireEvent.click(button("check-receipt"));
	expect(onVerify).toHaveBeenCalledTimes(1);
	expect(document.body.textContent).not.toContain("Go deeper");
});

it("has no Check receipt when Verify is off", () => {
	render(page());
	expect(
		screen.queryByTestId("portal-explore-check-receipt-button"),
	).toBeNull();
});
