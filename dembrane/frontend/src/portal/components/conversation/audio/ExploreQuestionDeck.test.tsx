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
	vi.useRealTimers();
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
	expect(count()).toBe("Title");
	expect(button("previous").disabled).toBe(true);
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	expect(button("next").textContent).toBe("Next question");
	fireEvent.click(button("next"));
	expect(question()).toBe("What brought you here?");
	expect(screen.getByTestId("portal-explore-kicker").textContent).toBe(
		"From your host",
	);
	expect(count()).toBe("Host question");
	expect(capture).not.toHaveBeenCalled();
});

it("does not interpret horizontal swipes as navigation or feedback", () => {
	render(page({ start: 0 }));
	swipe(-120);
	expect(screen.getByTestId("welcome")).toBeTruthy();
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

it("shows a single answer tip and no rating hints", () => {
	render(page());
	expect(screen.getByText(/Talk through your answer/)).toBeTruthy();
	expect(screen.queryByText(/Swipe right/)).toBeNull();
	fireEvent.click(button("next"));
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	expect(screen.queryByTestId("portal-explore-bad-button")).toBeNull();
});

it("moves a host prompt on with Next card only", () => {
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
	expect(question()).toBe("Tell us about your street.");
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
	expect(kicker().querySelector("[data-model-label]")?.textContent).toBe(
		"Generated",
	);
	expect(kicker().getAttribute("data-source")).toBe("ai");
	expect(card().getAttribute("data-source")).toBe("ai");
	expect(count()).toBe("Explore");
});

it("keeps recording on the last card until Finish recording is tapped", () => {
	const onFinish = vi.fn();
	render(page({ exploreOn: false, onFinish, start: 2 }));
	expect(question()).toBe("What would you change?");
	expect(count()).toBe("Host question");
	expect(screen.queryByTestId("portal-explore-next-button")).toBeNull();
	expect(button("finish").textContent).toBe("Finish recording");
	swipe(-120);
	expect(screen.queryByText(/Good question/)).toBeNull();
	expect(question()).toBe("What would you change?");
	expect(count()).toBe("Host question");
	fireEvent.click(button("previous"));
	expect(screen.queryByTestId("portal-explore-finish-button")).toBeNull();
	fireEvent.click(button("next"));
	expect(onFinish).not.toHaveBeenCalled();
	fireEvent.click(button("finish"));
	expect(onFinish).toHaveBeenCalledTimes(1);
});

it("keeps a generated question on screen while the group discusses it", () => {
	render(page({ messages: [ai("a1", "And why is that?")], start: 3 }));
	swipe(-120);
	swipe(120);
	expect(question()).toBe("And why is that?");
	expect(capture).not.toHaveBeenCalled();
	fireEvent.click(button("previous"));
	expect(question()).toBe("What would you change?");
});
it("requests a single follow-up after the last answer and lands on it as it arrives", () => {
	const onAsk = vi.fn();
	const { rerender } = render(page({ canAsk: true, onAsk }));
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("next"));
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("next"));
	expect(onAsk).toHaveBeenCalledTimes(1);
	rerender(page({ canAsk: true, onAsk }));
	expect(onAsk).toHaveBeenCalledTimes(1);
	rerender(page({ onAsk, status: "submitted" }));
	expect(count()).toBe("Explore");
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
	expect(count()).toBe("Explore");
});

