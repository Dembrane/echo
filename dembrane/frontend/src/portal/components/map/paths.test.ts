import { describe, expect, it, vi } from "vitest";
import { ADMIN_BASE_URL, PARTICIPANT_BASE_URL } from "@/config";
import { stripFromUrl } from "@/lib/stripShareToken";
import { mapPath, startProjectUrl } from "./paths";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const PROJECT = "0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c";
const TOKEN = `r1.${"A1b2-C3d4_".repeat(5)}xyz`;

describe("mapPath", () => {
	it("is the shared receipt route with the map view", () => {
		const url = new URL(mapPath(PROJECT, TOKEN), PARTICIPANT_BASE_URL);
		expect(url.pathname).toBe(`/${PROJECT}/receipt`);
		expect(url.searchParams.get("k")).toBe(TOKEN);
		expect(url.searchParams.get("view")).toBe("map");
	});

	it("loses its token to the analytics scrubber", () => {
		const url = new URL(
			stripFromUrl(
				`${PARTICIPANT_BASE_URL}${mapPath(PROJECT, TOKEN)}`,
			) as string,
		);
		expect(url.searchParams.has("k")).toBe(false);
		expect(url.searchParams.get("view")).toBe("map");
	});
});

describe("startProjectUrl", () => {
	it("goes to the dashboard's /start/receipt, with or without a language", () => {
		const plain = new URL(startProjectUrl(undefined, PROJECT, TOKEN));
		expect(plain.origin).toBe(new URL(ADMIN_BASE_URL).origin);
		expect(plain.pathname).toBe("/start/receipt");
		expect(plain.searchParams.get("p")).toBe(PROJECT);
		expect(plain.searchParams.get("k")).toBe(TOKEN);
		expect(new URL(startProjectUrl("nl-NL", PROJECT, TOKEN)).pathname).toBe(
			"/nl-NL/start/receipt",
		);
	});

	it("ends in /receipt, so the scrubber removes k", () => {
		for (const language of [undefined, "de-DE"]) {
			const stripped = new URL(
				stripFromUrl(startProjectUrl(language, PROJECT, TOKEN)) as string,
			);
			expect(stripped.pathname.endsWith("/receipt")).toBe(true);
			expect(stripped.searchParams.has("k")).toBe(false);
			expect(stripped.searchParams.get("p")).toBe(PROJECT);
		}
	});
});
