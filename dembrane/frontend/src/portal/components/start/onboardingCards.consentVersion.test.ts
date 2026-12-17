import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	INCOGNITO_NOTICE_VERSION,
	incognitoNotice,
} from "@/lib/incognitoNotice";
import { CONSENT_VERSION, getSystemCards } from "./onboardingCards";

const LANGS = [
	"cs-CZ",
	"de-DE",
	"en-US",
	"es-ES",
	"fr-FR",
	"it-IT",
	"nl-NL",
	"uk-UA",
];
const BASES = ["client-managed", "consent", "dembrane-events"] as const;

// The privacy card text each CONSENT_VERSION stands for. Change the wording and this
// fails: add a new CONSENT_VERSION with its hash, never edit an old entry.
const PRIVACY_CARD_HASHES: Record<string, string> = {
	"2026-11-30":
		"cd687fb51b6b27223f87295a5fed87f346afe7aa871b9a563dd0025c623ceece",
};

const privacyCardText = () =>
	JSON.stringify(
		LANGS.flatMap((lang) =>
			BASES.map((basis) => [
				lang,
				basis,
				getSystemCards(
					lang,
					"none",
					basis,
					"https://example.org/privacy",
					"Host Org",
				),
			]),
		),
	);

describe("CONSENT_VERSION", () => {
	it("records the Incognito notice independently from the host’s legal basis", () => {
		const hash = createHash("sha256")
			.update(JSON.stringify(LANGS.map(incognitoNotice)))
			.digest("hex");
		expect([INCOGNITO_NOTICE_VERSION, hash]).toEqual([
			"incognito-1",
			"e7643587de81073f05fb0523146a8c852b4e3b0470639fc1a84551340b36ce02",
		]);
	});
	it("matches the privacy card wording it was recorded for", () => {
		const hash = createHash("sha256").update(privacyCardText()).digest("hex");
		expect(
			PRIVACY_CARD_HASHES[CONSENT_VERSION],
			`Privacy card text changed (sha256 ${hash}). Bump CONSENT_VERSION and add it here.`,
		).toBe(hash);
	});
});
