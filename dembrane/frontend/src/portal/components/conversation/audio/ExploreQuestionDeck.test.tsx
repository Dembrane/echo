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
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { parseTalkCards } from "@/lib/talkCards";
import { PortalFrame } from "../../frame/PortalFrame";
import {
	type ExploreDeckPosition,
	ExploreQuestionDeck,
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
	sessionStorage.clear();
	capture.mockReset();
});

const STARTERS = parseTalkCards(
	"What brought you here?\nWhat would you change?",
);
const PROMPT = parseTalkCards("Tell us about your street.");
const ai = (id: string, content: string): Message => ({
	content,
	id,
	role: "assistant",
});

type Props = Partial<ComponentProps<typeof ExploreQuestionDeck>> & {
	/** Where the deck opens; 1 is Card 2, where recording moves it. */
	start?: number;
};

const Deck = ({ start = 1, ...props }: Props) => {
	const [position, setPosition] = useState<ExploreDeckPosition>({
		index: start,
		rated: {},
	});
	return (
		<ExploreQuestionDeck
			welcome={<div data-testid="welcome">Welcome</div>}
			hostCards={STARTERS}
			exploreOn
			isRecording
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
			onFinish={() => {}}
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

it("opens on Card 1 with the welcome and a Next question that leads to the host's first question", () => {
	render(page({ start: 0 }));
	expect(screen.getByTestId("welcome")).toBeTruthy();
	expect(count()).toBe("Card 1 of 4");
	expect(button("previous").disabled).toBe(true);
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	expect(button("next").textContent).toBe("Next question");
	fireEvent.click(button("next"));
	expect(question()).toBe("What brought you here?");
	expect(screen.getByTestId("portal-explore-kicker").textContent).toBe(
		"From your host",
	);
	expect(count()).toBe("Card 2 of 4");
	expect(capture).not.toHaveBeenCalled();
});

it("moves on from Card 1 with a swipe either way, without rating it", () => {
	render(page({ start: 0 }));
	swipe(-120);
	expect(question()).toBe("What brought you here?");
	expect(capture).not.toHaveBeenCalled();
});

it("leaves the Dock to Record while idle", () => {
	render(page({ exploreOn: false, isRecording: false, start: 2 }));
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	expect(screen.queryByTestId("portal-explore-finish-button")).toBeNull();
	expect(screen.queryByText(/Swipe right/)).toBeNull();
	expect(
		screen.queryByTestId("portal-explore-check-receipt-button"),
	).toBeNull();
});

it.each(["5.", "2)", "•", "*", "-", "+"])(
	"hides a standalone %s marker without changing the saved host card",
	(marker) => {
		const body = `${marker} What **matters** to you?`;
		const hostCards = parseTalkCards(`${body}\n---`);
		render(page({ hostCards }));
		expect(question()).toBe("What matters to you?");
		expect(screen.getByText("matters").tagName).toBe("STRONG");
		expect(screen.queryByRole("list")).toBeNull();
		expect(hostCards[0].body).toBe(body);
	},
);

it("keeps lists within a card and numbers in the question", () => {
	render(
		page({
			hostCards: parseTalkCards("1. Walk\n2. Cycle\n---\nHow far is 2.5 km?"),
		}),
	);
	expect(screen.getAllByRole("listitem")).toHaveLength(2);
	fireEvent.click(button("next"));
	expect(question()).toBe("How far is 2.5 km?");
});

it("hides the single marker after a legacy introduction but keeps the original visit text", () => {
	const hostCards = parseTalkCards(
		"Take your time.\n1. Name one place.\n2. What would help?\n3. Describe a moment.",
	);
	expect(hostCards.map((card) => card.body)).toEqual([
		"Take your time.\n\n1. Name one place.",
		"What would help?",
		"3. Describe a moment.",
	]);
	render(page({ hostCards }));
	expect(screen.getByText("Take your time.")).toBeTruthy();
	expect(screen.getByText("Name one place.").tagName).toBe("P");
	expect(screen.queryByRole("list")).toBeNull();
	fireEvent.click(button("next"));
	expect(question()).toBe("What would help?");
	fireEvent.click(button("next"));
	expect(question()).toBe("Describe a moment.");
});

it("shows swipe help beside the recording tip only on rateable cards and remembers dismissal", () => {
	render(
		page({
			hostCards: parseTalkCards("Think of a place.\n---\nWhere?\n---\nWhy?"),
		}),
	);
	expect(screen.queryByText(/Swipe right/)).toBeNull();
	fireEvent.click(button("next"));
	const answer = screen.getByText(/Talk through your answer/);
	const swipeTip = screen.getByText(/Swipe right/);
	expect(screen.getByTestId("portal-explore-card").contains(swipeTip)).toBe(
		false,
	);
	expect(swipeTip.parentElement?.previousElementSibling).toBe(
		answer.parentElement,
	);
	fireEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[1]);
	expect(screen.queryByText(/Swipe right/)).toBeNull();
	expect(screen.getByText(/Talk through your answer/)).toBeTruthy();
	fireEvent.click(button("previous"));
	fireEvent.click(button("next"));
	expect(screen.queryByText(/Swipe right/)).toBeNull();
	expect(button("good")).toBeTruthy();
});

it("moves a host prompt on with Next card or a swipe, never rating it", () => {
	render(
		page({
			hostCards: [...PROMPT, ...parseTalkCards("And then?\n---\nAnd after?")],
		}),
	);
	expect(screen.getByTestId("portal-explore-kicker").textContent).toBe(
		"From your host",
	);
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	fireEvent.click(button("next"));
	expect(question()).toBe("And then?");
	fireEvent.click(button("previous"));
	swipe(120);
	expect(question()).toBe("And then?");
	expect(capture).not.toHaveBeenCalled();
});

it("asks by itself on Card 2 when the host wrote no cards", () => {
	const onAsk = vi.fn();
	render(page({ canAsk: true, hostCards: [], onAsk }));
	expect(onAsk).toHaveBeenCalledTimes(1);
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Finding the next question...",
	);
});

