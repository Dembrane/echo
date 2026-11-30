import { i18n } from "@lingui/core";
import { beforeAll, expect, it } from "vitest";
import { aiEventLines } from "./AiProviderSection";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

it("says on the timeline what an account change was, per job", () => {
	const detail = (before: object, after: object) => ({
		detail: { after, before },
		type: "ai_providers.changed",
	});
	const scaleway = {
		defaults: { analysis: "scaleway", transcription: "scaleway" },
		enabled: { analysis: ["scaleway"], transcription: ["scaleway"] },
	};
	expect(
		aiEventLines(
			detail(scaleway, {
				...scaleway,
				enabled: {
					analysis: ["scaleway", "google"],
					transcription: ["scaleway"],
				},
			}),
		),
	).toEqual(["Google Vertex AI enabled for Analysis"]);
	expect(
		aiEventLines(
			detail(
				{
					defaults: { analysis: "google", transcription: "scaleway" },
					enabled: {
						analysis: ["scaleway", "google"],
						transcription: ["scaleway", "google"],
					},
				},
				scaleway,
			),
		),
	).toEqual([
		"Google Vertex AI removed from Transcription",
		"Google Vertex AI removed from Analysis",
		"Scaleway is now the default for Analysis",
	]);
});

it("says on the timeline which project moved, and for which job", () => {
	const at = (after: string | null, project_name?: string) =>
		aiEventLines({
			detail: { after, before: null, job: "transcription", project_name },
			type: "project.ai_provider.changed",
		});
	expect(at("google", "Example town")).toEqual([
		"Project Example town moved to Google Vertex AI for Transcription",
	]);
	expect(at(null, "Example town")).toEqual([
		"Project Example town back on the account default for Transcription",
	]);
	expect(at("google")).toEqual([
		"A project moved to Google Vertex AI for Transcription",
	]);
});