it("requires a deliberate retry after a failed or empty response", () => {
	const onAsk = vi.fn();
	const props = { hostCards: parseTalkCards("One question?"), onAsk };
	const { rerender } = render(page({ ...props, canAsk: true }));
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("next"));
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
it("offers a discussion prompt on a dropped connection without marking it as generated", () => {
	render(page({ error: new TypeError("Failed to fetch"), hostCards: [] }));
	expect(screen.getByTestId("portal-explore-offline").textContent).toContain(
		"remember",
	);
	expect(screen.queryByText("Generated")).toBeNull();
	expect(screen.getByTestId("portal-explore-retry")).toBeTruthy();
});

it("keeps an actual fallback in the deck without a Generated badge", () => {
	const message = {
		...ai("q", "What would change your mind?"),
		annotations: ["explore_fallback"],
	};
	render(page({ hostCards: [], messages: [message] }));
	expect(question()).toBe("What would change your mind?");
	expect(screen.getByTestId("portal-explore-kicker").textContent).toBe(
		"Suggested",
	);
	expect(
		screen
			.getByTestId("portal-explore-kicker")
			.querySelector("[data-model-label]"),
	).toBeNull();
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
	fireEvent.click(button("next"));
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Finding the next question...",
	);
	expect(screen.getByTestId("portal-explore-cooldown").textContent).toBe(
		"Next question in 0:08",
	);
});

