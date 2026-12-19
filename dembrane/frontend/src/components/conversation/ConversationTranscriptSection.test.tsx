// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationTranscriptSection } from "./ConversationTranscriptSection";

i18n.load("en-US", {});
i18n.activate("en-US");

const chunk = (n: number) => ({
	conversation_id: "c1",
	error: null,
	id: `chunk-id-${n}`,
	path: "",
	timestamp: "",
	transcript: `piece ${n}`,
});

const state = vi.hoisted(() => ({
	fetchNextPage: vi.fn(),
	final: undefined as unknown,
	hasNextPage: true,
	pages: [] as { chunks: unknown[] }[],
}));

vi.mock("./hooks", () => ({
	useConversationFinalTranscript: () => ({ data: state.final }),
	useInfiniteConversationChunks: () => ({
		data: { pages: state.pages },
		fetchNextPage: state.fetchNextPage,
		hasNextPage: state.hasNextPage,
		isFetchingNextPage: false,
		status: "success",
	}),
}));
vi.mock("./useChunkAnchorScroll", () => ({
	useChunkAnchorScroll: () => null,
}));
vi.mock("./ConversationChunkAudioTranscript", () => ({
	ConversationChunkAudioTranscript: () => <div />,
}));
vi.mock("./CopyConversationTranscript", () => ({
	CopyConversationTranscriptActionIcon: () => null,
}));
vi.mock("./DownloadConversationTranscript", () => ({
	DownloadConversationTranscriptModalActionIcon: () => null,
}));
vi.mock("./RetranscribeConversation", () => ({
	RetranscribeConversationModalActionIcon: () => null,
}));
vi.mock("./FinalTranscript", () => ({ FinalTranscript: () => null }));
vi.mock("./ImproveTranscriptAnimation", () => ({
	ImproveTranscriptAnimation: () => <div data-testid="improve-loop" />,
}));
vi.mock("./LockedTranscriptOverlay", () => ({
	LockedTranscriptOverlay: () => null,
}));
// The transcript is in view. Neither the end nor the next page is visible.
vi.mock("react-intersection-observer", () => ({
	useInView: (options?: IntersectionObserverInit) => ({
		inView: Boolean(options?.rootMargin),
		ref: () => {},
	}),
}));
vi.mock("use-session-storage-state", () => ({
	default: (_key: string, opts: { defaultValue: boolean }) => [
		opts.defaultValue,
		() => {},
	],
}));

const section = () => (
	<I18nProvider i18n={i18n}>
		<MantineProvider>
			<ConversationTranscriptSection
				conversationId="c1"
				isAnonymized={false}
				isFinished
				isLocked={false}
				participantName="Ada"
			/>
		</MantineProvider>
	</I18nProvider>
);

const renderSection = () => render(section());

const browserStubs = () => {
	window.matchMedia ??= ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		matches: false,
		media: query,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
	window.ResizeObserver ??= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver;
};

describe("ConversationTranscriptSection how it improves", () => {
	afterEach(() => {
		cleanup();
		state.final = undefined;
	});

	beforeEach(() => {
		browserStubs();
		state.hasNextPage = false;
		state.pages = [{ chunks: [chunk(1)] }];
		state.final = { available: false, expected: true };
	});

	const card = () => screen.queryByTestId("improve-loop");

	it("stays open, with the same loop, while the conversation is fetched again", async () => {
		const { rerender } = renderSection();
		fireEvent.pointerEnter(screen.getByTestId("transcript-how-it-improves"), {
			pointerType: "mouse",
		});
		await waitFor(() => expect(card()).not.toBeNull());
		const loop = card();

		// A poll answers with the same content in new objects, as every refetch does.
		for (let i = 0; i < 3; i++) {
			state.pages = [{ chunks: [chunk(1), chunk(2 + i)] }];
			state.final = { available: false, expected: true };
			rerender(section());
		}
		await new Promise((r) => setTimeout(r, 300));
		// The same element: a new one would be a new mount, which starts its loop over.
		expect(card()).toBe(loop);
	});

	it("opens on a tap and closes on the next, as a phone fires them", async () => {
		renderSection();
		const mark = screen.getByTestId("transcript-how-it-improves");
		// Touch pointer events, mouse events around the click, focus on the first tap.
		fireEvent.pointerDown(mark, { pointerType: "touch" });
		fireEvent.pointerLeave(mark, { pointerType: "touch" });
		fireEvent.mouseEnter(mark);
		fireEvent.focus(mark);
		fireEvent.click(mark);
		fireEvent.mouseLeave(mark);
		await new Promise((r) => setTimeout(r, 300));
		expect(card()).not.toBeNull();

		fireEvent.pointerDown(mark, { pointerType: "touch" });
		fireEvent.click(mark);
		await waitFor(() => expect(card()).toBeNull());
	});

	it("stays open with the pointer on the card", async () => {
		renderSection();
		const mark = screen.getByTestId("transcript-how-it-improves");
		fireEvent.pointerEnter(mark, { pointerType: "mouse" });
		await waitFor(() => expect(card()).not.toBeNull());
		fireEvent.pointerLeave(mark, { pointerType: "mouse" });
		fireEvent.pointerEnter(
			screen.getByTestId("transcript-how-it-improves-card"),
			{ pointerType: "mouse" },
		);
		await new Promise((r) => setTimeout(r, 300));
		expect(card()).not.toBeNull();

		fireEvent.pointerLeave(
			screen.getByTestId("transcript-how-it-improves-card"),
			{ pointerType: "mouse" },
		);
		await waitFor(() => expect(card()).toBeNull());
	});
});

describe("ConversationTranscriptSection scroll to bottom", () => {
	const scrollIntoView = vi.fn();

	afterEach(cleanup);

	beforeEach(() => {
		scrollIntoView.mockClear();
		state.fetchNextPage.mockReset();
		state.pages = [{ chunks: [chunk(1)] }];
		Element.prototype.scrollIntoView = scrollIntoView;
		window.matchMedia ??= ((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			matches: false,
			media: query,
			removeEventListener: () => {},
			removeListener: () => {},
		})) as unknown as typeof window.matchMedia;
		window.ResizeObserver ??= class {
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
	});

	it("loads all remaining pages, then scrolls to the end", async () => {
		state.hasNextPage = true;
		state.fetchNextPage
			.mockResolvedValueOnce({ hasNextPage: true })
			.mockResolvedValueOnce({ hasNextPage: true })
			.mockResolvedValueOnce({ hasNextPage: false });

		renderSection();
		fireEvent.click(screen.getByLabelText("Scroll to bottom"));

		await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
		expect(state.fetchNextPage).toHaveBeenCalledTimes(3);
		expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth" });
	});

	it("scrolls at once when there is no next page", async () => {
		state.hasNextPage = false;

		renderSection();
		fireEvent.click(screen.getByLabelText("Scroll to bottom"));

		await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
		expect(state.fetchNextPage).not.toHaveBeenCalled();
	});

	it("ignores a second click while the pages load", async () => {
		state.hasNextPage = true;
		let finish: (v: { hasNextPage: boolean }) => void = () => {};
		state.fetchNextPage.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		);

		renderSection();
		const button = screen.getByLabelText("Scroll to bottom");
		fireEvent.click(button);
		fireEvent.click(button);
		expect(state.fetchNextPage).toHaveBeenCalledTimes(1);

		finish({ hasNextPage: false });
		await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
	});
});
