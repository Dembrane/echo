// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
	type PreviewMessage,
	parsePreviewMessage,
} from "@/lib/portalPreview/protocol";
import { DEFAULT_RECEIPT_TEMPLATE, RECEIPT_KINDS } from "@/lib/receiptTemplate";
import type { SectionKey } from "../portalForm";
import { PortalSectionEditor } from "./PortalSectionEditor";

const role = vi.hoisted(() => ({ current: "owner" }));
const emailFlag = vi.hoisted(() => ({ on: false }));
const updateMutateAsync = vi.hoisted(() => vi.fn(async () => ({})));
const editorReadOnly = vi.hoisted(() => [] as (boolean | undefined)[]);
const navigate = vi.hoisted(() => vi.fn());
const tracked = vi.hoisted(() => [] as [string, Record<string, unknown>][]);
const lastMessage = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/lib/analytics/events", async (original) => ({
	...(await original<typeof import("@/lib/analytics/events")>()),
	track: (event: string, props: Record<string, unknown>) => {
		tracked.push([event, props]);
	},
}));
vi.mock("@/config", async (original) => ({
	...(await original<typeof import("@/config")>()),
	get ENABLE_PARTICIPANT_EMAIL() {
		return emailFlag.on;
	},
}));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({
		workspace: { id: "w1", role: role.current, tier: "innovator" },
	}),
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ iso639_1: "en", language: "en-US" }),
}));
vi.mock("@/hooks/useI18nNavigate", () => ({ useI18nNavigate: () => navigate }));
vi.mock("@/components/project/hooks", () => ({
	useCreateCustomTopicMutation: () => ({
		isPending: false,
		mutateAsync: vi.fn(),
	}),
	useDeleteCustomTopicMutation: () => ({
		isPending: false,
		mutateAsync: vi.fn(),
	}),
	useProjectById: () => ({ data: { id: "p1", tags: [] } }),
	useUpdateCustomTopicMutation: () => ({
		isPending: false,
		mutateAsync: vi.fn(),
	}),
	useUpdateProjectByIdMutation: () => ({
		isPending: false,
		mutate: updateMutateAsync,
		mutateAsync: updateMutateAsync,
	}),
}));
vi.mock("@/components/project/ProjectTagsInput", () => ({
	ProjectTagsInput: () => <div data-testid="tags-input" />,
}));
vi.mock("@/components/project/ProjectLegalBasisSection", () => ({
	ProjectLegalBasisSection: () => <div data-testid="legal-basis" />,
	useProjectLegalQuery: () => ({ data: undefined }),
}));
vi.mock("../preview/PortalPreviewFrame", () => ({
	PortalPreviewFrame: ({
		message,
		action,
	}: {
		message: PreviewMessage;
		action?: React.ReactNode;
	}) => {
		lastMessage.current = message;
		return (
			<div data-testid="preview" data-screen={message.screen}>
				{action}
			</div>
		);
	},
}));
// The rich editor is not a native control, so it carries its own readOnly.
vi.mock("@/components/form/MarkdownWYSIWYG/MarkdownWYSIWYG", () => ({
	MarkdownWYSIWYG: (props: {
		readOnly?: boolean;
		onChange?: (v: string) => void;
	}) => {
		editorReadOnly.push(props.readOnly);
		return (
			<button
				type="button"
				data-testid="mdx-type"
				onClick={() => props.onChange?.("typed")}
			>
				mdx
			</button>
		);
	},
}));

i18n.load("en-US", {});
i18n.activate("en-US");

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.useRealTimers();
	role.current = "owner";
	emailFlag.on = false;
	updateMutateAsync.mockClear();
	editorReadOnly.length = 0;
	navigate.mockClear();
	tracked.length = 0;
	lastMessage.current = null;
});

beforeAll(() => {
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: true,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
	window.ResizeObserver =
		window.ResizeObserver ||
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
});

const project = {
	default_conversation_ask_for_participant_email: false,
	default_conversation_ask_for_participant_name: true,
	default_conversation_description: "Hello",
	default_conversation_finish_text: "Thanks",
	default_conversation_title: "Title",
	default_conversation_transcript_prompt: "Lindenwijk, Kastanjeplein",
	default_conversation_tutorial_slug: "none",
	get_reply_mode: "summarize",
	get_reply_prompt: "",
	id: "p1",
	is_get_reply_enabled: false,
	is_verify_enabled: false,
	language: "en",
	tags: [],
	updated_at: "2026-10-01T00:00:00Z",
	workspace_id: "w1",
} as unknown as Project;

const topic = (key: string, label: string, isCustom = false) => ({
	is_custom: isCustom,
	key,
	translations: { "en-US": { label } },
});

const renderPage = (
	section: SectionKey,
	option: string | undefined,
	overrides: Record<string, unknown> = {},
	topics = {
		available_topics: [] as ReturnType<typeof topic>[],
		selected_topics: [] as string[],
	},
) =>
	render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider env="test">
					<MemoryRouter>
						<PortalSectionEditor
							project={{ ...project, ...overrides } as unknown as Project}
							section={section}
							option={option}
							readOnly={role.current === "observer"}
							tags={[]}
							verificationTopics={topics as never}
						/>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);

