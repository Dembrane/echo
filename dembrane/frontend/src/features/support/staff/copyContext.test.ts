// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { beforeAll, expect, it } from "vitest";
import { staffMessage, staffTicket } from "../testing";
import { ticketContext } from "./copyContext";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

const WS = "/w/0199a1bd-0000-7000-8000-0000000000d1";
const at = (m: number) => `2026-11-24T10:${String(m).padStart(2, "0")}:00.000Z`;
const doc = (over = {}) =>
	ticketContext({
		attachment: (url) => `https://dash.test${url}`,
		link: "https://dash.test/en-US/staff/support/t1",
		ticket: staffTicket({
			assignee_name: "Anne",
			category: "problem",
			client: {
				browser: "Chrome 149 on Linux",
				locale: "nl-NL",
				viewport: "1440x900",
			},
			messages: [
				staffMessage({
					attachments: [
						{
							content_type: "image/png",
							filename: "name.png",
							id: 1,
							size: 3,
							url: "/api/v2/support/attachments/1",
						},
					],
					body: "Export fails",
				}),
				staffMessage({
					author_name: "Support QA",
					body: "Their SSO is off.",
					from: "dembrane",
					id: "m2",
					visibility: "internal_note",
				}),
			],
			org_name: "Acme",
			page_context: "On the Report page",
			trail: {
				errors: [
					{ at: at(3), code: "export.failed", path: `${WS}/portal?tab=3` },
				],
				pages: Array.from({ length: 6 }, (_, i) => ({
					at: at(i),
					crumbs: [
						{
							kind: "page" as const,
							name: "Portal settings",
							path: `${WS}/portal`,
						},
					],
					path: `${WS}/portal?tab=${i}`,
				})),
			},
			...over,
		}),
		when: (iso) => iso.slice(11, 16),
	});

it("starts with the ticket line and keeps the four sections in order", () => {
	const text = doc();
	expect(text.split("\n")[0]).toBe("# Ticket #12: Upload stuck");
	const at = (h: string) => text.indexOf(h);
	const heads = ["## Customer", "## Conversation", "## Context"].map(at);
	expect(heads.every((i) => i > 0)).toBe(true);
	expect([...heads].sort((a, b) => a - b)).toEqual(heads);
	expect(text).toContain("- Assignee: Anne");
	expect(text).toContain("- Link: https://dash.test/en-US/staff/support/t1");
	expect(text).toContain("- Email: ada@testdorp.example");
});

it("keeps notes private, links public images and lists no other tickets", () => {
	const lines = doc().split("\n");
	expect(lines.join("\n")).not.toContain("Their SSO is off.");
	expect(lines.join("\n")).not.toContain("Support QA");
	expect(lines).toContain("Export fails");
	expect(lines).toContain(
		"[name.png](https://dash.test/api/v2/support/attachments/1)",
	);
	expect(lines.join("\n")).not.toContain("## Other tickets");
});

it("collapses the trail, keeps its error under the run, and lists the browser facts", () => {
	const text = doc();
	expect(text).toContain("  - Portal settings ×6, first at 10:00");
	expect(text).toContain("    - Error export.failed at 10:03");
	expect(text).toContain("- Browser: Chrome 149 on Linux");
	expect(text).toContain("- Assistant's note: On the Report page");
});

it("an internal ticket has no customer", () => {
	const text = doc({ org_id: null, scope: "internal" });
	expect(text).toContain("Internal ticket, no customer sees it.");
	expect(text).not.toContain("- Email:");
});