it("does not ask on Card 1 while host cards follow it", () => {
	const onAsk = vi.fn();
	render(page({ canAsk: true, onAsk, start: 0 }));
	expect(onAsk).not.toHaveBeenCalled();
});

it("waits for the last host answer before asking for a follow-up", () => {
	const onAsk = vi.fn();
	render(
		page({
			canAsk: true,
			hostCards: parseTalkCards("One?\n---\nTwo?\n---\nThree?"),
			onAsk,
		}),
	);
	expect(question()).toBe("One?");
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("next"));
	expect(question()).toBe("Two?");
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("next"));
	expect(question()).toBe("Three?");
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("next"));
	expect(onAsk).toHaveBeenCalledTimes(1);
});

it("keeps the host's cards first with saved follow-ups, and marks who each card is from", () => {
	render(
		page({
			messages: [
				{ content: "What did you say?", id: "u1", role: "user" },
				ai("a1", "And why is that?"),
			],
		}),
	);
	const kicker = () => screen.getByTestId("portal-explore-kicker");
	const card = () => screen.getByTestId("portal-explore-card");
	for (const text of ["What brought you here?", "What would you change?"]) {
		expect(question()).toBe(text);
		expect(kicker().textContent).toBe("From your host");
		expect(kicker().getAttribute("data-source")).toBe("starter");
		expect(card().getAttribute("data-source")).toBe("starter");
		fireEvent.click(button("next"));
	}
	expect(question()).toBe("And why is that?");
	expect(kicker().textContent).toBe("SuggestedGenerated");
	expect(kicker().getAttribute("data-source")).toBe("ai");
	expect(card().getAttribute("data-source")).toBe("ai");
	expect(count()).toBe("Card 4 of 4");
});