// ECHO-1060: the one-page editor's behaviour, kept page by page.
describe("portal editor pages: permissions and saving", () => {
	it("observer gets a read-only page that never saves", () => {
		vi.useFakeTimers();
		role.current = "observer";
		renderPage("explore", "description");
		expect(screen.getByTestId("portal-editor-form").hasAttribute("inert")).toBe(
			false,
		);
		// The Talk cards read only, with no buttons to add, move or delete one.
		const card = screen.getByTestId("portal-editor-talk-card-input-0");
		expect(card.hasAttribute("readonly")).toBe(true);
		expect(screen.queryByTestId("portal-editor-talk-card-add")).toBeNull();
		expect(screen.queryByTestId("portal-editor-talk-card-remove-0")).toBeNull();
		act(() => {
			vi.advanceTimersByTime(2000);
		});
		expect(updateMutateAsync).not.toHaveBeenCalled();
	});

	it.each(["member", "owner"])(
		"%s can edit; a page saves only its own values",
		async (r) => {
			vi.useFakeTimers();
			role.current = r;
			renderPage("explore", "description");
			expect(
				screen.getByTestId("portal-editor-form").hasAttribute("inert"),
			).toBe(false);
			fireEvent.change(screen.getByTestId("portal-editor-talk-card-input-0"), {
				target: { value: "typed" },
			});
			await act(async () => {
				await vi.advanceTimersByTimeAsync(2000);
			});
			expect(updateMutateAsync).toHaveBeenCalledTimes(1);
			const { payload } = (
				updateMutateAsync.mock.calls[0] as unknown as [{ payload: object }]
			)[0];
			// One card ends on `---`, so its lines read back as one card.
			expect(payload).toEqual({
				default_conversation_description: "typed\n\n---",
			});
			expect(tracked).toContainEqual([
				"portal_settings_saved",
				{
					fields_changed: ["default_conversation_description"],
					project_id: "p1",
				},
			]);
		},
	);

	it("an edit to one Talk card keeps every line of an older description", async () => {
		vi.useFakeTimers();
		role.current = "owner";
		renderPage("explore", "description", {
			default_conversation_description:
				"Share your honest experience.\n\n1. What is hard to hear today?\n\n2. What gets lost in workshops?",
		});
		fireEvent.change(screen.getByTestId("portal-editor-talk-card-input-2"), {
			target: { value: "What gets lost in meetings?" },
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(2000);
		});
		const { payload } = (
			updateMutateAsync.mock.calls[0] as unknown as [{ payload: object }]
		)[0];
		expect(payload).toMatchObject({
			default_conversation_description:
				"Share your honest experience.\n\n---\n\nWhat is hard to hear today?\n\n---\n\nWhat gets lost in meetings?",
		});
	});

	// ECHO-1062: opening or editing an option brings the phone back to its screen.
	it("counts each open and edit, so the phone returns to the option's screen", () => {
		renderPage("explore", "description");
		fireEvent.focus(screen.getByTestId("portal-editor-page-title-input"));
		const opened = (lastMessage.current as PreviewMessage).reset;
		fireEvent.change(screen.getByTestId("portal-editor-page-title-input"), {
			target: { value: "The square" },
		});
		const edited = lastMessage.current as PreviewMessage;
		expect(edited.reset).toBeGreaterThan(opened);
		expect(edited.screen).toBe("recording");
	});

	it("the preview gets an unsaved value at once", () => {
		vi.useFakeTimers();
		renderPage("explore", "description");
		fireEvent.focus(screen.getByTestId("portal-editor-page-title-input"));
		fireEvent.change(screen.getByTestId("portal-editor-page-title-input"), {
			target: { value: "The square" },
		});
		expect(updateMutateAsync).not.toHaveBeenCalled();
		const message = lastMessage.current as PreviewMessage;
		expect(message.project.default_conversation_title).toBe("The square");
		expect(message.screen).toBe("recording");
		expect(message.highlight).toBe("title");
	});
});

describe("portal editor pages: stepping", () => {
	it("puts the open option in the address and steps with Next", () => {
		renderPage("welcome", undefined);
		// No option named: the first opens, and the address says so.
		expect(navigate).toHaveBeenCalledWith(
			"/w/w1/projects/p1/portal/welcome/language",
			{ replace: true },
		);
		cleanup();
		navigate.mockClear();
		renderPage("welcome", "language");
		fireEvent.click(screen.getByTestId("portal-option-next"));
		expect(navigate).toHaveBeenCalledWith(
			"/w/w1/projects/p1/portal/welcome/tutorial",
			{ replace: true },
		);
		expect(tracked).toContainEqual([
			"portal_editor_option_stepped",
			{ option: "tutorial", project_id: "p1", section: "welcome", via: "next" },
		]);
		expect(tracked).toContainEqual([
			"portal_editor_section_viewed",
			{ project_id: "p1", section: "welcome" },
		]);
	});

	it("the last option leads to the next page", () => {
		renderPage("welcome", "tags");
		expect(screen.queryByTestId("portal-option-instructions-row")).toBeNull();
		fireEvent.click(screen.getByTestId("portal-option-next"));
		expect(navigate).toHaveBeenCalledWith("/w/w1/projects/p1/portal/privacy");
	});
});

