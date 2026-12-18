// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readReceiptHandoff } from "@/lib/receiptHandoff";
import { StartFromReceiptRoute } from "./StartFromReceiptRoute";

const navigate = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({
	enabled: [] as boolean[],
	isAuthenticated: false,
	loading: false,
}));
vi.mock("@/hooks/useI18nNavigate", () => ({ useI18nNavigate: () => navigate }));
vi.mock("@/components/auth/hooks", () => ({
	useAuthenticated: (_redirect: boolean, enabled: boolean) => {
		auth.enabled.push(enabled);
		return { isAuthenticated: auth.isAuthenticated, loading: auth.loading };
	},
}));
vi.mock("@/components/common/BeautifulLoading", () => ({
	BeautifulLoading: () => <p>loading</p>,
}));

const PROJECT = "0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c";
const TOKEN = `r1.${"A1b2-C3d4_".repeat(5)}`;

beforeEach(() => localStorage.clear());
afterEach(() => {
	cleanup();
	navigate.mockReset();
	auth.enabled = [];
	auth.isAuthenticated = false;
	auth.loading = false;
});

const open = (search: string) =>
	render(
		<MemoryRouter initialEntries={[`/en-US/start/receipt${search}`]}>
			<StartFromReceiptRoute />
		</MemoryRouter>,
	);

const good = `?${new URLSearchParams({ k: TOKEN, p: PROJECT })}`;

it("sends a signed-in person to Create project, replacing the address, and spends the redirect", async () => {
	auth.isAuthenticated = true;
	open(good);
	await waitFor(() =>
		expect(navigate).toHaveBeenCalledWith("/projects/new", { replace: true }),
	);
	expect(readReceiptHandoff()).toMatchObject({
		projectId: PROJECT,
		redirected: true,
		token: TOKEN,
	});
});

it("sends a signed-out person to register, with the handoff waiting", async () => {
	open(good);
	await waitFor(() =>
		expect(navigate).toHaveBeenCalledWith("/register", { replace: true }),
	);
	expect(readReceiptHandoff()).toMatchObject({ redirected: false });
});

it("waits while the session is checked", () => {
	auth.loading = true;
	const { getByText } = open(good);
	expect(getByText("loading")).toBeTruthy();
	expect(navigate).not.toHaveBeenCalled();
});

it.each([
	["a bad token", `?${new URLSearchParams({ k: "r1.short", p: PROJECT })}`],
	["no project", `?${new URLSearchParams({ k: TOKEN })}`],
	["nothing", ""],
])(
	"%s goes home, stores nothing and never asks for the session",
	async (_, search) => {
		open(search);
		await waitFor(() =>
			expect(navigate).toHaveBeenCalledWith("/", { replace: true }),
		);
		expect(readReceiptHandoff()).toBeNull();
		expect(auth.enabled.every((e) => e === false)).toBe(true);
	},
);
