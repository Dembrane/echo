import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import type { AgenticRunEvent } from "@/lib/api";

import {
	extractTopLevelToolActivity,
	parseInsightNote,
	type ToolActivity,
} from "./agenticToolActivity";

const baseActivity = (overrides: Partial<ToolActivity> = {}): ToolActivity => ({
	endSeq: 2,
	headline: "Noting this for the dembrane team",
	id: "tool-noteInsight-call-1",
	link: null,
	rawError: null,
	rawInput: null,
	rawOutput: null,
	sortSeq: 2,
	startSeq: 1,
	status: "completed",
	timestamp: "2026-07-09T00:00:00Z",
	toolName: "noteInsight",
	...overrides,
});

const insightOutput = (kind = "wish") =>
	JSON.stringify({
		agent_insight_id: "insight-1",
		content: "The host wants chat to open a specific dashboard tab.",
		insight_kind: kind,
		recorded: true,
		suggested_capability: "Dashboard navigation with internal tab links.",
		type: "agent_insight_note",
		visible_to_user: true,
	});

describe("parseInsightNote", () => {
	it("parses a noteInsight tool output into a structured note", () => {
		const note = parseInsightNote(baseActivity({ rawOutput: insightOutput() }));
		expect(note).toEqual({
			content: "The host wants chat to open a specific dashboard tab.",
			insightId: "insight-1",
			kind: "wish",
			mode: "noted",
			reason: null,
			suggestedCapability: "Dashboard navigation with internal tab links.",
		});
	});

	it("still renders the card for the legacy recordInsight tool name", () => {
		const note = parseInsightNote(
			baseActivity({
				rawOutput: insightOutput("friction"),
				toolName: "recordInsight",
			}),
		);
		expect(note?.kind).toBe("friction");
		expect(note?.content).toBe(
			"The host wants chat to open a specific dashboard tab.",
		);
	});

	it("defaults a legacy payload without a mode to 'noted'", () => {
		const rawOutput = JSON.stringify({
			agent_insight_id: "insight-7",
			content: "The host wished tags were editable from chat.",
			insight_kind: "wish",
			type: "agent_insight_note",
		});
		const note = parseInsightNote(baseActivity({ rawOutput }));
		expect(note?.mode).toBe("noted");
		expect(note?.insightId).toBe("insight-7");
		expect(note?.reason).toBeNull();
	});

	it("parses an editInsight output as an amended note with mode 'edited'", () => {
		const rawOutput = JSON.stringify({
			agent_insight_id: "insight-1",
			content: "The host needs bulk tag editing from chat.",
			insight_kind: "capability_gap",
			mode: "edited",
			recorded: true,
			type: "agent_insight_note",
			visible_to_user: true,
		});
		const note = parseInsightNote(
			baseActivity({ rawOutput, toolName: "editInsight" }),
		);
		expect(note?.mode).toBe("edited");
		expect(note?.insightId).toBe("insight-1");
		expect(note?.content).toBe("The host needs bulk tag editing from chat.");
	});

	it("parses a retractInsight output as a muted note with reason", () => {
		const rawOutput = JSON.stringify({
			agent_insight_id: "insight-9",
			content: "The host wanted bulk tag edit.",
			insight_kind: "friction",
			mode: "retracted",
			reason: "The host said this is not a real gap.",
			status: "retracted",
			type: "agent_insight_note",
			visible_to_user: true,
		});
		const note = parseInsightNote(
			baseActivity({ rawOutput, toolName: "retractInsight" }),
		);
		expect(note?.mode).toBe("retracted");
		expect(note?.reason).toBe("The host said this is not a real gap.");
		expect(note?.insightId).toBe("insight-9");
	});

	it("returns null for an unrelated tool", () => {
		expect(
			parseInsightNote(
				baseActivity({ rawOutput: insightOutput(), toolName: "navigateTo" }),
			),
		).toBeNull();
	});

	it("returns null when the kind is not a known insight kind", () => {
		expect(
			parseInsightNote(baseActivity({ rawOutput: insightOutput("nonsense") })),
		).toBeNull();
	});

	it("returns null and never throws on a malformed payload", () => {
		expect(
			parseInsightNote(baseActivity({ rawOutput: "{not json" })),
		).toBeNull();
	});

	it("returns null while the note is still running", () => {
		expect(
			parseInsightNote(
				baseActivity({ rawOutput: insightOutput(), status: "running" }),
			),
		).toBeNull();
	});

	it("treats a blank suggested capability as absent", () => {
		const rawOutput = JSON.stringify({
			content: "The host wishes tags were editable from chat.",
			insight_kind: "wish",
			suggested_capability: "   ",
			type: "agent_insight_note",
		});
		const note = parseInsightNote(baseActivity({ rawOutput }));
		expect(note?.suggestedCapability).toBeNull();
	});
});