it("keeps recording after the last rating or swipe until Finish recording is tapped", () => {
	const onFinish = vi.fn();
	render(page({ exploreOn: false, onFinish, start: 2 }));
	expect(question()).toBe("What would you change?");
	expect(count()).toBe("Card 3 of 3");
	expect(screen.queryByTestId("portal-explore-next-button")).toBeNull();
	expect(button("finish").textContent).toBe("Finish recording");
	fireEvent.click(button("good"));
	swipe(-120);
	expect(button("bad").getAttribute("aria-pressed")).toBe("true");
	expect(question()).toBe("What would you change?");
	expect(count()).toBe("Card 3 of 3");
	fireEvent.click(button("previous"));
	expect(screen.queryByTestId("portal-explore-finish-button")).toBeNull();
	fireEvent.click(button("next"));
	expect(onFinish).not.toHaveBeenCalled();
	fireEvent.click(button("finish"));
	expect(onFinish).toHaveBeenCalledTimes(1);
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
	expect(screen.getByTestId("portal-explore-kicker").textContent).toContain(
		"Generated",
	);
	fireEvent.click(button("previous"));
	expect(question()).toBe("What would you change?");
	expect(button("bad").getAttribute("aria-pressed")).toBe("true");
	fireEvent.click(button("good"));
	expect(question()).toBe("And why is that?");
	fireEvent.click(button("previous"));
	expect(button("good").getAttribute("aria-pressed")).toBe("true");
	expect(button("bad").getAttribute("aria-pressed")).toBe("false");
	// A changed opinion is associated with its visit, never counted twice in analytics.
	expect(capture).toHaveBeenCalledTimes(2);
});

it("brings a card back from the side it left on, and sets a passed card back down", () => {
	render(
		page({
			explorePositions: [2, 2],
			messages: [ai("a1", "And why is that?")],
		}),
	);
	const enter = () =>
		screen.getByTestId("portal-explore-card").parentElement?.dataset.enter;
	expect(enter()).toBe("next");
	fireEvent.click(button("good"));
	expect(enter()).toBe("next");
	fireEvent.click(button("bad"));
	fireEvent.click(button("next"));
	fireEvent.click(button("previous"));
	expect(question()).toBe("And why is that?");
	expect(enter()).toBe("up");
	fireEvent.click(button("previous"));
	expect(question()).toBe("What would you change?");
	expect(enter()).toBe("left");
	fireEvent.click(button("previous"));
	expect(question()).toBe("What brought you here?");
	expect(enter()).toBe("right");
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

it("requests a single follow-up after the last answer and lands on it as it arrives", () => {
	const onAsk = vi.fn();
	const { rerender } = render(page({ canAsk: true, onAsk }));
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("good"));
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("good"));
	expect(onAsk).toHaveBeenCalledTimes(1);
	rerender(page({ canAsk: true, onAsk }));
	expect(onAsk).toHaveBeenCalledTimes(1);
	rerender(page({ onAsk, status: "submitted" }));
	expect(count()).toBe("Card 4 of 4");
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
	expect(count()).toBe("Card 4 of 4");
});

it("requires a deliberate retry after a failed or empty response", () => {
	const onAsk = vi.fn();
	const props = { hostCards: parseTalkCards("One question?"), onAsk };
	const { rerender } = render(page({ ...props, canAsk: true }));
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("good"));
	expect(onAsk).toHaveBeenCalledTimes(1);
	rerender(page({ ...props, status: "submitted" }));
	rerender(
		page({ ...props, cooldownTime: "0:05", error: new Error("Server error") }),
	);
	expect(screen.queryByTestId("portal-explore-thinking")).toBeNull();
	expect(
		screen.getByTestId("portal-explore-retry").hasAttribute("disabled"),
	).toBe(true);
	rerender(page({ ...props, canAsk: true, error: new Error("Server error") }));
	expect(onAsk).toHaveBeenCalledTimes(1);
	fireEvent.click(screen.getByTestId("portal-explore-retry"));
	expect(onAsk).toHaveBeenCalledTimes(2);
	rerender(page({ ...props, status: "submitted" }));
	rerender(page({ ...props, canAsk: true, messages: [ai("empty", "  ")] }));
	expect(screen.getByTestId("portal-explore-retry")).toBeTruthy();
	expect(onAsk).toHaveBeenCalledTimes(2);
});
it("does not automatically submit or offer to retry a refused question", () => {
	const onAsk = vi.fn();
	render(
		page({
			canAsk: true,
			error: new Error("CONTENT_POLICY_VIOLATION"),
			hostCards: [],
			onAsk,
		}),
	);
	expect(onAsk).not.toHaveBeenCalled();
	expect(screen.queryByTestId("portal-explore-retry")).toBeNull();
	expect(screen.getByText(/keep talking or go back/)).toBeTruthy();
});