// ECHO-1052, kept on the Verify and Explore pages.
describe("portal editor pages: Verify and Explore", () => {
	it("lists every Verify option with its one line, and the host's own topics", () => {
		renderPage(
			"verify",
			"topics",
			{ is_verify_enabled: true },
			{
				available_topics: [
					topic("agreements", "Table check"),
					topic("disagreements", "Differences"),
					topic("actions", "Decisions and actions"),
					topic("gems", "Ideas worth keeping"),
					topic("truths", "Hard points"),
					topic("heard", "What we heard"),
					topic("moments", "Turning points"),
					topic("our-own-1234", "Our own check", true),
				],
				selected_topics: ["agreements"],
			},
		);
		for (const [key, line] of [
			["agreements", "Key points and any differing views."],
			["disagreements", "Where views stayed different, each side in one line."],
			["actions", "Actions and proposals said out loud, and who was named."],
			["gems", "Ideas mentioned only briefly that could matter."],
			["truths", "Problems, risks or doubts the group named itself."],
			["heard", "What this person or group told us, in their own words."],
			["moments", "Moments where the group's view changed."],
		]) {
			const box = screen.getByTestId(`portal-editor-verify-topic-${key}`);
			const option = box.closest(".mantine-Checkbox-root")?.textContent ?? "";
			expect([key, option.includes(line)]).toEqual([key, true]);
		}
		const tableCheck = screen.getByTestId(
			"portal-editor-verify-topic-agreements",
		) as HTMLInputElement;
		expect(tableCheck.checked).toBe(true);
		const heard = screen.getByTestId(
			"portal-editor-verify-topic-heard",
		) as HTMLInputElement;
		fireEvent.click(heard);
		expect(heard.checked).toBe(true);
		expect(screen.getAllByText("Our own check").length).toBeGreaterThan(0);
		// The host's own topics are edited on their own option.
		expect(
			screen.getByTestId("portal-option-custom-topics-summary").textContent,
		).toBe("Our own check");
	});

	it("has no host guide on its pages", () => {
		renderPage("welcome", "title");
		expect(screen.queryByText("Host guide")).toBeNull();
	});

	it("shows the anonymise example inside its option, with Beta beside the name", () => {
		renderPage("privacy", "anonymise");
		const body = screen.getByTestId("portal-option-anonymise-body");
		expect(body.contains(screen.getByTestId("portal-anonymise-example"))).toBe(
			true,
		);
		expect(
			screen
				.getByTestId("portal-option-anonymise-row")
				.contains(screen.getByTestId("portal-option-anonymise-beta")),
		).toBe(true);
		expect(body.textContent).not.toContain("Beta");
	});

	it("shows the cross-pollination setting and help on the expanded Explore step", () => {
		renderPage("explore", "other-conversations", {
			is_get_reply_enabled: false,
		});
		expect(
			screen.queryByTestId("portal-editor-cross-pollination-switch"),
		).toBeNull();
		cleanup();
		renderPage("explore", "other-conversations", {
			is_get_reply_cross_pollination_enabled: false,
			is_get_reply_enabled: true,
		});
		expect(
			screen.getByTestId("portal-editor-cross-pollination-switch"),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "About cross-pollination" }),
		).toBeTruthy();
		expect(screen.queryByTestId("portal-option-mode-row")).toBeNull();
		const toggle = screen.getByTestId("portal-editor-explore-toggle-3");
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		fireEvent.click(toggle);
		expect(toggle.textContent).toContain("1 card");
		expect(screen.queryByTestId("portal-editor-go-deeper-switch")).toBeNull();
	});
});

describe("portal editor pages: participant email flag", () => {
	it("off: hides asking for email and report notifications", () => {
		renderPage("welcome", "ask-email");
		expect(screen.queryByTestId("portal-editor-ask-email-checkbox")).toBeNull();
		cleanup();
		renderPage("finish", "notifications");
		expect(
			screen.queryByTestId("portal-editor-report-notifications"),
		).toBeNull();
	});

	it("off: still shows them on a project that has them on, to switch off", () => {
		const on = {
			default_conversation_ask_for_participant_email: true,
			is_project_notification_subscription_allowed: true,
		};
		renderPage("welcome", "ask-email", on);
		expect(screen.getByTestId("portal-editor-ask-email-checkbox")).toBeTruthy();
		cleanup();
		renderPage("finish", "notifications", on);
		expect(
			screen.getByTestId("portal-editor-report-notifications"),
		).toBeTruthy();
	});

	it("on: shows both as before", () => {
		emailFlag.on = true;
		renderPage("welcome", "ask-email");
		expect(screen.getByTestId("portal-editor-ask-email-checkbox")).toBeTruthy();
		cleanup();
		renderPage("finish", "notifications");
		expect(
			screen.getByTestId("portal-editor-report-notifications"),
		).toBeTruthy();
	});

	it("switching email off also switches report notifications off", () => {
		vi.useFakeTimers();
		renderPage("welcome", "ask-email", {
			default_conversation_ask_for_participant_email: true,
			is_project_notification_subscription_allowed: true,
		});
		fireEvent.click(screen.getByTestId("portal-editor-ask-email-checkbox"));
		act(() => {
			vi.advanceTimersByTime(2000);
		});
		expect(updateMutateAsync).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: expect.objectContaining({
					default_conversation_ask_for_participant_email: false,
					is_project_notification_subscription_allowed: false,
				}),
			}),
		);
	});
});

// ECHO-1053: the label box, inside the "Conversation label" option.
describe("portal editor pages: conversation label", () => {
	it("shows the label box only while asking for a label, with the default as placeholder", () => {
		renderPage("welcome", "ask-name", {
			conversation_ask_for_participant_name_label: "Table name or number",
		});
		const input = screen.getByTestId(
			"portal-editor-name-label-input",
		) as HTMLInputElement;
		expect(input.value).toBe("Table name or number");
		expect(input.placeholder).toBe("Session name");
		expect(input.maxLength).toBe(80);
		cleanup();
		renderPage("welcome", "ask-name", {
			default_conversation_ask_for_participant_name: false,
		});
		expect(screen.getByTestId("portal-editor-ask-name-checkbox")).toBeTruthy();
		expect(screen.queryByTestId("portal-editor-name-label-input")).toBeNull();
	});

	it("saves what the host types", () => {
		vi.useFakeTimers();
		renderPage("welcome", "ask-name", {
			conversation_ask_for_participant_name_label: null,
		});
		const input = screen.getByTestId("portal-editor-name-label-input");
		expect((input as HTMLInputElement).value).toBe("");
		fireEvent.change(input, { target: { value: "Interview code" } });
		act(() => {
			vi.advanceTimersByTime(2000);
		});
		expect(updateMutateAsync).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: expect.objectContaining({
					conversation_ask_for_participant_name_label: "Interview code",
				}),
			}),
		);
	});
});

it("keeps classic title guidance editable and out of unrelated welcome saves", async () => {
	vi.useFakeTimers();
	const settings = {
		conversation_title_prompt: "Use the village name.",
		enable_ai_title_and_tags: true,
		is_card_portal_enabled: false,
	};
	renderPage("welcome", "title-prompt", settings);
	const input = screen.getByTestId(
		"portal-editor-title-prompt-textarea",
	) as HTMLTextAreaElement;
	expect(input.value).toBe(settings.conversation_title_prompt);
	fireEvent.change(input, { target: { value: "Use the street name." } });
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(updateMutateAsync).toHaveBeenCalledWith(
		expect.objectContaining({
			payload: expect.objectContaining({
				conversation_title_prompt: "Use the street name.",
			}),
		}),
	);
	cleanup();
	renderPage("welcome", "title", settings);
	fireEvent.change(screen.getByTestId("portal-editor-page-title-input"), {
		target: { value: "Our square" },
	});
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(updateMutateAsync).toHaveBeenCalledTimes(2);
	const { payload } = (
		updateMutateAsync.mock.calls.at(-1) as unknown as [{ payload: object }]
	)[0];
	expect(payload).not.toHaveProperty("conversation_title_prompt");
	expect(payload).not.toHaveProperty("enable_ai_title_and_tags");
});

