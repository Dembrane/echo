// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type AudioStatus,
	ProjectAudioRetention,
} from "./ProjectAudioRetention";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/apiJson", () => ({ apiJson: api }));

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

afterEach(() => {
	cleanup();
	api.mockReset();
});

const show = (status: Partial<AudioStatus>, alone = false) => {
	api.mockResolvedValue({
		can_keep: true,
		delete_on: null,
		deleted_on: null,
		project_name: "Kade",
		state: "scheduled",
		...status,
	});
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<ProjectAudioRetention projectId="p1" alone={alone} />
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
};

describe("ProjectAudioRetention", () => {
	it("says the date and keeps the audio with one button", async () => {
		show({ delete_on: "2027-02-04" });
		const line = await screen.findByTestId("project-audio-line");
		expect(line.textContent).toContain("will be deleted on");
		expect(line.textContent).toContain("2027");
		fireEvent.click(screen.getByTestId("project-audio-keep"));
		await vi.waitFor(() =>
			expect(api).toHaveBeenCalledWith("/v2/projects/p1/audio/keep", {
				method: "POST",
			}),
		);
	});

	it("has no button for someone who may not keep it", async () => {
		show({ can_keep: false, delete_on: "2027-02-04" });
		await screen.findByTestId("project-audio-line");
		expect(screen.queryByTestId("project-audio-keep")).toBeNull();
	});

	it("shows nothing where no audio is deleted", async () => {
		show({ state: "off" });
		await vi.waitFor(() => expect(api).toHaveBeenCalled());
		expect(screen.queryByTestId("project-audio-line")).toBeNull();
	});

	it("says when part of the audio is gone already", async () => {
		show({ deleted_on: "2027-02-04", state: "kept" });
		const line = await screen.findByTestId("project-audio-line");
		expect(line.textContent).toContain("Part of the audio was deleted on");
		expect(line.textContent).toContain("is kept");
	});

	it("names the project on the page the email links to", async () => {
		show({ delete_on: "2027-02-04" }, true);
		await screen.findByText("Kade");
		expect(screen.getByTestId("project-audio-keep")).toBeTruthy();
	});
});