describe("extractTopLevelToolActivity", () => {
	// buildHeadline goes through Lingui, which needs an active locale.
	beforeAll(() => {
		i18n.load("en", {});
		i18n.activate("en");
	});

	const toolEvent = (
		seq: number,
		phase: "end" | "start",
		toolName: string,
	): AgenticRunEvent => ({
		event_type: phase === "start" ? "on_tool_start" : "on_tool_end",
		id: seq,
		payload: { name: toolName, run_id: `call-${toolName}` },
		project_agentic_run_id: "run-1",
		seq,
		timestamp: "2026-07-09T00:00:00Z",
	});

	const supportEnd = (seq: number, result: Record<string, unknown>) => ({
		...toolEvent(seq, "end", "reachOutToDembraneSupport"),
		payload: {
			data: { output: { kwargs: { content: JSON.stringify(result) } } },
			name: "reachOutToDembraneSupport",
			run_id: "call-reachOutToDembraneSupport",
		},
	});

	it("retains complete view references beyond the text preview limit and rejects an invalid index", () => {
		const refs = Array.from({ length: 3000 }, (_, i) => ({
			id: String(i).padStart(12, "p"),
			revision: String(i).padStart(20, "r"),
		}));
		const read = (indices: number[]) =>
			extractTopLevelToolActivity([
				toolEvent(1, "start", "proposeReport"),
				{
					...toolEvent(2, "end", "proposeReport"),
					payload: {
						data: {
							output: {
								kwargs: {
									content: JSON.stringify({
										project_id: "demo",
										refs,
										type: "map_report_proposal",
										views: [
											{
												body: null,
												entity: "points",
												indices,
												layout: "timeline",
												title: "When did things change?",
											},
										],
										visible_to_user: true,
									}),
								},
							},
						},
						name: "proposeReport",
						run_id: "call-proposeReport",
					},
				},
			])[0];
		const indices = refs.map((_, i) => i);
		const activity = read(indices);
		expect(activity.rawOutput).toBeNull();
		expect(activity.report?.steps[0].ids).toEqual(refs.map((r) => r.id));
		expect(activity.report?.steps[0].selectedId).toBeNull();
		expect(read([...indices.slice(1), 3000]).report).toBeUndefined();
		expect(read([...indices.slice(1), 1]).report).toBeUndefined();
		expect(read([1, 2]).report).toBeUndefined();
	});

	it("names the ticket a logged support request became and links to it", () => {
		const [logged] = extractTopLevelToolActivity([
			toolEvent(1, "start", "reachOutToDembraneSupport"),
			supportEnd(2, {
				sent: true,
				ticket_number: 12,
				ticket_url: "/support/0199a1bd-0000-7000-8000-0000000000a1",
			}),
		]);
		expect(logged?.headline).toBe("Logged as ticket #12");
		expect(logged?.link).toBe("/support/0199a1bd-0000-7000-8000-0000000000a1");
	});

	it("keeps the plain line when no ticket came back or the link leaves Support", () => {
		for (const result of [
			{ error: "down", sent: false },
			{ sent: true, ticket_number: 12, ticket_url: "https://evil.example/x" },
		]) {
			const [step] = extractTopLevelToolActivity([
				toolEvent(1, "start", "reachOutToDembraneSupport"),
				supportEnd(2, result),
			]);
			expect(step?.headline).toBe("Logging this with the dembrane team");
			expect(step?.link).toBeNull();
		}
	});

	it("hides sendProgressUpdate steps; its output is already a chat message", () => {
		const activities = extractTopLevelToolActivity([
			toolEvent(1, "start", "listProjectConversations"),
			toolEvent(2, "end", "listProjectConversations"),
			toolEvent(3, "start", "sendProgressUpdate"),
			toolEvent(4, "end", "sendProgressUpdate"),
		]);

		expect(activities).toHaveLength(1);
		expect(activities[0]?.toolName).toBe("listProjectConversations");
	});
});
