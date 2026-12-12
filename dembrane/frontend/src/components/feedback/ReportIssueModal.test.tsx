// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
	type Call,
	fakeApi,
	png,
	REQUESTER_ID,
	renderAt,
	setupDom,
} from "@/features/support/testing";
import { emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import { setTrailUser, TRAIL_KEY } from "@/lib/trail";

const { voiceOptions } = vi.hoisted(() => ({ voiceOptions: vi.fn() }));
const replay = vi.hoisted(() => ({ url: "" }));
vi.mock("posthog-js", () => ({
	default: { capture: vi.fn(), get_session_replay_url: () => replay.url },
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/hooks/useV2Me", async (real) => ({
	...(await real<object>()),
	useV2Me: () => ({ data: { directus_user_id: REQUESTER_ID } }),
}));
vi.mock("@/components/voice/useVoiceTranscription", () => ({
	useVoiceTranscription: (options: unknown) => {
		voiceOptions(options);
		return { cancel: () => {}, status: "idle" };
	},
}));
vi.mock("@/components/voice/VoiceInputButton", () => ({
	VoiceInputButton: () => null,
}));
vi.mock("@/components/voice/VoiceInputError", () => ({
	VoiceInputError: () => null,
}));
vi.mock("@/components/voice/VoiceRecordingBar", () => ({
	VoiceRecordingBar: () => null,
}));

const { ReportIssueModal } = await import("./ReportIssueModal");
const { Toaster } = await import("@/components/common/Toaster");

let calls: Call[];
let answer: () => unknown;
beforeAll(setupDom);
beforeEach(() => {
	replay.url = "";
	answer = () => ({ number: 7, ticket_id: "t-1" });
	calls = fakeApi(() => answer());
	window.history.pushState({}, "", "/en-US/w/w1/projects/p1/home?tab=x");
});
afterEach(() => {
	cleanup();
	voiceOptions.mockReset();
	setTrailUser(null);
	localStorage.clear();
	sessionStorage.clear();
});

const open = (inWorkspace = true) =>
	renderAt(
		"/en-US/w/w1/projects/p1/home",
		<>
			<Toaster />
			<ReportIssueModal
				opened
				onClose={() => {}}
				locale="en-US"
				workspaceId={inWorkspace ? "w1" : undefined}
				projectId={inWorkspace ? "p1" : undefined}
			/>
		</>,
	);
const sonnerToastOnScreen = async () => {
	const title = await waitFor(() => {
		const el = document.querySelector("[data-sonner-toast] [data-title]");
		if (!el) throw new Error("no toast yet");
		return el;
	});
	const toast = title.closest("[data-sonner-toast]");
	return { icon: toast?.querySelector("[data-icon]"), title };
};

const write = (text: string) =>
	fireEvent.change(screen.getByTestId("report-issue-message"), {
		target: { value: text },
	});

const send = async () => {
	fireEvent.click(screen.getByTestId("report-issue-submit"));
	await waitFor(() =>
		expect(calls.some((c) => c.method === "POST")).toBe(true),
	);
	return calls.find((c) => c.method === "POST");
};

it("asks Something seems wrong or An idea, Something seems wrong first, and says who sees it", () => {
	open();
	const problem = screen.getByRole("radio", { name: "Something seems wrong" });
	const idea = screen.getByRole("radio", { name: "An idea" });
	expect((problem as HTMLInputElement).checked).toBe(true);
	expect((idea as HTMLInputElement).checked).toBe(false);
	expect(
		screen.getByText("You, your admins and dembrane can see this."),
	).toBeTruthy();
	expect(screen.queryByText(/Your name, email and current page/)).toBeNull();
});

it("outside a workspace it says only you and dembrane can see it", () => {
	open(false);
	expect(screen.getByText("You and dembrane can see this.")).toBeTruthy();
	expect(screen.queryByText(/your admins/)).toBeNull();
});

it("sends an idea with the page, browser details and a pasted screenshot, never a replay link; the toast links to the ticket", async () => {
	replay.url = "https://eu.posthog.com/project/1/replay/abc";
	open();
	fireEvent.click(screen.getByRole("radio", { name: "An idea" }));
	write("Dark mode please");
	fireEvent.paste(screen.getByTestId("report-issue-message"), {
		clipboardData: { files: [png("shot.png")] },
	});
	const post = await send();
	const body = post?.body as Record<string, string>;
	expect(post?.path).toBe("/v2/feedback/reports");
	expect({ ...body, client: undefined }).toEqual({
		attachments: ["shot.png"],
		client: undefined,
		id: expect.stringMatching(/^[0-9a-f-]{36}$/),
		message: "Dark mode please",
		page_url: `${window.location.origin}/en-US/w/w1/projects/p1/home`,
		project_id: "p1",
		suggested_category: "idea",
		workspace_id: "w1",
	});
	expect(JSON.parse(body.client)).toMatchObject({ locale: "en-US" });
	// Session replay is off: a recording link is never sent.
	expect(JSON.parse(body.client)).not.toHaveProperty("replay_url");

	const { icon, title } = await sonnerToastOnScreen();
	expect(icon).toBeTruthy();
	expect(title.textContent).toBe("Thanks, we got it. Follow it on Support.");
	expect(title.querySelector("a")?.getAttribute("href")).toBe(
		"/en-US/support/t-1",
	);
});

it("sends Something's wrong as JSON without images; too many reports says to wait", async () => {
	answer = () =>
		new Response(JSON.stringify({ code: "rate_limit.exceeded" }), {
			status: 429,
		});
	open();
	write("The export spins forever");
	const post = await send();
	expect(post?.body).toMatchObject({
		message: "The export spins forever",
		suggested_category: "problem",
	});
	const { title } = await sonnerToastOnScreen();
	expect(title.textContent).toBe(
		"Too much feedback at once. Wait a few minutes and try again",
	);
	expect(document.querySelectorAll("[data-sonner-toast]")).toHaveLength(1);
});

it("one id per draft: a retry after a failure sends the same id, the next report a new one", async () => {
	let n = 0;
	answer = () =>
		++n === 1
			? new Response(JSON.stringify({ detail: "boom" }), { status: 500 })
			: { number: 7, ticket_id: "t-1" };
	open();
	write("The export spins forever");
	const ids = async (count: number) => {
		fireEvent.click(screen.getByTestId("report-issue-submit"));
		await waitFor(() =>
			expect(calls.filter((c) => c.method === "POST")).toHaveLength(count),
		);
		return calls
			.filter((c) => c.method === "POST")
			.map((c) => (c.body as { id: string }).id);
	};
	await ids(1);
	await waitFor(() =>
		expect(
			screen.getByTestId("report-issue-submit").hasAttribute("data-loading"),
		).toBe(false),
	);
	const [first, retry] = await ids(2);
	expect(first).toMatch(/^[0-9a-f-]{36}$/);
	expect(retry).toBe(first);
	await waitFor(() =>
		expect(
			screen.getByTestId("report-issue-submit").hasAttribute("data-loading"),
		).toBe(false),
	);
	const [, , next] = await ids(3);
	expect(next).not.toBe(first);
});

it("dictation inside a project bills the workspace, so a project viewer is not refused", () => {
	open();
	const options = voiceOptions.mock.calls.at(-1)?.[0] as Record<
		string,
		unknown
	>;
	expect(options.purpose).toBe("issue_report");
	expect(options.workspaceId).toBe("w1");
	expect(options.projectId).toBeUndefined();
});

it("sends the pages visited lately and the errors shown on them, as JSON or with images", async () => {
	const at = Date.now() - 60_000;
	setTrailUser("u1");
	localStorage.setItem(
		TRAIL_KEY,
		JSON.stringify({
			errors: [{ at, code: "boom", path: "/w/w1/projects/p1/home" }],
			pages: [{ at, path: "/w/w1/projects/p1/home" }],
			user: "u1",
		}),
	);
	const trail = {
		errors: [
			{
				at: new Date(at).toISOString(),
				code: "boom",
				path: "/w/w1/projects/p1/home",
			},
		],
		pages: [{ at: new Date(at).toISOString(), path: "/w/w1/projects/p1/home" }],
	};
	open();
	write("It broke");
	expect((await send())?.body).toMatchObject({ trail });
	cleanup();
	calls = fakeApi(() => answer());
	open();
	write("It broke again");
	fireEvent.paste(screen.getByTestId("report-issue-message"), {
		clipboardData: { files: [png("shot.png")] },
	});
	const body = (await send())?.body as Record<string, string>;
	expect(JSON.parse(body.trail)).toEqual(trail);
});

it("sends no trail when nothing was recorded", async () => {
	open();
	write("Nothing visited");
	expect((await send())?.body).toMatchObject({ trail: null });
});

it("names what it sends along: the pages visited, the browser and the last error", async () => {
	const at = Date.now() - 60_000;
	setTrailUser("u1");
	localStorage.setItem(
		TRAIL_KEY,
		JSON.stringify({
			errors: [{ at, code: "boom", path: "/w/w1/projects/p1/home" }],
			pages: [{ at, path: "/w/w1/projects/p1/home" }],
			user: "u1",
		}),
	);
	open();
	expect(screen.getByTestId("support-sent-along").textContent).toBe(
		"Sent along: the address of this page, the pages you visited in the last 30 minutes, your browser, and the last error you saw",
	);
	cleanup();
	setTrailUser(null);
	localStorage.clear();
	open();
	expect(screen.getByTestId("support-sent-along").textContent).toBe(
		"Sent along: the address of this page and your browser",
	);
});

const message = () =>
	(screen.getByTestId("report-issue-message") as HTMLTextAreaElement).value;
const refusal = (status: number, body: object) =>
	new Response(JSON.stringify(body), { status });

const Host = () => {
	const [opened, setOpened] = useState(true);
	return (
		<>
			<button type="button" onClick={() => setOpened(true)}>
				Open feedback
			</button>
			<ReportIssueModal
				opened={opened}
				onClose={() => setOpened(false)}
				locale="en-US"
				workspaceId="w1"
			/>
		</>
	);
};
async function escapeAndReopen() {
	fireEvent.keyDown(screen.getByTestId("report-issue-message"), {
		key: "Escape",
	});
	await waitFor(() =>
		expect(screen.queryByTestId("report-issue-message")).toBeNull(),
	);
	// Past the close animation, where the form used to reset.
	await new Promise((r) => setTimeout(r, 400));
	fireEvent.click(screen.getByRole("button", { name: "Open feedback" }));
	await screen.findByTestId("report-issue-message");
}

it("closing without sending keeps what was written, also after a reload; sending forgets it", async () => {
	renderAt("/en-US/w/w1/projects/p1/home", <Host />);
	fireEvent.click(screen.getByRole("radio", { name: "An idea" }));
	write("Dark mode please");
	await escapeAndReopen();
	expect(message()).toBe("Dark mode please");
	expect(
		(screen.getByRole("radio", { name: "An idea" }) as HTMLInputElement)
			.checked,
	).toBe(true);
	cleanup();
	open();
	expect(message()).toBe("Dark mode please");
	await send();
	await screen.findByText(/Thanks, we got it/);
	cleanup();
	open();
	expect(message()).toBe("");
});

it("an edited resend of feedback that did reach us says so, keeps the edit and sends it as new feedback", async () => {
	let posts = 0;
	answer = () => {
		posts += 1;
		if (posts === 1) return refusal(502, { detail: "boom" });
		if (posts === 2)
			return refusal(409, { action: "none", code: "support.duplicate_id" });
		return { number: 8, ticket_id: "t-2" };
	};
	open();
	write("The export spins");
	const submit = async (count: number) => {
		await waitFor(() =>
			expect(
				screen.getByTestId("report-issue-submit").hasAttribute("data-loading"),
			).toBe(false),
		);
		fireEvent.click(screen.getByTestId("report-issue-submit"));
		await waitFor(() =>
			expect(calls.filter((c) => c.method === "POST")).toHaveLength(count),
		);
	};
	await submit(1);
	write("The export spins forever");
	await submit(2);
	expect(
		await screen.findByText(
			"We got your earlier version of this feedback. Send again to send this version too.",
		),
	).toBeTruthy();
	expect(message()).toBe("The export spins forever");
	await submit(3);
	const [first, edited, again] = calls
		.filter((c) => c.method === "POST")
		.map((c) => c.body as { id: string; message: string });
	expect(edited?.id).toBe(first?.id);
	expect(again?.message).toBe("The export spins forever");
	expect(again?.id).not.toBe(first?.id);
});

it("closing without sending keeps what was written even when the browser keeps nothing", async () => {
	const keep = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new DOMException("full", "QuotaExceededError");
	});
	renderAt("/en-US/w/w1/projects/p1/home", <Host />);
	write("Dark mode please");
	await escapeAndReopen();
	expect(message()).toBe("Dark mode please");
	keep.mockRestore();
});