// Spec 7.1: the receipt's cards, saved whole as receipt_template in the project PATCH.
describe("portal editor pages: receipt cards", () => {
	const saved = () =>
		(
			updateMutateAsync.mock.calls.at(-1) as unknown as [
				{ payload: Record<string, unknown> },
			]
		)[0].payload;
	const settle = async () =>
		act(async () => {
			await vi.advanceTimersByTimeAsync(2000);
		});

	it("shows the default cards: title and summary on, popcorns and who took part off", () => {
		renderPage("verify", "enabled", { is_verify_enabled: true });
		expect(screen.getByTestId("portal-option-title-summary").textContent).toBe(
			"On",
		);
		expect(screen.getByTestId("portal-option-who-summary").textContent).toBe(
			"Off",
		);
		expect(
			screen.getByTestId("portal-option-moments-summary").textContent,
		).toBe("Off");
	});

	it("saves who took part once it has a field, keyed from the label", async () => {
		vi.useFakeTimers();
		renderPage("verify", "who", { is_verify_enabled: true });
		fireEvent.click(screen.getByTestId("portal-editor-receipt-who-switch"));
		await settle();
		// No complete change yet. The editor must not overwrite the project’s topics.
		expect(updateMutateAsync).not.toHaveBeenCalled();
		fireEvent.change(screen.getByTestId("portal-editor-receipt-field-new"), {
			target: { value: "Age group" },
		});
		fireEvent.click(screen.getByTestId("portal-editor-receipt-field-add"));
		await settle();
		expect(Object.keys(saved())).toEqual(["receipt_template"]);
		expect(saved().receipt_template).toMatchObject({
			demographics: {
				fields: [{ key: "age_group", label: "Age group" }],
				on: true,
			},
			title: { on: true },
		});
	});

	it("names every kind of popcorn and explains the difference between proposals and commitments", () => {
		renderPage("verify", "moments", {
			is_verify_enabled: true,
			receipt_template: {
				...DEFAULT_RECEIPT_TEMPLATE,
				popcorns: { kinds: [...RECEIPT_KINDS], on: true, prompt: null },
			},
		});
		for (const kind of RECEIPT_KINDS) {
			const box = screen.getByTestId(
				`portal-editor-receipt-kind-${kind}`,
			) as HTMLInputElement;
			const label = document.querySelector(`label[for="${box.id}"]`);
			expect(label?.textContent).toBeTruthy();
			expect(label?.textContent).not.toBe(kind);
		}
		expect(
			screen.getByText("A suggestion that no one has committed to yet."),
		).toBeTruthy();
		expect(
			screen.getByText("A choice someone explicitly made or agreed to."),
		).toBeTruthy();
		expect(
			screen.getByText("A specific next step someone agreed to take."),
		).toBeTruthy();
	});

	it("keeps at least one card and one kind of popcorn on", async () => {
		vi.useFakeTimers();
		renderPage("verify", "moments", {
			is_verify_enabled: true,
			receipt_template: {
				demographics: { fields: [], on: false },
				popcorns: { kinds: ["idea"], on: true, prompt: null },
				summary: { on: false },
				title: { on: false, prompt: null },
				v: 1,
			},
		});
		const kind = screen.getByTestId(
			"portal-editor-receipt-kind-idea",
		) as HTMLInputElement;
		fireEvent.click(kind);
		expect(kind.checked).toBe(true);
		const moments = screen.getByTestId(
			"portal-editor-receipt-moments-switch",
		) as HTMLInputElement;
		fireEvent.click(moments);
		expect(moments.checked).toBe(true);
		await settle();
		expect(updateMutateAsync).not.toHaveBeenCalled();
	});
});

