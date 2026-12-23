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
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AuditLogsCard } from "./AuditLogsCard";

const save = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "" }),
}));

vi.mock("@/components/settings/hooks", () => ({
	useAuditLogMetadata: () => ({
		data: { organisations: [] },
		isLoading: false,
	}),
	useAuditLogsExport: () => ({ isPending: false }),
	useAuditLogsQuery: () => ({
		data: { has_more: false, items: [], next_cursor: null },
	}),
	useAuditRetention: () => ({
		data: { hold_until: null, max_months: 24, min_months: 6, months: 18 },
	}),
	useAuditRetentionPreview: (_: string, months: number | null) => ({
		data:
			months === null
				? undefined
				: {
						before: "2025-12-08T12:00:00.000Z",
						confirm_word: "Gemeente Voorbeeldstad",
						entries: 4312,
					},
	}),
	useSetAuditRetention: () => ({ mutate: save, reset: () => {} }),
}));

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia = ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
	window.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
	Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
	cleanup();
	save.mockClear();
	vi.unstubAllGlobals();
});

const choose = async (months: number) => {
	vi.stubGlobal(
		"fetch",
		vi.fn(
			async () =>
				new Response(
					JSON.stringify({ email: "a@b.nl", recent_sign_in: true }),
					{ headers: { "Content-Type": "application/json" } },
				),
		),
	);
	render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter>
						<AuditLogsCard orgId="o1" />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	fireEvent.click(await screen.findByDisplayValue("18 months"));
	fireEvent.click(await screen.findByText(`${months} months`));
};

describe("how long audit entries are kept", () => {
	it("saves a longer period at once", async () => {
		await choose(24);
		expect(save.mock.calls[0]?.[0]).toEqual({ months: 24, orgId: "o1" });
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("says what a shorter one removes and waits for the organisation's name", async () => {
		await choose(12);
		const typed = await screen.findByRole("textbox", { name: /to confirm/ });
		expect(screen.getByRole("dialog").textContent).toContain(
			"4,312 entries from before Dec 8, 2025 will be deleted for good.",
		);
		expect(save).not.toHaveBeenCalled();
		fireEvent.change(typed, { target: { value: "Gemeente Voorbeeldstad" } });
		fireEvent.click(screen.getByTestId("risky-confirm"));
		await waitFor(() =>
			expect(save.mock.calls[0]?.[0]).toEqual({
				confirm: "Gemeente Voorbeeldstad",
				months: 12,
				orgId: "o1",
			}),
		);
	});
});