it("puts Back beside Next question and leaves ratings out", () => {
	render(page({ onVerify: vi.fn() }));
	expect(screen.queryByText("Not helpful")).toBeNull();
	expect(screen.queryByText("Good question")).toBeNull();
	const steps = button("next").parentElement as HTMLElement;
	expect(steps.hasAttribute("data-steps")).toBe(true);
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

it("moves on with Next question and keeps the rail neutral", () => {
	render(page({ messages: [ai("a1", "And why is that?")] }));
	fireEvent.click(button("next"));
	expect(question()).toBe("What would you change?");
	expect(capture).not.toHaveBeenCalled();
	fireEvent.click(button("previous"));
	fireEvent.click(button("next"));
	fireEvent.click(button("next"));
	expect(question()).toBe("And why is that?");
	const states = [
		...screen
			.getByTestId("portal-explore-rail")
			.querySelectorAll("[data-state]"),
	].map((pip) => pip.getAttribute("data-state"));
	expect(states).toEqual(["pending", "pending", "pending", "current"]);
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
	expect(count()).toBe("Host question");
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
	expect(count()).toBe("Explore");
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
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

const followUp = {
	endsAt: null,
	id: "f4aa0686-f63a-4b28-a413-75b4b1f40148",
	rounds: 3,
};
const fromRound = (round: number, card = followUp.id) => ({
	...ai(`${card}/${round}`, `Question ${round}`),
	slot: { id: card, round },
});

it("labels each of three rounds as Explore and reuses a previous answer", () => {
	const onAsk = vi.fn();
	const onVerify = vi.fn();
	const props = {
		canAsk: true,
		exploreCards: [followUp],
		hostCards: [],
		onAsk,
		onVerify,
	};
	const { rerender } = render(page(props));
	expect(onAsk.mock.calls).toEqual([[{ id: followUp.id, round: 1 }]]);
	const replies = [];
	for (const n of [1, 2, 3]) {
		replies.push(fromRound(n));
		rerender(page({ ...props, messages: [...replies] }));
		expect(count()).toBe("Explore");
		expect(screen.queryByTestId("portal-explore-round")).toBeNull();
		expect(question()).toBe(`Question ${n}`);
		if (n < 3) {
			expect(button("next").textContent).toBe("Next card");
			fireEvent.click(button("next"));
			expect(onAsk).toHaveBeenLastCalledWith({ id: followUp.id, round: n + 1 });
		}
	}
	fireEvent.click(button("previous"));
	expect(question()).toBe("Question 2");
	fireEvent.click(button("next"));
	expect(question()).toBe("Question 3");
	expect(onAsk).toHaveBeenCalledTimes(3);
	expect(onVerify).not.toHaveBeenCalled();
	fireEvent.click(button("check-receipt"));
	expect(onVerify).toHaveBeenCalledOnce();
});

it("uses the last completed round when going back across a card boundary", () => {
	render(
		page({
			exploreCards: [followUp],
			explorePositions: [0],
			messages: [1, 2, 3].map((n) => fromRound(n)),
			start: 2,
		}),
	);
	fireEvent.click(button("previous"));
	expect(question()).toBe("Question 3");
	fireEvent.click(button("next"));
	expect(question()).toBe("What brought you here?");
});

it("skips an already expired slot and attaches the right image to the following question", () => {
	const onAsk = vi.fn();
	const current = {
		...followUp,
		id: "second",
		image: { alt: "A flooded bus stop", id: "image" },
		rounds: 1,
	};
	render(
		page({
			canAsk: true,
			exploreCards: [{ ...followUp, endsAt: "2001-01-01T10:00:00Z" }, current],
			explorePositions: [0, 0],
			hostCards: [],
			messages: [fromRound(1, current.id)],
			onAsk,
			projectId: "my-project",
		}),
	);
	expect(question()).toBe("Question 1");
	expect(count()).toBe("Explore");
	expect(
		screen.getByAltText("A flooded bus stop").getAttribute("src"),
	).toContain("/participant/projects/my-project/card-images/image");
	expect(onAsk).not.toHaveBeenCalled();
	expect(button("finish")).toBeTruthy();
});

it("moves to review just once at the deadline, even when waiting for a model", () => {
	vi.useFakeTimers();
	const onAsk = vi.fn();
	const onVerify = vi.fn();
	const onCancelAsk = vi.fn();
	const onFinish = vi.fn();
	const timed = {
		...followUp,
		endsAt: new Date(Date.now() + 60_000).toISOString(),
	};
	render(
		page({
			canAsk: true,
			exploreCards: [timed],
			hostCards: [],
			onAsk,
			onCancelAsk,
			onFinish,
			onVerify,
		}),
	);
	expect(onAsk).toHaveBeenCalledOnce();
	act(() => {
		vi.advanceTimersByTime(59_999);
	});
	expect(onVerify).not.toHaveBeenCalled();
	act(() => {
		vi.advanceTimersByTime(1);
	});
	act(() => {
		window.dispatchEvent(new Event("pageshow"));
	});
	expect(onCancelAsk).toHaveBeenCalledOnce();
	expect(onVerify).toHaveBeenCalledOnce();
	expect(onFinish).not.toHaveBeenCalled();
	expect(onAsk).toHaveBeenCalledOnce();
});

it("on waking, skips elapsed cards and keeps the response available on Back", () => {
	vi.useFakeTimers();
	const onAsk = vi.fn();
	const onVerify = vi.fn();
	const end = new Date(Date.now() + 5_000);
	const timed = { ...followUp, endsAt: end.toISOString() };
	render(
		page({
			canAsk: true,
			exploreCards: [timed, { ...timed, id: "expired" }],
			explorePositions: [0, 0],
			messages: [fromRound(1)],
			onAsk,
			onVerify,
		}),
	);
	expect(question()).toBe("Question 1");
	expect(button("next").textContent).toBe("Next card");
	vi.setSystemTime(new Date(end.getTime() + 10_000));
	act(() => {
		document.dispatchEvent(new Event("visibilitychange"));
	});
	expect(question()).toBe("What brought you here?");
	fireEvent.click(button("previous"));
	expect(question()).toBe("Question 1");
	expect(screen.queryByText(/Explore ended at/)).toBeNull();
	fireEvent.click(button("next"));
	expect(question()).toBe("What brought you here?");
	expect(onVerify).not.toHaveBeenCalled();
	expect(onAsk).not.toHaveBeenCalled();
});

it("never submits on a timer when review is disabled", () => {
	vi.useFakeTimers();
	const onPause = vi.fn();
	const onFinish = vi.fn();
	render(
		page({
			exploreCards: [
				{ ...followUp, endsAt: new Date(Date.now() + 1000).toISOString() },
			],
			hostCards: [],
			messages: [fromRound(1)],
			onFinish,
			onPause,
		}),
	);
	act(() => {
		vi.advanceTimersByTime(1000);
	});
	expect(onPause).toHaveBeenCalledOnce();
	expect(onFinish).not.toHaveBeenCalled();
});

it("waits for a pause in this answer and prepares just the next fixed round", () => {
	vi.useFakeTimers();
	let speech = 0;
	const onAsk = vi.fn();
	const { rerender } = render(
		page({
			canPrefetch: true,
			exploreCards: [followUp],
			explorePositions: [1],
			hostCards: PROMPT,
			onAsk,
			speechMs: () => speech,
			waiting: true,
		}),
	);
	act(() => vi.advanceTimersByTime(11000));
	expect(onAsk).not.toHaveBeenCalled();
	for (const elapsed of [2000, 3600, 5300, 6900]) {
		speech = elapsed;
		act(() => vi.advanceTimersByTime(2000));
		expect(onAsk).not.toHaveBeenCalled();
	}
	act(() => vi.advanceTimersByTime(30000));
	expect(onAsk.mock.calls).toEqual([[{ id: followUp.id, round: 1 }]]);
	expect(screen.getByText("Tell us about your street.")).toBeTruthy();
	rerender(
		page({
			canAsk: true,
			exploreCards: [followUp],
			explorePositions: [1],
			hostCards: PROMPT,
			messages: [fromRound(1)],
			onAsk,
		}),
	);
	fireEvent.click(button("next"));
	expect(question()).toContain("Question 1");
	expect(onAsk).toHaveBeenCalledTimes(1);
});

it("waits for Next without a speech meter even if previous audio is available", () => {
	vi.useFakeTimers();
	const onAsk = vi.fn();
	render(
		page({
			canAsk: true,
			canPrefetch: true,
			exploreCards: [followUp],
			explorePositions: [1],
			hostCards: PROMPT,
			onAsk,
			speechMs: () => null,
			waiting: false,
		}),
	);
	act(() => vi.advanceTimersByTime(30000));
	expect(onAsk).not.toHaveBeenCalled();
	fireEvent.click(button("next"));
	expect(onAsk.mock.calls).toEqual([[{ id: followUp.id, round: 1 }]]);
});

it("does not start a timer-based module or prepare from private demographics", () => {
	vi.useFakeTimers();
	const onAsk = vi.fn();
	const onPrepare = vi.fn();
	const { rerender } = render(
		page({
			canAsk: true,
			exploreCards: [{ ...followUp, duration: { from: "open", minutes: 5 } }],
			explorePositions: [1],
			hostCards: PROMPT,
			onAsk,
		}),
	);
	act(() => vi.advanceTimersByTime(20000));
	expect(onAsk).not.toHaveBeenCalled();
	rerender(
		page({
			canAsk: true,
			canPrepare: true,
			exploreCards: [followUp],
			explorePositions: [1],
			hostCards: PROMPT.map((c) => ({
				...c,
				host: {
					fields: [],
					id: "private",
					index: 0,
					kind: "demographics",
					verify: "fields",
				},
			})),
			onAsk,
			onPrepare,
		}),
	);
	act(() => vi.advanceTimersByTime(20000));
	expect(onAsk).not.toHaveBeenCalled();
	expect(onPrepare).not.toHaveBeenCalled();
});

it("starts the expensive key points pass first and the overview on the last round", () => {
	vi.useFakeTimers();
	const onPrepare = vi.fn();
	render(
		page({
			canPrepare: true,
			exploreCards: [followUp],
			hostCards: [],
			messages: [1, 2, 3].map((n) => fromRound(n)),
			onPrepare,
		}),
	);
	fireEvent.click(button("next"));
	act(() => vi.advanceTimersByTime(11000));
	expect(onPrepare.mock.calls).toEqual([["popcorns"]]);
	fireEvent.click(button("next"));
	act(() => vi.advanceTimersByTime(11000));
	expect(onPrepare.mock.calls).toEqual([["popcorns"], ["overview"]]);
});
