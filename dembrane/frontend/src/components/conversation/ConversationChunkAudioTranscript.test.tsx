// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationChunkAudioTranscript } from "./ConversationChunkAudioTranscript";

vi.mock("./hooks", () => ({
	useConversationChunkContentUrl: () => ({ isLoading: false }),
}));

i18n.load("en-US", {});
i18n.activate("en-US");
window.matchMedia ??= ((query: string) => ({
	addEventListener: () => {},
	addListener: () => {},
	matches: false,
	media: query,
	removeEventListener: () => {},
	removeListener: () => {},
})) as unknown as typeof window.matchMedia;

afterEach(cleanup);

const show = (audio_deleted_at: string | null) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<ConversationChunkAudioTranscript
					chunk={{
						audio_deleted_at,
						conversation_id: "c1",
						error: "",
						id: "k1",
						path: "",
						timestamp: "2026-12-01T10:00:00Z",
						transcript: "Ik wil bomen op de kade.",
					}}
				/>
			</MantineProvider>
		</I18nProvider>,
	);

describe("ConversationChunkAudioTranscript", () => {
	it("says a part's audio was deleted, not that it was typed", () => {
		show("2027-02-04T13:00:00.000Z");
		expect(screen.getByTestId("conversation-audio-deleted")).toBeTruthy();
		expect(screen.queryByText("Submitted via text input")).toBeNull();
	});

	it("still says typed text was typed", () => {
		show(null);
		expect(screen.getByText("Submitted via text input")).toBeTruthy();
	});
});
