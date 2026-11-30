// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
	type Call,
	fakeApi,
	png,
	renderAt,
	setupDom,
} from "@/features/support/testing";
import { setTrailUser, TRAIL_KEY } from "@/lib/trail";

const { voiceOptions } = vi.hoisted(() => ({ voiceOptions: vi.fn() }));
const replay = vi.hoisted(() => ({ url: "" }));
vi.mock("posthog-js", () => ({
	default: { capture: vi.fn(), get_session_replay_url: () => replay.url },
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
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

it("asks Something's wrong or An idea, Something's wrong first, and says who sees it", () => {
	open();
	const problem = screen.getByRole("radio", { name: "Something's wrong" });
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
		"Sent along: the pages you visited in the last 30 minutes, your browser, and the last error you saw",
	);
	cleanup();
	setTrailUser(null);
	localStorage.clear();
	open();
	expect(screen.getByTestId("support-sent-along").textContent).toBe(
		"Sent along: your browser",
	);
});
