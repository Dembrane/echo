import { describe, expect, it } from "vitest";
import { invitationPrivacy, stripInvitationLinks } from "./invitationPrivacy";

describe("invitation privacy", () => {
	const membership =
		"https://dash.test/nl/invite/accept?iss=Ann&org=Test&email=sam%40example.org&h=secret";
	const room = "https://dash.test/o/123/account/join?invite=secret";
	const signing =
		"https://dash.test/o/123/account/documents/456/sign?invite=secret";
	it.each([room, signing, membership])(
		"keeps invitation details out of automatic and explicit events (%s)",
		(url) => {
			const settings = invitationPrivacy(url);
			expect(settings.mask_personal_data_properties).toBe(true);
			expect(settings.autocapture.url_ignorelist.some((r) => r.test(url))).toBe(
				true,
			);
			const event = {
				$set: { $referrer: url },
				$set_once: { $initial_current_url: url },
				event: "document_signing_started",
				properties: {
					$current_url: url,
					$exception_list: [
						{
							stacktrace: { frames: [{ filename: url }] },
							value: `Failed at ${encodeURIComponent(url)}`,
						},
					],
					$referrer: url,
					document_id: "456",
				},
				uuid: "id",
			};
			const safe = stripInvitationLinks(event);
			expect(safe?.properties.document_id).toBe("456");
			expect(event.properties.$current_url).toBe(url);
			expect(JSON.stringify(safe)).not.toMatch(/secret|Ann|example.org/);
		},
	);
	it.each(["overview", "tasks", "documents", "members", "account/join"])(
		"keeps the room controls on %s out of automatic click capture",
		(page) => {
			const url = `https://dash.test/nl-NL/o/123/${page}?tab=open`;
			expect(
				invitationPrivacy(url).autocapture.url_ignorelist.some((re) =>
					re.test(url),
				),
			).toBe(true);
		},
	);
	it("keeps ordinary page visits and masks redirects to invitations", () => {
		const page = "https://dash.test/en/o/123/projects";
		expect(invitationPrivacy(page).mask_personal_data_properties).toBe(false);
		expect(
			invitationPrivacy(`${page}?next=${encodeURIComponent(signing)}`)
				.mask_personal_data_properties,
		).toBe(true);
		const event = {
			event: "$pageview",
			properties: { $current_url: page },
			timestamp: new Date(),
			uuid: "id",
		};
		expect(stripInvitationLinks(event)).toEqual(event);
		expect(stripInvitationLinks(null)).toBeNull();
	});
});
