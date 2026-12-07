// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMicrosoftSignIn } from "./useMicrosoftSignIn";

const startOrgSignIn = vi.hoisted(() => vi.fn(async () => "https://ms.test"));
vi.mock("@/lib/auth", () => ({ startOrgSignIn }));
vi.mock("@/lib/analytics/events", () => ({ track: vi.fn() }));
vi.mock("@/components/organisation/microsoft/i18n", () => ({
	useSignInCatalog: () => true,
}));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	startOrgSignIn.mockClear();
});

describe("leaving for Microsoft", () => {
	const leave = async (search: string) => {
		vi.stubGlobal("location", {
			assign: vi.fn(),
			origin: "https://app.test",
			pathname: "/en-US/login",
		});
		const { result } = renderHook(() => useMicrosoftSignIn());
		await act(() =>
			result.current.start("ada@example.org", new URLSearchParams(search)),
		);
		return (startOrgSignIn.mock.calls[0] as unknown[])[0];
	};

	it("asks Microsoft to ask the person when they log in again", async () => {
		expect(await leave("again=1&next=%2Fo")).toMatchObject({ again: true });
	});

	it("asks nothing extra of an ordinary login", async () => {
		expect(await leave("next=%2Fo")).not.toHaveProperty("again");
	});
});
