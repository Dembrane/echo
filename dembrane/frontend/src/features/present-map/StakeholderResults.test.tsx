// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { bff } from "@/lib/bff";
import { ApiRequestError } from "@/lib/errors/read";
import { StakeholderResults } from "./StakeholderResults";

vi.mock("@/lib/bff", () => ({ bff: { get: vi.fn() } }));
vi.mock("./i18n", () => ({ usePilotCatalog: () => true }));

const data = {
	conversationCount: 5,
	quotes: [
		{
			conversationId: "c",
			conversationNumber: 4,
			id: "a",
			text: "I wait here in the rain.",
		},
	],
	relations: [
		{
			between: ["one", "two"],
			id: "r1",
			label: "Ask for a shelter",
			quoteIds: ["a"],
		},
	],
	stakeholders: [
		{ id: "one", name: "Riders", rung: "voiced" },
		{ id: "two", name: "Drivers", rung: "named" },
	],
};

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	globalThis.ResizeObserver ??= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
	window.matchMedia = vi.fn().mockImplementation((media) => ({
		addEventListener() {},
		matches: false,
		media,
		removeEventListener() {},
	}));
});
afterEach(() => {
	cleanup();
	vi.mocked(bff.get).mockReset();
});

function show(expanded = false) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<QueryClientProvider client={client}>
					<StakeholderResults projectId="demo" expanded={expanded} />
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
	return client;
}
it("keeps the existing Analysis screen unchanged outside the pilot", async () => {
	vi.mocked(bff.get).mockResolvedValue({ enabled: false });
	const client = show();
	await waitFor(() => expect(client.isFetching()).toBe(0));
	expect(vi.mocked(bff.get).mock.calls.map((a) => a[0])).toEqual([
		"/present/projects/demo/map-pilot/access",
	]);
	expect(screen.queryByRole("button")).toBeNull();
});
it("omits a grid with fewer than two groups", async () => {
	vi.mocked(bff.get)
		.mockResolvedValueOnce({ enabled: true })
		.mockResolvedValue({
			...data,
			stakeholders: data.stakeholders.slice(0, 1),
		});
	const client = show(true);
	await waitFor(() => expect(vi.mocked(bff.get)).toHaveBeenCalledTimes(2));
	await waitFor(() => expect(client.isFetching()).toBe(0));
	expect(screen.queryByRole("button")).toBeNull();
});
it("discloses a private passage on selection, then clears the grid when access is revoked", async () => {
	vi.mocked(bff.get)
		.mockResolvedValueOnce({ enabled: true })
		.mockResolvedValueOnce({ available: true })
		.mockResolvedValue(data);
	const client = show();
	const control = await screen.findByRole("button", {
		name: "Stakeholder relationships",
	});
	expect(vi.mocked(bff.get).mock.calls.slice(1)).toEqual([
		["/present/projects/demo/map-pilot/stakeholders", { availability: 1 }],
	]);
	fireEvent.click(control);
	const pair = await screen.findByRole("button", { name: /^Riders · Drivers/ });
	expect(screen.queryByText("I wait here in the rain.")).toBeNull();
	fireEvent.click(pair);
	expect(await screen.findByText("I wait here in the rain.")).toBeTruthy();
	expect(screen.getByText("Conversation 04")).toBeTruthy();
	vi.mocked(bff.get).mockRejectedValue(new ApiRequestError(403, {}));
	await client.invalidateQueries({
		queryKey: ["project", "demo", "map-pilot", "stakeholders"],
	});
	await waitFor(() =>
		expect(screen.queryByText("I wait here in the rain.")).toBeNull(),
	);
	expect(screen.queryByRole("table")).toBeNull();
});