it("feedback written after a reload that follows a send goes out under a fresh draft id", async () => {
	open();
	write("First note");
	const first = await send();
	await screen.findByText(/Thanks, we got it/);
	cleanup();
	calls = fakeApi(() => answer());
	open();
	expect(message()).toBe("");
	write("Second note");
	const second = await send();
	const ids = [first, second].map((c) => (c?.body as { id: string }).id);
	expect(ids[1]).toMatch(/^[0-9a-f-]{36}$/);
	expect(ids[1]).not.toBe(ids[0]);
});

it("feedback that lands after the dialog has gone is forgotten, and the next goes under a new id", async () => {
	let land: (v: unknown) => void = () => {};
	answer = () =>
		new Promise((r) => {
			land = r;
		});
	open();
	write("Sent while leaving");
	const first = await send();
	cleanup();
	await act(async () => {
		land({ number: 7, ticket_id: "t-1" });
		await new Promise((r) => setTimeout(r, 20));
	});
	answer = () => ({ number: 8, ticket_id: "t-2" });
	calls = fakeApi(() => answer());
	open();
	expect(message()).toBe("");
	write("Next note");
	const next = await send();
	expect((next?.body as { id: string }).id).not.toBe(
		(first?.body as { id: string }).id,
	);
});

it("closed while sending, the landed feedback clears the text and images, so reopening cannot send it twice", async () => {
	let land: (v: unknown) => void = () => {};
	answer = () =>
		new Promise((r) => {
			land = r;
		});
	renderAt("/en-US/w/w1/projects/p1/home", <Host />);
	write("Sent while closing");
	fireEvent.paste(screen.getByTestId("report-issue-message"), {
		clipboardData: { files: [png("shot.png")] },
	});
	await send();
	fireEvent.keyDown(screen.getByTestId("report-issue-message"), {
		key: "Escape",
	});
	await waitFor(() =>
		expect(screen.queryByTestId("report-issue-message")).toBeNull(),
	);
	await new Promise((r) => setTimeout(r, 400));
	await act(async () => {
		land({ number: 7, ticket_id: "t-1" });
		await new Promise((r) => setTimeout(r, 20));
	});
	fireEvent.click(screen.getByRole("button", { name: "Open feedback" }));
	await screen.findByTestId("report-issue-message");
	expect(message()).toBe("");
	expect(screen.queryByAltText("shot.png")).toBeNull();
	expect(
		(screen.getByTestId("report-issue-submit") as HTMLButtonElement).disabled,
	).toBe(true);
	expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
});

