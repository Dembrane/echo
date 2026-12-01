// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { provideContactSupport } from "@/components/error/contactSupport";
import { renderAt, setupDom } from "@/features/support/testing";
import { ApiRequestError } from "@/lib/errors/read";
import * as fx from "../contract/fixtures.gen";

const mutation = vi.hoisted(() => ({
	error: null as unknown,
	isPending: false,
	mutate: vi.fn(),
}));
vi.mock("../api/hooks", () => ({
	useAccountsMutation: () => mutation,
}));

const { Questions, AskForm } = await import("./Questions");

beforeAll(setupDom);
afterEach(() => {
	cleanup();
	sessionStorage.clear();
	mutation.error = null;
	mutation.mutate.mockReset();
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Sent = { body: { body: string; subject: string; id?: string } };
const sentBodies = () =>
	mutation.mutate.mock.calls.map(([v]) => (v as Sent).body);
const ask = (side: "customer" | "staff") => {
	renderAt(
		"/en-US/o/org/account",
		<AskForm orgId="org" side={side} onDone={() => {}} />,
	);
	fireEvent.change(screen.getByTestId("question-subject"), {
		target: { value: "Invoice" },
	});
	fireEvent.change(screen.getByTestId("question-body"), {
		target: { value: "Which address?" },
	});
};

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

it("a question that failed to send keeps what was written and offers Try again, not Contact support", async () => {
	const stop = provideContactSupport(() => {});
	mutation.error = new ApiRequestError(500, { detail: "boom" });
	renderAt(
		"/en-US/o/org/account",
		<AskForm orgId="org" side="customer" onDone={() => {}} />,
	);
	fireEvent.change(screen.getByTestId("question-subject"), {
		target: { value: "Invoice" },
	});
	fireEvent.change(screen.getByTestId("question-body"), {
		target: { value: "Which address?" },
	});
	const notice = await screen.findByRole("alert");
	expect(within(notice).queryByText("Contact support")).toBeNull();
	fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
	expect(mutation.mutate).toHaveBeenCalledWith(
		{
			body: {
				body: "Which address?",
				id: expect.stringMatching(UUID),
				subject: "Invoice",
			},
		},
		expect.anything(),
	);
	expect(
		(screen.getByTestId("question-subject") as HTMLInputElement).value,
	).toBe("Invoice");
	mutation.error = null;
	stop();
});

it("a customer's question goes with one id per draft: a retry sends the same id", () => {
	ask("customer");
	fireEvent.click(screen.getByTestId("question-send"));
	fireEvent.click(screen.getByTestId("question-send"));
	const [first, again] = sentBodies();
	expect(first?.id).toMatch(UUID);
	expect(again?.id).toBe(first?.id);
});

it("staff open a question without a client id, which their route does not take", () => {
	ask("staff");
	fireEvent.click(screen.getByTestId("question-send"));
	expect(sentBodies()).toEqual([
		{ body: "Which address?", subject: "Invoice" },
	]);
});

it("an edited resend of a question that did reach us says so and sends the edit under a new id", async () => {
	const taken = new ApiRequestError(409, {
		action: "none",
		code: "support.duplicate_id",
	});
	mutation.mutate.mockImplementationOnce((_v, o) => {
		mutation.error = taken;
		(o as { onError?: (e: unknown) => void }).onError?.(taken);
	});
	ask("customer");
	fireEvent.click(screen.getByTestId("question-send"));
	expect(
		await screen.findByText(
			"We got your earlier version of this question. Send again to send this version as a new question.",
		),
	).toBeTruthy();
	expect(
		(screen.getByTestId("question-body") as HTMLTextAreaElement).value,
	).toBe("Which address?");
	fireEvent.click(screen.getByTestId("question-send"));
	const [first, again] = sentBodies();
	expect(again?.id).toMatch(UUID);
	expect(again?.id).not.toBe(first?.id);
});
