// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { EmailCustomerModal } from "./EmailCustomerModal";

const submit = vi.fn();
const onToast = vi.fn();
vi.mock("../api/hooks", () => ({
	useAccountsMutation: () => ({ isPending: false, mutate: submit }),
}));
vi.mock("@/components/common/Toaster", () => ({
	toast: { success: (message: string) => onToast(message) },
}));
vi.mock("@/components/error/notifyError", () => ({ notifyError: vi.fn() }));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
	globalThis.ResizeObserver ??= class {
		disconnect() {}
		observe() {}
		unobserve() {}
	} as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

const wrap = (ui: React.ReactNode) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>{ui}</MantineProvider>
		</I18nProvider>,
	);

const preview = (id: string, to: string[]) => ({
	messages: to.map((email) => ({
		subject: "Reminder",
		text: "Confirm the new terms",
		to: email,
	})),
	preview_id: id.repeat(64),
	queued: 0,
});
it("only queues the reviewed message after a change of recipients", async () => {
	const first = preview("a", ["admin@example.test"]);
	const changed = preview("b", ["admin@example.test", "billing@example.test"]);
	const onClose = vi.fn();
	let snapshot = first;
	submit.mockImplementation(({ body }, { onSuccess }) => {
		if (body.dry_run) return onSuccess(snapshot);
		if (snapshot === first) {
			snapshot = changed;
			return onSuccess(changed);
		}
		return onSuccess({ ...changed, queued: 2 });
	});
	wrap(
		<EmailCustomerModal
			subject={{ kind: "task_reminder", label: "Check terms", task_id: "task" }}
			orgId="org"
			onClose={onClose}
		/>,
	);
	await screen.findByText(/admin@example.test/);
	const send = screen.getByTestId("email-send");
	fireEvent.click(send);
	expect(submit.mock.calls[1]?.[0].body.preview_id).toBe(first.preview_id);
	expect(onClose).not.toHaveBeenCalled();
	expect(onToast).not.toHaveBeenCalled();
	expect(await screen.findByText(/billing@example.test/)).toBeTruthy();
	expect(screen.getByRole("alert").textContent).toContain(
		"Check the updated preview",
	);
	fireEvent.change(screen.getByRole("textbox"), {
		target: { value: "A new line" },
	});
	expect(send.hasAttribute("disabled")).toBe(true);
	await waitFor(() => expect(send.hasAttribute("disabled")).toBe(false));
	fireEvent.click(send);
	expect(submit.mock.calls.at(-1)?.[0].body).toMatchObject({
		note: "A new line",
		preview_id: changed.preview_id,
	});
	expect(onToast).toHaveBeenCalledWith("2 emails queued");
	expect(onClose).toHaveBeenCalledTimes(1);
});