it("shows the cooldown while the next question waits for it", () => {
	render(
		page({ cooldownTime: "0:08", hostCards: parseTalkCards("One question?") }),
	);
	fireEvent.click(button("bad"));
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Finding the next question...",
	);
	expect(screen.getByTestId("portal-explore-cooldown").textContent).toBe(
		"Next question in 0:08",
	);
});

it("labels both ratings in words on the stage, and puts Back beside the Next question pill", () => {
	render(page({ onVerify: vi.fn() }));
	expect(button("bad").textContent).toBe("Not helpful");
	expect(button("good").textContent).toBe("Good question");
	const steps = button("next").parentElement as HTMLElement;
	expect(steps.hasAttribute("data-steps")).toBe(true);
	expect(steps.contains(button("good"))).toBe(false);
	expect(button("previous").parentElement).toBe(steps);
	expect(button("previous").textContent).toBe("Back");
	expect(button("previous").getAttribute("data-variant")).toBe("subtle");
	expect(button("next").getAttribute("data-variant")).toBe("filled");
	// Verify is in the Lens rail; the Dock holds Check receipt only past the last card.
	expect(
		screen.queryByTestId("portal-explore-check-receipt-button"),
	).toBeNull();
});

it("goes back a card with Back, and on Card 1 Back opens the Now paused menu", () => {
	const onPause = vi.fn();
	render(page({ onPause }));
	fireEvent.click(button("previous"));
	expect(screen.getByTestId("welcome")).toBeTruthy();
	expect(onPause).not.toHaveBeenCalled();
	expect(button("previous").disabled).toBe(false);
	fireEvent.click(button("previous"));
	expect(onPause).toHaveBeenCalledTimes(1);
});

it("moves on with Next question without rating, and the rail shows each rating", () => {
	render(page({ messages: [ai("a1", "And why is that?")] }));
	fireEvent.click(button("next"));
	expect(question()).toBe("What would you change?");
	expect(capture).not.toHaveBeenCalled();
	fireEvent.click(button("previous"));
	fireEvent.click(button("bad"));
	fireEvent.click(button("good"));
	expect(question()).toBe("And why is that?");
	const states = [
		...screen
			.getByTestId("portal-explore-rail")
			.querySelectorAll("[data-state]"),
	].map((pip) => pip.getAttribute("data-state"));
	expect(states).toEqual(["pending", "dropped", "approved", "current"]);
	// The rail is progress only: Back and the way forward are the Dock's.
	expect(
		screen.getByTestId("portal-explore-rail").querySelectorAll("button"),
	).toHaveLength(0);
});

it("labels the pill Next card when a host prompt is next", () => {
	render(page({ hostCards: [...STARTERS, ...PROMPT], start: 2 }));
	expect(button("next").textContent).toBe("Next card");
	fireEvent.click(button("next"));
	expect(question()).toBe("Tell us about your street.");
});

