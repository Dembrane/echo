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
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { AccountsApiError } from "../api/client";
import { DocumentArchive } from "./DocumentArchive";

const { request, viewer } = vi.hoisted(() => ({
	request: vi.fn(),
	viewer: { id: "viewer", orgs: [{ id: "org", role: "admin" }] },
}));
vi.mock("../api/client", async (actual) => ({
	...(await actual<typeof import("../api/client")>()),
	call: request,
}));
vi.mock("../i18n", () => ({ useAccountsCatalog: () => true }));
vi.mock("@/hooks/useV2Me", () => ({ useV2Me: () => ({ data: viewer }) }));

const invoice = {
	document_date: "2023-12-31",
	id: "invoice",
	kind: "invoice",
	reference: "INV-001",
	scope: "workspaces",
};
const dpa = {
	document_date: "2024-01-01",
	id: "dpa",
	kind: "dpa",
	reference: "DPA-024",
	scope: "organisation",
};
const invoiceLink = /Open PDF for Invoice INV-001 in a new tab/;
const history = { documents: [dpa, invoice] };
beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia ??= ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
	viewer.id = "viewer";
	viewer.orgs = [{ id: "org", role: "admin" }];
	request.mockReset().mockResolvedValue(history);
});
afterEach(cleanup);

function open(workspaceId?: string, empty?: string) {
	const client = new QueryClient();
	const element = (id?: string) => (
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<QueryClientProvider client={client}>
					<DocumentArchive orgId="org" workspaceId={id} empty={empty} />
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>
	);
	const page = render(element(workspaceId));
	return {
		change: (id?: string) => page.rerender(element(id)),
		refresh: () =>
			client.invalidateQueries({ queryKey: ["accounts", "archive"] }),
	};
}

describe("Clients recognise copies from before the transfer", () => {
	it("shows a signed date, an issue date and a separate PDF link without sign or pay actions", async () => {
		open("first");
		const link = await screen.findByRole("link", { name: invoiceLink });
		expect(request).toHaveBeenCalledWith(
			"listArchive",
			expect.objectContaining({
				params: { orgId: "org" },
				query: { workspace_id: "first" },
			}),
		);
		expect(link.getAttribute("href")).toContain(
			"/orgs/org/account/archive/invoice/file?workspace_id=first",
		);
		expect(link.getAttribute("target")).toBe("_blank");
		expect(link.getAttribute("rel")).toContain("noreferrer");
		expect(screen.getByText(/Issued Dec 31, 2023/)).toBeTruthy();
		expect(screen.getByText(/Signed Jan 1, 2024/)).toBeTruthy();
		expect(screen.queryAllByRole("button")).toHaveLength(0);
		expect(screen.queryByText(/overdue|to pay|unpaid/i)).toBeNull();
	});
	it("omits the workspace query on the organisation page", async () => {
		request.mockResolvedValueOnce({ documents: [dpa] });
		open();
		const link = await screen.findByRole("link");
		expect(link.getAttribute("href")).toMatch(/archive\/dpa\/file$/);
		expect(screen.queryByText("Workspace")).toBeNull();
		expect(link.getAttribute("aria-label")).toBe(
			"Open PDF for DPA-024 in a new tab",
		);
	});
	it("names a DPA even if its old reference consists entirely of numbers", async () => {
		request.mockResolvedValueOnce({
			documents: [{ ...dpa, reference: "024" }],
		});
		open();
		expect(
			await screen.findByRole("link", {
				name: "Open PDF for DPA 024 in a new tab",
			}),
		).toBeTruthy();
	});

	it("does not claim the client has no documents while their history is loading", async () => {
		let finish: (value: { documents: never[] }) => void = () => {};
		request.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		);
		open(undefined, "No documents");
		await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
		expect(screen.queryByText("No documents")).toBeNull();
		finish({ documents: [] });
		expect(await screen.findByText("No documents")).toBeTruthy();
	});

	it("a plain member never requests the archive", () => {
		viewer.orgs = [{ id: "org", role: "member" }];
		open("first");
		expect(request).not.toHaveBeenCalled();
		expect(screen.queryByRole("link")).toBeNull();
	});
	it("a revoked role drops already loaded links even if the query had cached a success", async () => {
		const page = open("first");
		await screen.findByRole("link", { name: invoiceLink });
		request.mockRejectedValueOnce(new AccountsApiError(403, "revoked"));
		await page.refresh();
		await waitFor(() =>
			expect(screen.queryByRole("link", { name: invoiceLink })).toBeNull(),
		);
		expect(screen.queryByRole("alert")).toBeNull();
	});
	it("switching workspace or user cannot paint a late result from the old view", async () => {
		let finish: (value: typeof history) => void = () => {};
		request.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		);
		const page = open("first");
		await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
		request.mockResolvedValue({ documents: [dpa] });
		page.change("second");
		await screen.findByRole("link");
		finish(history);
		expect(screen.queryByRole("link", { name: invoiceLink })).toBeNull();
		viewer.id = "other";
		request.mockResolvedValueOnce({ documents: [] });
		page.change("second");
		await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
		expect(screen.queryByRole("link")).toBeNull();
	});
	it("offers a retry after a transient error and hides empty history", async () => {
		request
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce({ documents: [] });
		open();
		fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
		await waitFor(() => expect(screen.queryByRole("button")).toBeNull());
		expect(screen.queryByText("Earlier documents")).toBeNull();
	});
	it("filters a long history by the year on the document", async () => {
		request.mockResolvedValueOnce({
			documents: [
				dpa,
				...Array.from({ length: 10 }, (_, i) => ({ ...invoice, id: `f${i}` })),
			],
		});
		open("first");
		const select = await screen.findByRole("combobox", {
			name: "Document year",
		});
		expect(screen.getAllByRole("link")).toHaveLength(11);
		fireEvent.change(select, { target: { value: "2024" } });
		expect(screen.getAllByRole("link")).toHaveLength(1);
		expect(screen.getByText(/DPA-024/)).toBeTruthy();
	});
});