// ECHO-1061: "Try it" runs the page's settings on the sample conversation, through the
// dashboard's own request, and the frame shows the result in place of the example.
describe("portal editor pages: Try it", () => {
	const answer = (status: number, body: unknown) => {
		const fetch = vi.fn(async () =>
			Promise.resolve(
				new Response(JSON.stringify(body), {
					headers: { "content-type": "application/json" },
					status,
				}),
			),
		);
		vi.stubGlobal("fetch", fetch);
		return fetch;
	};
	const result = (kind: string, key: string) => ({
		key,
		kind,
		language: "en",
		source: "sample",
		text: "What would make the evening feel safe?",
	});
	const press = async () => {
		await act(async () => {
			fireEvent.click(screen.getByTestId("portal-try-button"));
		});
	};
	const status = () => screen.getByTestId("portal-try").dataset.status;

	it("runs Explore's unsaved settings and shows the real reply in the preview", async () => {
		const fetch = answer(200, result("explore", "custom"));
		renderPage("explore", "mode", { is_get_reply_enabled: true });
		expect((lastMessage.current as PreviewMessage).explore?.source).toBe(
			"example",
		);
		fireEvent.click(screen.getByTestId("portal-editor-suggest-brainstorm"));
		await press();

		const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toContain("/v2/projects/p1/portal-editor/try");
		expect(JSON.parse(init.body as string)).toEqual({
			get_reply_mode: "custom",
			get_reply_prompt: expect.stringContaining("what if"),
			kind: "explore",
			language: "en",
			source: "sample",
		});
		const message = lastMessage.current as PreviewMessage;
		expect(message.screen).toBe("explore");
		expect(message.explore).toEqual({
			key: "custom",
			source: "model",
			text: "What would make the evening feel safe?",
		});
		expect(status()).toBe("result");
		expect(updateMutateAsync).not.toHaveBeenCalled();

		// Events name the mode and the outcome, never the text.
		const events = tracked.filter(([e]) => e.startsWith("portal_editor_try"));
		expect(events.map(([e, p]) => [e, p.key, p.outcome])).toEqual([
			["portal_editor_try_started", "custom", undefined],
			["portal_editor_try_finished", "custom", "result"],
		]);
		expect(JSON.stringify(events)).not.toContain("evening");
	});

	it("marks a result from earlier settings, and keeps showing it", async () => {
		answer(200, result("explore", "summarize"));
		renderPage("explore", "mode", { is_get_reply_enabled: true });
		await press();
		// What a try shows sits in the "i" beside the button; the line stays empty.
		expect(screen.getByTestId("portal-try-status").textContent).toBe("");
		expect(screen.getByTestId("portal-try-info-tip").textContent).toContain(
			"The preview shows the result for your settings.",
		);
		fireEvent.click(screen.getByTestId("portal-editor-suggest-brainstorm"));
		expect(screen.getByTestId("portal-try-status").textContent).toBe(
			"Your settings changed. The preview shows the result of the earlier ones.",
		);
		expect((lastMessage.current as PreviewMessage).explore?.source).toBe(
			"model",
		);
		expect(screen.getByTestId("portal-try-button").textContent).toBe(
			"Try again",
		);
	});

	it("tries Verify's summary with the chosen topics, naming a host's own topic only as custom", async () => {
		// The server writes the one summary and answers with its key.
		const fetch = answer(200, result("verify", "summary"));
		renderPage(
			"verify",
			"topics",
			{ is_verify_enabled: true },
			{
				available_topics: [
					topic("our-check", "Our own check", true),
					topic("agreements", "Table check"),
				],
				selected_topics: ["our-check", "agreements"],
			},
		);
		await press();
		const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(JSON.parse(init.body as string)).toMatchObject({
			kind: "verify",
			topic_key: "our-check",
			topic_keys: ["our-check", "agreements"],
		});
		expect(lastMessage.current as PreviewMessage).toMatchObject({
			highlight: "verify-summary",
			screen: "verify-deck",
		});
		// The phone gets the tried text, which it shows as the summary card's text
		// (VerifyDeckScreen.test.tsx).
		expect(parsePreviewMessage(lastMessage.current)?.verify).toMatchObject({
			key: "summary",
			source: "model",
			text: "What would make the evening feel safe?",
		});
		expect(
			tracked
				.filter(([e]) => e.startsWith("portal_editor_try"))
				.map(([, p]) => p.key),
		).toEqual(["custom", "custom"]);
	});

	it("says when the hour's tries are used up", async () => {
		answer(429, {
			action: "wait",
			code: "rate_limit.exceeded",
			detail: "Too many requests. Try again later.",
			params: {},
		});
		renderPage("explore", "mode", { is_get_reply_enabled: true });
		await press();
		await waitFor(() => expect(status()).toBe("limit"));
		expect(
			screen.getByTestId("portal-try-button").hasAttribute("disabled"),
		).toBe(true);
		expect((lastMessage.current as PreviewMessage).explore?.source).toBe(
			"example",
		);
	});

	it("says when a try failed, and tries again", async () => {
		const fetch = answer(502, {
			action: "retry",
			code: "portal.try_failed",
			detail: "The try did not work.",
			params: {},
		});
		renderPage("explore", "mode", { is_get_reply_enabled: true });
		await press();
		await waitFor(() => expect(status()).toBe("failed"));
		await waitFor(() =>
			expect(screen.getByTestId("portal-try-status").textContent).toBe(
				"The try did not work. Try again.",
			),
		);
		expect(screen.getByTestId("portal-try-button").textContent).toBe(
			"Try again",
		);
		answer(200, result("explore", "summarize"));
		await press();
		expect(status()).toBe("result");
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("is not there for observers, or on other pages", () => {
		role.current = "observer";
		renderPage("explore", "mode", { is_get_reply_enabled: true });
		expect(screen.queryByTestId("portal-try")).toBeNull();
		cleanup();
		role.current = "owner";
		renderPage("welcome", "title");
		expect(screen.queryByTestId("portal-try")).toBeNull();
	});
});

it("previews the original text and custom prompt, writing only on explicit upgrade", async () => {
	renderPage("explore", "description", {
		default_conversation_description:
			"Welcome.\n1. What do you need?\n2. What do you need?",
		get_reply_mode: null,
		get_reply_prompt: "Ask about the last mile.",
		is_card_portal_enabled: false,
		is_get_reply_enabled: true,
	});
	expect(screen.queryByTestId("portal-editor-talk-card-add")).toBeNull();
	fireEvent.click(screen.getByTestId("portal-upgrade-review"));
	expect(await screen.findAllByText("What do you need?")).toHaveLength(2);
	expect(screen.getByRole("dialog").textContent).toContain(
		"Ask about the last mile.",
	);
	expect(screen.getByText("Your custom prompt stays active.")).toBeTruthy();
	expect(updateMutateAsync).not.toHaveBeenCalled();
	fireEvent.click(screen.getByTestId("portal-upgrade-confirm"));
	expect(updateMutateAsync).toHaveBeenCalledWith(
		{ id: "p1", payload: { is_card_portal_enabled: true } },
		expect.anything(),
	);
});

it("observers can inspect the upgrade without switching the project", async () => {
	role.current = "observer";
	renderPage("welcome", "language", { is_card_portal_enabled: false });
	fireEvent.click(screen.getByTestId("portal-upgrade-review"));
	expect(await screen.findByText("Review the new portal")).toBeTruthy();
	expect(screen.queryByTestId("portal-upgrade-confirm")).toBeNull();
	expect(updateMutateAsync).not.toHaveBeenCalled();
});

const addExploreStep = () => {
	fireEvent.click(screen.getByTestId("portal-editor-add-step"));
	fireEvent.click(screen.getByTestId("portal-editor-explore-add"));
};

it("can move Explore between host cards without rewriting the guide or the custom prompt", async () => {
	vi.useFakeTimers();
	renderPage("explore", "description", {
		default_conversation_description: "1. Where are you?\n2. Who is with you?",
		get_reply_mode: null,
		get_reply_prompt: "Use our terms.",
		is_get_reply_enabled: true,
	});
	fireEvent.click(screen.getByTestId("portal-editor-talk-card-up-2"));
	expect(screen.getByTestId("portal-editor-explore-step-1")).toBeTruthy();
	addExploreStep();
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(updateMutateAsync).toHaveBeenCalledTimes(1);
	const { payload } = (
		updateMutateAsync.mock.calls[0] as unknown as [
			{ payload: Partial<Project> },
		]
	)[0];
	expect(payload).toMatchObject({
		explore_card_positions: [1, 2],
		portal_card_settings: {
			explore: [
				{
					crossPollination: true,
					mode: "custom",
					prompt: "Use our terms.",
					rounds: 1,
				},
				{
					crossPollination: false,
					mode: "custom",
					prompt: expect.stringContaining("one open question"),
					rounds: 1,
				},
			],
		},
	});
	expect(JSON.stringify(lastMessage.current)).not.toContain("Use our terms.");
	expect(payload).not.toHaveProperty("default_conversation_description");
	expect(payload).not.toHaveProperty("get_reply_mode");
	expect(payload).not.toHaveProperty("get_reply_prompt");
	expect(
		(lastMessage.current as PreviewMessage).project.explore_card_positions,
	).toEqual([1, 2]);
});

it("edits two different Explore cards and keeps the selected one in the phone when reordered", async () => {
	vi.useFakeTimers();
	renderPage("explore", "description", { is_verify_enabled: true });
	const add = addExploreStep;
	const step = (index: number) =>
		within(screen.getByTestId(`portal-editor-explore-step-${index}`));
	add();

	fireEvent.change(step(1).getByTestId("portal-editor-reply-prompt-textarea"), {
		target: { value: "Look for an overlooked alternative." },
	});
	fireEvent.click(
		step(1).getByTestId("portal-editor-cross-pollination-switch"),
	);
	fireEvent.change(step(1).getByTestId("portal-editor-rounds"), {
		target: { value: "3" },
	});
	add();
	fireEvent.click(step(2).getByTestId("portal-editor-suggest-brainstorm"));
	fireEvent.change(step(2).getByTestId("portal-editor-rounds"), {
		target: { value: "time" },
	});
	const deadline = "2099-12-17T17:30";
	fireEvent.change(step(2).getByTestId("portal-editor-ends-at"), {
		target: { value: deadline },
	});
	const preview = () => lastMessage.current as PreviewMessage;
	const before = preview().project.portal_card_plan?.explore;
	expect(before).toMatchObject([
		{ endsAt: null, rounds: 3 },
		{ endsAt: new Date(deadline).toISOString(), rounds: 1 },
	]);
	expect(preview().cardStep).toBe(3);
	fireEvent.click(screen.getByTestId("portal-editor-talk-card-up-2"));
	expect(preview().cardStep).toBe(2);
	expect(preview().project.portal_card_plan?.explore).toEqual([
		before?.[1],
		before?.[0],
	]);
	expect(JSON.stringify(preview())).not.toContain("overlooked alternative");
	expect(JSON.stringify(preview())).not.toContain("crossPollination");
	expect(
		step(2).getByTestId("portal-editor-reply-prompt-textarea"),
	).toHaveProperty("value", "Look for an overlooked alternative.");
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(updateMutateAsync).toHaveBeenCalledTimes(1);
	expect(updateMutateAsync).toHaveBeenCalledWith({
		id: "p1",
		payload: expect.objectContaining({
			portal_card_settings: {
				explore: [
					expect.objectContaining({
						crossPollination: false,
						endsAt: new Date(deadline).toISOString(),
						id: before?.[1].id,
						mode: "custom",
						prompt: expect.stringContaining("what if"),
					}),
					expect.objectContaining({
						crossPollination: true,
						id: before?.[0].id,
						mode: "custom",
						prompt: "Look for an overlooked alternative.",
						rounds: 3,
					}),
				],
				hostImages: [],
			},
		}),
	});
});

it("adds and removes the last Explore step without leaving generation enabled", async () => {
	vi.useFakeTimers();
	renderPage("explore", "description");
	addExploreStep();
	expect(
		(lastMessage.current as PreviewMessage).project.is_get_reply_enabled,
	).toBe(true);
	fireEvent.click(screen.getByTestId("portal-editor-talk-card-remove-1"));
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(
		(lastMessage.current as PreviewMessage).project.is_get_reply_enabled,
	).toBe(false);
	expect(screen.queryByTestId("portal-editor-explore-step-1")).toBeNull();
});

it("keeps a guide intact until the host chooses which lines start new cards", async () => {
	const source =
		"Read together.\n\n1. Name one place.\n\n2. Describe it.\n\n3. Describe it.";
	renderPage("explore", "description", {
		default_conversation_description: source,
		explore_card_positions: [1],
		is_get_reply_enabled: true,
	});
	const split = () =>
		fireEvent.click(screen.getByTestId("portal-editor-split-card"));
	const select = (index: number) =>
		fireEvent.click(screen.getByTestId(`portal-editor-split-line-${index}`));
	split();
	await screen.findByTestId("portal-editor-split-confirm");
	expect(
		(screen.getByTestId("portal-editor-split-confirm") as HTMLButtonElement)
			.disabled,
	).toBe(true);
	select(1);
	fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
	expect(
		(
			screen.getByTestId(
				"portal-editor-talk-card-input-0",
			) as HTMLTextAreaElement
		).value,
	).toBe(source);
	expect(updateMutateAsync).not.toHaveBeenCalled();
	split();
	await screen.findByTestId("portal-editor-split-confirm");
	vi.useFakeTimers();
	select(3);
	select(1);
	fireEvent.click(screen.getByTestId("portal-editor-split-confirm"));
	expect(screen.getByTestId("portal-editor-explore-step-3")).toBeTruthy();
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(updateMutateAsync).toHaveBeenCalledTimes(1);
	const { payload } = (
		updateMutateAsync.mock.calls[0] as unknown as [
			{ payload: Partial<Project> },
		]
	)[0];
	expect(payload.default_conversation_description).toBe(
		"Read together.\n\n---\n\n1. Name one place.\n\n2. Describe it.\n\n---\n\n3. Describe it.",
	);
	expect(payload.explore_card_positions).toEqual([3]);
	expect(payload).not.toHaveProperty("get_reply_prompt");
});

it("offers breaks on indented list items and keeps the remaining lines together", async () => {
	const source =
		"Read together.\r\n\u00a0 - Choose a place.\r\n    Give a reason.\r\n   \r\n\t- Name a second place.\r\n\r\n---";
	renderPage("explore", "description", {
		default_conversation_description: source,
	});
	fireEvent.click(screen.getByTestId("portal-editor-split-card"));
	const last = await screen.findByTestId("portal-editor-split-line-3");
	expect(screen.queryByTestId("portal-editor-split-line-4")).toBeNull();
	fireEvent.click(last);
	fireEvent.click(screen.getByTestId("portal-editor-split-line-1"));
	fireEvent.click(screen.getByTestId("portal-editor-split-confirm"));
	const field = (i: number) =>
		(
			screen.getByTestId(
				`portal-editor-talk-card-input-${i}`,
			) as HTMLTextAreaElement
		).value;
	expect([field(0), field(1), field(2)]).toEqual([
		"Read together.",
		"- Choose a place.\n    Give a reason.",
		"- Name a second place.",
	]);
});

it("limits new breaks to the available host cards, leaving imported text in place", async () => {
	const source = [
		"A\nB\nC",
		...Array.from({ length: 10 }, (_, i) => `Card ${i}`),
	].join("\n---\n");
	renderPage("explore", "description", {
		default_conversation_description: source,
	});
	fireEvent.click(screen.getByTestId("portal-editor-split-card"));
	const first = (await screen.findByTestId(
		"portal-editor-split-line-1",
	)) as HTMLInputElement;
	const second = screen.getByTestId(
		"portal-editor-split-line-2",
	) as HTMLInputElement;
	fireEvent.click(first);
	expect(second.disabled).toBe(true);
	fireEvent.click(first);
	expect(second.disabled).toBe(false);
	fireEvent.click(second);
	fireEvent.click(screen.getByTestId("portal-editor-split-confirm"));
	expect(screen.queryByTestId("portal-editor-split-card")).toBeNull();
	expect(
		(
			screen.getByTestId(
				"portal-editor-talk-card-input-0",
			) as HTMLTextAreaElement
		).value,
	).toBe("A\nB");
});

it("queues a second move until the first is confirmed, even when it restores the initial order", async () => {
	vi.useFakeTimers();
	let finish!: () => void;
	updateMutateAsync.mockImplementationOnce(
		() =>
			new Promise<Record<string, never>>((resolve) => {
				finish = () => resolve({});
			}),
	);
	renderPage("explore", "description", {
		default_conversation_description: "A question for the group?",
		explore_card_positions: [1],
		is_get_reply_cross_pollination_enabled: false,
		is_get_reply_enabled: true,
	});
	const advance = async () =>
		act(async () => {
			await vi.advanceTimersByTimeAsync(1500);
		});
	fireEvent.click(screen.getByTestId("portal-editor-talk-card-up-1"));
	await advance();
	expect(updateMutateAsync).toHaveBeenNthCalledWith(1, {
		id: "p1",
		payload: { explore_card_positions: [0] },
	});
	fireEvent.click(screen.getByTestId("portal-editor-talk-card-down-0"));
	await advance();
	expect(updateMutateAsync).toHaveBeenCalledTimes(1);
	await act(async () => {
		finish();
	});
	expect(updateMutateAsync).toHaveBeenNthCalledWith(2, {
		id: "p1",
		payload: { explore_card_positions: [1] },
	});
});

it("leaves all Explore settings alone when changes are undone before autosave", async () => {
	vi.useFakeTimers();
	renderPage("explore", "description");
	addExploreStep();
	fireEvent.click(screen.getByTestId("portal-editor-talk-card-remove-1"));
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(updateMutateAsync).not.toHaveBeenCalled();
});

it("leaves a host’s unsorted topics and reminder alone when changing the receipt title", async () => {
	vi.useFakeTimers();
	renderPage(
		"verify",
		"title",
		{ is_verify_enabled: true, is_verify_on_finish_enabled: true },
		{
			available_topics: [topic("heard", "Heard"), topic("actions", "Actions")],
			selected_topics: ["heard", "actions"],
		},
	);
	fireEvent.click(screen.getByTestId("portal-editor-receipt-title-switch"));
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(updateMutateAsync).toHaveBeenCalledTimes(1);
	expect(updateMutateAsync).toHaveBeenCalledWith({
		id: "p1",
		payload: {
			receipt_template: expect.objectContaining({
				title: expect.objectContaining({ on: false }),
			}),
		},
	});
});

it("persists an explicit change to the original portal’s topics without creating a receipt template", async () => {
	vi.useFakeTimers();
	renderPage(
		"verify",
		"topics",
		{ is_card_portal_enabled: false, is_verify_enabled: true },
		{
			available_topics: [topic("heard", "Heard"), topic("actions", "Actions")],
			selected_topics: ["heard"],
		},
	);
	fireEvent.click(screen.getByTestId("portal-editor-verify-topic-actions"));
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(updateMutateAsync).toHaveBeenCalledWith({
		id: "p1",
		payload: { selected_verification_key_list: "actions,heard" },
	});
});

describe("Playlist", () => {
	const open = (name: string) =>
		fireEvent.click(
			within(screen.getByTestId(`portal-editor-journey-${name}`)).getAllByRole(
				"button",
			)[0],
		);
	const save = async () => {
		await act(async () => {
			await vi.advanceTimersByTimeAsync(2000);
		});
		return (
			updateMutateAsync.mock.lastCall as unknown as [
				{ payload: Partial<Project> },
			]
		)[0].payload;
	};
	it("draws Explore and Verify as plain steps, without the Generated teal", () => {
		const { container } = renderPage("explore", "mode", {
			is_get_reply_enabled: true,
			is_verify_enabled: true,
		});
		expect(container.querySelector('[data-kind="explore"]')).toBeTruthy();
		expect(container.querySelector('[data-kind="verify"]')).toBeTruthy();
		expect(container.querySelector("[data-model-label]")).toBeNull();
	});
	it("keeps a disabled map out of the preview without editing the project", () => {
		renderPage("explore", "description");
		expect(screen.getByRole("heading", { name: "Playlist" })).toBeTruthy();
		expect(screen.queryByTestId("portal-question-feedback")).toBeNull();
		open("map");
		expect((lastMessage.current as PreviewMessage).screen).toBe("receipt");
		expect(updateMutateAsync).not.toHaveBeenCalled();
	});
	it("keeps an upgraded map private until the host includes other conversations", () => {
		renderPage("explore", "description", {
			is_get_reply_cross_pollination_enabled: true,
			is_receipt_map_shared: null,
			is_verify_enabled: true,
			portal_card_settings: {
				explore: [],
				hostImages: [],
				journey: { map: true, order: [], receipt: true },
			},
			receipt_template: {
				...DEFAULT_RECEIPT_TEMPLATE,
				popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
			},
		});
		open("map");
		const scope = screen.getByTestId("portal-editor-map-scope-switch");
		const preview = () => (lastMessage.current as PreviewMessage).project;
		expect(preview().is_receipt_map_shared).toBe(false);
		expect(updateMutateAsync).not.toHaveBeenCalled();
		fireEvent.click(scope);
		expect(preview().is_receipt_map_shared).toBe(true);
	});
	it("follows the map switch independently of the choice to include other participants", () => {
		renderPage("explore", "description", {
			is_receipt_map_shared: true,
			is_verify_enabled: true,
			portal_card_settings: {
				explore: [],
				hostImages: [],
				journey: { map: true, order: [], receipt: true },
			},
			receipt_template: {
				...DEFAULT_RECEIPT_TEMPLATE,
				popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
			},
		});
		const preview = () => lastMessage.current as PreviewMessage;
		open("map");
		expect(preview().screen).toBe("map");
		fireEvent.click(screen.getByTestId("portal-editor-map-scope-switch"));
		expect(preview().project.is_receipt_map_shared).toBe(false);
		expect(preview().screen).toBe("map");
		const toggle = screen.getByRole("switch", { name: "Map" });
		fireEvent.click(toggle);
		expect(preview().screen).toBe("receipt");
		expect(preview().project.portal_card_plan?.journey?.map).toBe(false);
		fireEvent.click(toggle);
		expect(preview().screen).toBe("map");
		expect(preview().project.is_receipt_map_shared).toBe(false);
	});

	it("saves the thank-you text and actions on the receipt without changing the review template", async () => {
		vi.useFakeTimers();
		renderPage("explore", "description", { is_verify_enabled: true });
		open("receipt");
		expect(screen.queryByTestId("portal-editor-journey-finish")).toBeNull();
		expect(screen.queryByText("Show approved cards")).toBeNull();
		const subtitle = screen.getByTestId(
			"portal-editor-receipt-subtitle",
		) as HTMLTextAreaElement;
		expect(subtitle.value).toBe("Thanks");
		fireEvent.change(screen.getByTestId("portal-editor-receipt-heading"), {
			target: { value: "Thank you, neighbours" },
		});
		fireEvent.change(subtitle, { target: { value: "We saved your ideas." } });
		fireEvent.click(screen.getByLabelText("Record another"));
		fireEvent.click(screen.getByRole("switch", { name: /Session QR/ }));
		const payload = await save();
		expect(payload.receipt_template).toBeUndefined();
		const journey = {
			receipt: true,
			recordAnother: false,
			sessionQr: false,
			thankYouSubtitle: "We saved your ideas.",
			thankYouTitle: "Thank you, neighbours",
		};
		expect(payload.portal_card_settings?.journey).toMatchObject(journey);
		expect(
			parsePreviewMessage(lastMessage.current)?.project.portal_card_plan
				?.journey,
		).toMatchObject(journey);
	});
	it("keeps the summary focus, prompt and selected popcorn types on the same form", async () => {
		vi.useFakeTimers();
		renderPage(
			"explore",
			"description",
			{
				is_verify_enabled: true,
				receipt_template: {
					...DEFAULT_RECEIPT_TEMPLATE,
					popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
				},
			},
			{
				available_topics: [
					topic("agreements", "Agreements"),
					topic("actions", "Actions"),
				],
				selected_topics: ["agreements"],
			},
		);
		open("verify");
		const show = (label: string) =>
			fireEvent.click(screen.getByRole("button", { name: label }));
		show("Summary");
		fireEvent.click(screen.getByTestId("portal-editor-verify-topic-actions"));
		show("Title");
		fireEvent.change(screen.getByTestId("portal-editor-receipt-title-prompt"), {
			target: { value: "Use street names." },
		});
		show("Popcorns");
		fireEvent.click(screen.getByTestId("portal-editor-receipt-kind-decision"));
		const payload = await save();
		expect(payload.selected_verification_key_list).toContain("actions");
		expect(payload.receipt_template).toMatchObject({
			popcorns: { kinds: RECEIPT_KINDS.filter((k) => k !== "decision") },
			title: { prompt: "Use street names." },
		});
		expect((lastMessage.current as PreviewMessage).highlight).toBe(
			"verify-moments",
		);
	});
	it("links the answer to Verify directly from the host toolbar", () => {
		renderPage("explore", "description");
		const seal = () =>
			screen.getByRole("button", { name: "Verify this answer" });
		expect(seal().getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(seal());
		expect(seal().getAttribute("aria-pressed")).toBe("true");
		const plan = (lastMessage.current as PreviewMessage).project;
		expect(plan.is_verify_enabled).toBe(true);
		expect(plan.portal_card_plan?.hosts?.[0]?.verify).toBe("points");
		expect(screen.queryByRole("radio", { name: /Short answer/ })).toBeNull();
		fireEvent.click(seal());
		expect(seal().getAttribute("aria-pressed")).toBe("false");
	});
});
