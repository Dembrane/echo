// @vitest-environment jsdom
import type { Message } from "@ai-sdk/react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
			askBlocked={false}
			cooldownTime={null}
			autoAsk={false}
			position={position}
			onPosition={setPosition}
			onAsk={() => {}}
			onAutoAsk={() => {}}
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

it("opens on the first starter question with no wait", () => {
	const onAutoAsk = vi.fn();
	render(page({ autoAsk: true, onAutoAsk }));
	expect(question()).toBe("What brought you here?");
	expect(screen.getByTestId("portal-explore-kicker").textContent).toBe(
		"Starter question",
	);
	expect(count()).toBe("Question 1 of 2");
	expect(onAutoAsk).not.toHaveBeenCalled();
});

it("asks by itself when the host wrote no starter questions", () => {
	const onAutoAsk = vi.fn();
	render(
		page({ autoAsk: true, description: "", onAutoAsk, status: "submitted" }),
	);
	expect(onAutoAsk).toHaveBeenCalledTimes(1);
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Listening for your first question...",
	);
});

it("skips through the cards, wrapping at the end, and steps back", () => {
	render(page({ messages: [ai("a1", "And why is that?")] }));
	fireEvent.click(button("skip"));
	expect(question()).toBe("What would you change?");
	fireEvent.click(button("skip"));
	expect(question()).toBe("And why is that?");
	expect(screen.getByTestId("portal-explore-kicker").textContent).toBe(
		"Follow-up question",
	);
	fireEvent.click(button("previous"));
	expect(question()).toBe("What would you change?");
	fireEvent.click(button("skip"));
	fireEvent.click(button("skip"));
	expect(question()).toBe("What brought you here?");
});

it("marks a good question and reports only the source and rating", () => {
	render(page());
	fireEvent.click(button("good"));
	expect(button("good").getAttribute("aria-pressed")).toBe("true");
	expect(capture).toHaveBeenCalledWith("portal_explore_question_rated", {
		rating: "good",
		source: "starter",
	});
	fireEvent.click(button("good"));
	expect(button("good").getAttribute("aria-pressed")).toBe("false");
	expect(capture).toHaveBeenCalledTimes(1);
});

it("goes deeper and lands on the new follow-up as it arrives", () => {
	const onAsk = vi.fn();
	const { rerender } = render(page({ onAsk }));
	fireEvent.click(button("ask"));
	expect(onAsk).toHaveBeenCalledTimes(1);

	rerender(page({ onAsk, status: "submitted" }));
	expect(count()).toBe("Question 3 of 3");
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Finding a follow-up question...",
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

it("holds only Go deeper during the cooldown", () => {
	const onVerify = vi.fn();
	render(page({ askBlocked: true, cooldownTime: "1:45", onVerify }));
	expect(button("ask").disabled).toBe(true);
	expect(button("ask").textContent).toBe("1:45");
	expect(button("skip").disabled).toBe(false);
	expect(button("good").disabled).toBe(false);
	fireEvent.click(button("verify"));
	expect(onVerify).toHaveBeenCalledTimes(1);
});

it("makes Go deeper the pill when Verify is off", () => {
	render(page());
	expect(screen.queryByTestId("portal-explore-verify-button")).toBeNull();
	expect(button("ask").getAttribute("data-variant")).toBe("filled");
});
