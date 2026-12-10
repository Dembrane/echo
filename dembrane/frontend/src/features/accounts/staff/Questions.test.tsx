// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { renderAt, setupDom } from "@/features/support/testing";
import { ApiRequestError } from "@/lib/errors/read";
import * as fx from "../contract/fixtures.gen";

type Sent = { body: { body: string; close: boolean; id?: string } };
type Done = { onError?: (e: unknown) => void; onSuccess?: () => void };
const mutation = vi.hoisted(() => ({
	error: null as unknown,
	isPending: false,
	mutate: vi.fn(),
	variables: undefined as unknown,
}));
// The last arguments the card made its mutation with.
const made = vi.hoisted(() => ({ args: [] as unknown[] }));
vi.mock("../api/hooks", async (original) => ({
	...(await original<typeof import("../api/hooks")>()),
	useAccountsMutation: (...args: unknown[]) => {
		made.args = args;
		return mutation;
	},
}));

const { Questions } = await import("./Questions");

beforeAll(setupDom);
afterEach(() => {
	cleanup();
	mutation.error = null;
	mutation.isPending = false;
	mutation.variables = undefined;
	mutation.mutate.mockReset();
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sent = () => mutation.mutate.mock.calls.map(([v]) => (v as Sent).body);
const options = (call: number) => mutation.mutate.mock.calls[call]?.[1] as Done;
// The request answers.
const failed = (call: number, e: unknown) =>
	act(() => options(call).onError?.(e));
const succeeded = (call: number) => act(() => options(call).onSuccess?.());
const open = (ticket = fx.ticket) => {
	renderAt(
		"/en-US/staff/accounts/x",
		<Questions orgId="org" tickets={[ticket]} />,
	);
	fireEvent.click(screen.getByText(ticket.subject));
};
const write = (value: string) =>
	fireEvent.change(screen.getByLabelText("Reply"), { target: { value } });
const box = () => screen.getByLabelText("Reply") as HTMLTextAreaElement;

it("staff see who wrote each customer message, its links, and answer with Reply and resolve", () => {
	const [asked, answered] = fx.ticket.messages;
	open({
		...fx.ticket,
		messages: [
			{
				...asked,
				author_name: "Anna Admin",
				body: "See https://dashboard.dembrane.com/p/1.",
			},
			answered,
			{
				...asked,
				author_name: null,
				id: "0199a1ba-0000-7000-8000-000000000003",
			},
		],
	} as typeof fx.ticket);
	const labels = screen
		.getAllByText(/ · /)
		.map((el) => el.textContent?.split(" · ")[0]);
	expect(labels).toEqual(["Anna Admin", "dembrane", "Customer"]);
	expect(
		screen
			.getByRole("link", { name: "https://dashboard.dembrane.com/p/1" })
			.getAttribute("target"),
	).toBe("_blank");
	expect(
		screen.getByRole("button", { name: "Reply and resolve" }),
	).toBeTruthy();
});

it("while a reply sends, both buttons wait and the one pressed shows it", () => {
	mutation.isPending = true;
	mutation.variables = { body: { body: "Done.", close: true } };
	open();
	write("Done.");
	const resolve = screen.getByRole("button", { name: "Reply and resolve" });
	const reply = screen.getByTestId("ticket-reply");
	expect(resolve.hasAttribute("data-loading")).toBe(true);
	expect((resolve as HTMLButtonElement).disabled).toBe(true);
	expect(reply.hasAttribute("data-loading")).toBe(false);
	expect((reply as HTMLButtonElement).disabled).toBe(true);
});

it("sends one id per reply: the same on a retry, a new one once sent or once an edit finds it sent", () => {
	open();
	write("Looking.");
	fireEvent.click(screen.getByTestId("ticket-reply"));
	failed(0, new ApiRequestError(500, { detail: "boom" }));
	fireEvent.click(screen.getByTestId("ticket-reply"));
	write("Looking. Found it.");
	succeeded(1);
	// Typed while it was sending: kept.
	expect(box().value).toBe("Looking. Found it.");
	fireEvent.click(screen.getByRole("button", { name: "Reply and resolve" }));
	failed(
		2,
		new ApiRequestError(409, { action: "none", code: "support.duplicate_id" }),
	);
	expect(box().value).toBe("Looking. Found it.");
	fireEvent.click(screen.getByRole("button", { name: "Reply and resolve" }));
	succeeded(3);
	expect(box().value).toBe("");
	const ids = sent().map((b) => b.id);
	expect(ids[0]).toMatch(UUID);
	expect(ids[1]).toBe(ids[0]);
	expect(ids[2]).toMatch(UUID);
	expect(ids[2]).not.toBe(ids[0]);
	expect(ids[3]).toMatch(UUID);
	expect(ids[3]).not.toBe(ids[2]);
	expect(sent().map((b) => b.close)).toEqual([false, false, true, true]);
});

it("a reply whose earlier send landed says so in the card, with no error toast", () => {
	open();
	expect(made.args[3]).toBe(true);
	mutation.error = new ApiRequestError(409, {
		action: "none",
		code: "support.duplicate_id",
	});
	write("Looking, edited.");
	expect(
		screen.getByText(
			"Your earlier reply was sent. Send again to add this edit as a new reply.",
		),
	).toBeTruthy();
	mutation.error = new ApiRequestError(500, { detail: "boom" });
	write("Looking, edited again.");
	expect(screen.queryByText(/Your earlier reply was sent/)).toBeNull();
	expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
});
