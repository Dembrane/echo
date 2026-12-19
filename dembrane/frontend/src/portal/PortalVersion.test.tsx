// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PortalVersion, VersionedScreen } from "./PortalVersion";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	sessionStorage.clear();
});
const visit = (id: string, cards: boolean) => (
	<PortalVersion key={id} conversationId={id} cards={cards}>
		<VersionedScreen classic="original">cards</VersionedScreen>
	</PortalVersion>
);

it("does not replace a recorder on project refresh, reload or return from Verify", () => {
	const first = render(visit("first", false));
	const original = screen.getByText("original");
	first.rerender(visit("first", true));
	expect(screen.getByText("original")).toBe(original);
	first.unmount();
	const next = render(visit("first", true));
	expect(screen.getByText("original")).toBeTruthy();
	next.rerender(visit("second", true));
	expect(screen.getByText("cards")).toBeTruthy();
});

it("keeps a conversation pinned even if Safari blocks storage", () => {
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	const page = render(visit("second", true));
	page.rerender(visit("second", false));
	expect(screen.getByText("cards")).toBeTruthy();
});
