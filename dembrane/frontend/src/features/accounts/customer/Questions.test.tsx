// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { renderAt, setupDom } from "@/features/support/testing";
import * as fx from "../contract/fixtures.gen";

vi.mock("../api/hooks", () => ({
	useAccountsMutation: () => ({ isPending: false, mutate: vi.fn() }),
}));

const { Questions } = await import("./Questions");

beforeAll(setupDom);
afterEach(cleanup);

it("staff see who wrote each customer message and answer with Reply and resolve", () => {
	const [asked, answered] = fx.ticket.messages;
	const ticket = {
		...fx.ticket,
		messages: [
			{ ...asked, author_name: "Anna Admin" },
			answered,
			{
				...asked,
				author_name: null,
				id: "0199a1ba-0000-7000-8000-000000000003",
			},
		],
	} as typeof fx.ticket;
	renderAt(
		"/en-US/admin/accounts/x",
		<Questions orgId="org" tickets={[ticket]} />,
	);
	fireEvent.click(screen.getByText(fx.ticket.subject));
	const labels = screen
		.getAllByText(/ · /)
		.map((el) => el.textContent?.split(" · ")[0]);
	expect(labels).toEqual(["Anna Admin", "dembrane", "Customer"]);
	expect(
		screen.getByRole("button", { name: "Reply and resolve" }),
	).toBeTruthy();
	expect(screen.queryByText("Reply and close")).toBeNull();
});