it("each place it opens from keeps its own draft", async () => {
	renderAt(
		"/en-US/w/w1/projects/p1/home",
		<ReportIssueModal opened onClose={() => {}} locale="en-US" />,
	);
	write("Written in the sidebar");
	cleanup();
	renderAt(
		"/en-US/settings/support",
		<ReportIssueModal
			opened
			onClose={() => {}}
			locale="en-US"
			draftName="feedback:support-page"
		/>,
	);
	expect(message()).toBe("");
	cleanup();
	open();
	expect(message()).toBe("Written in the sidebar");
});

it("words typed while feedback is on its way stay in the open dialog and go as new feedback", async () => {
	let land: (v: unknown) => void = () => {};
	answer = () =>
		new Promise((r) => {
			land = r;
		});
	renderAt("/en-US/w/w1/projects/p1/home", <Host />);
	write("The export spins");
	await send();
	write("The export spins. On every project.");
	await act(async () => {
		land({ number: 7, ticket_id: "t-1" });
		await new Promise((r) => setTimeout(r, 400));
	});
	await waitFor(() =>
		expect(
			screen.getByTestId("report-issue-submit").hasAttribute("data-loading"),
		).toBe(false),
	);
	expect(message()).toBe("The export spins. On every project.");
	answer = () => ({ number: 8, ticket_id: "t-2" });
	fireEvent.click(screen.getByTestId("report-issue-submit"));
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(2),
	);
	const [first, second] = calls
		.filter((c) => c.method === "POST")
		.map((c) => c.body as { id: string; message: string });
	expect(second?.message).toBe("The export spins. On every project.");
	expect(second?.id).not.toBe(first?.id);
});

it("a pasted screenshot stays with the draft when the dialog goes away and comes back", async () => {
	open();
	fireEvent.paste(screen.getByTestId("report-issue-message"), {
		clipboardData: { files: [png("shot.png")] },
	});
	await screen.findByAltText("shot.png");
	cleanup();
	open();
	expect(screen.getByAltText("shot.png")).toBeTruthy();
	write("See the screenshot");
	expect((await send())?.body).toMatchObject({ attachments: ["shot.png"] });
	await screen.findByText(/Thanks, we got it/);
	cleanup();
	open();
	expect(screen.queryByAltText("shot.png")).toBeNull();
	emitAuthCacheBoundary();
});