it("makes the pill Check receipt past the last card with Explore off", () => {
	const onVerify = vi.fn();
	const onFinish = vi.fn();
	render(page({ exploreOn: false, onFinish, onVerify, start: 2 }));
	expect(screen.queryByTestId("portal-explore-next-button")).toBeNull();
	expect(screen.queryByTestId("portal-explore-finish-button")).toBeNull();
	expect(
		screen.getAllByTestId("portal-explore-check-receipt-button"),
	).toHaveLength(1);
	expect(button("check-receipt").getAttribute("data-variant")).toBe("filled");
	fireEvent.click(button("check-receipt"));
	expect(onVerify).toHaveBeenCalledTimes(1);
	expect(onFinish).not.toHaveBeenCalled();
});

it("keeps Next question waiting while the next follow-up is on its way", () => {
	render(page({ hostCards: [], status: "submitted" }));
	expect(screen.getByTestId("portal-explore-thinking")).toBeTruthy();
	expect(screen.queryByTestId("portal-explore-finish-button")).toBeNull();
	expect(button("next").disabled).toBe(true);
});

it("can finish from the welcome card when there are no host cards or follow-ups", () => {
	const onFinish = vi.fn();
	render(page({ exploreOn: false, hostCards: [], onFinish, start: 0 }));
	expect(screen.getByTestId("welcome")).toBeTruthy();
	fireEvent.click(button("finish"));
	expect(onFinish).toHaveBeenCalledTimes(1);
});

it("keeps Check receipt on Card 1 when it is the only card", () => {
	render(
		page({ exploreOn: false, hostCards: [], onVerify: () => {}, start: 0 }),
	);
	expect(screen.getByTestId("welcome")).toBeTruthy();
	expect(screen.queryByTestId("portal-explore-next-button")).toBeNull();
	expect(button("check-receipt")).toBeTruthy();
});

it("has no Check receipt when Verify is off", () => {
	render(page());
	expect(
		screen.queryByTestId("portal-explore-check-receipt-button"),
	).toBeNull();
});

it("keeps Verify reachable when a question fails", () => {
	const onVerify = vi.fn();
	render(page({ error: new Error("Server error"), hostCards: [], onVerify }));
	fireEvent.click(button("check-receipt"));
	expect(onVerify).toHaveBeenCalledTimes(1);
});

it("alternates host and Explore steps, reuses replies on Back and ends in Verify", () => {
	const onAsk = vi.fn();
	const onVerify = vi.fn();
	const props = { canAsk: true, explorePositions: [1, 2], onAsk, onVerify };
	const { rerender } = render(page(props));
	expect(count()).toBe("Card 2 of 5");
	fireEvent.click(button("next"));
	expect(onAsk).toHaveBeenCalledTimes(1);
	const first = ai("a1", "Why now?");
	rerender(page({ ...props, messages: [first] }));
	expect(question()).toBe("Why now?");
	fireEvent.click(button("next"));
	expect(question()).toBe("What would you change?");
	fireEvent.click(button("previous"));
	expect(question()).toBe("Why now?");
	fireEvent.click(button("next"));
	expect(onAsk).toHaveBeenCalledTimes(1);
	fireEvent.click(button("next"));
	expect(onAsk).toHaveBeenCalledTimes(2);
	rerender(page({ ...props, messages: [first, ai("a2", "What is missing?")] }));
	expect(count()).toBe("Card 5 of 5");
	fireEvent.click(button("good"));
	expect(screen.queryByTestId("portal-explore-next-button")).toBeNull();
	expect(onAsk).toHaveBeenCalledTimes(2);
	expect(onVerify).not.toHaveBeenCalled();
	fireEvent.click(button("check-receipt"));
	expect(onVerify).toHaveBeenCalledTimes(1);
});

it("does not strand the group or discard later host cards when Explore fails", () => {
	const onFinish = vi.fn();
	render(
		page({
			error: new Error("Server error"),
			explorePositions: [1, 1],
			onFinish,
		}),
	);
	fireEvent.click(button("next"));
	fireEvent.click(screen.getByTestId("portal-explore-skip"));
	expect(question()).toBe("What would you change?");
	fireEvent.click(button("finish"));
	expect(onFinish).toHaveBeenCalledTimes(1);
});
