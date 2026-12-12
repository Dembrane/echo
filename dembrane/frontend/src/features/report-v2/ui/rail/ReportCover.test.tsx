// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { tinyArtifact } from "../../contract/tiny.gen";
import { ReportCover } from "./ReportCover";

const generated = "This report was made using language models.";
const verified = "Key points and summaries were verified with participants.";

function reviewedReport() {
	const report = structuredClone(tinyArtifact);
	for (const c of report.conversations) c.provenance = "verified";
	return report;
}

function note(report: typeof tinyArtifact) {
	const { container } = render(<ReportCover artifact={report} />);
	return container.querySelector("p:last-child")?.textContent;
}

describe("Report cover disclosure", () => {
	beforeAll(() => {
		i18n.load("en-US", {});
		i18n.activate("en-US");
	});
	afterEach(cleanup);

	it("describes verification of the source items without implying the report was signed off", () => {
		expect(note(reviewedReport())).toBe(`${generated} ${verified}`);
	});

	it.each([false, undefined])(
		"omits approval claims for Verify setting %s even with approved items",
		(setting) => {
			const report = reviewedReport();
			report.meta.verifyEnabled = setting;
			expect(note(report)).toBe(generated);
		},
	);

	it("does not count the Verify setting, titles or missing summaries as approvals", () => {
		const report = reviewedReport();
		for (const p of report.popcorns) p.verified = false;
		for (const c of report.conversations) c.summary = null;
		expect(note(report)).toBe(generated);
	});

	it("counts only visible summaries, and distinguishes pending points from participant approvals", () => {
		const report = structuredClone(tinyArtifact);
		report.popcorns[0].verified = false;
		expect(note(report)).toBe(
			`${generated} Participants verified 7 of 8 key points and 1 of 2 summaries.`,
		);
	});

	it("names only the kind of content participants verified", () => {
		const report = reviewedReport();
		for (const c of report.conversations) c.provenance = "host";
		expect(note(report)).toBe(
			`${generated} Participants verified all 8 key points.`,
		);
		for (const p of report.popcorns) p.verified = false;
		report.conversations[0].provenance = "verified";
		expect(note(report)).toBe(
			`${generated} Participants verified 1 of 2 summaries.`,
		);
	});

	it("keeps disclosure of a generated Popcorn type summary on a word-based map", () => {
		const report = reviewedReport();
		report.meta.ai = { story: false, themes: false, views: false };
		expect(note(report)).toBe(`${generated} ${verified}`);
		report.kindSummaries = [];
		expect(note(report)).toBe(
			`This map groups similar words. People using the same words may disagree. ${verified}`,
		);
	});

	it("updates the wording when the last visible summary is withdrawn", () => {
		const report = reviewedReport();
		report.popcorns = report.popcorns.slice(0, 1);
		report.conversations = report.conversations.slice(0, 1);
		const { container, rerender } = render(<ReportCover artifact={report} />);
		expect(container.textContent).toContain(verified);
		const updated = structuredClone(report);
		updated.conversations[0].summary = null;
		rerender(<ReportCover artifact={updated} />);
		expect(container.textContent).toContain(
			"Participants verified the key point.",
		);
		expect(container.textContent).not.toContain("summaries");
	});
});
