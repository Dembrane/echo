import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import {
	hostCardsOf,
	type PortalCardSettings,
	talkSteps,
} from "@/lib/talkCards";
import { portalDefaults } from "../portalForm";
import {
	cardFields,
	cardImageDelta,
	editorRows,
	exploreRow,
	hostRow,
} from "./cardRows";

const legacy = portalDefaults({
	default_conversation_description:
		"Take your time.\r\n1. What works well?\r\n2. What needs to change?\r\n",
	get_reply_mode: "custom",
	get_reply_prompt: "Use the group's language.",
	id: "p1",
	is_get_reply_cross_pollination_enabled: true,
	is_get_reply_enabled: true,
	language: "en",
} as Project);
const image = () => ({
	alt: "A night bus at the station",
	data: "data:image/jpeg;base64,QQ==",
	id: crypto.randomUUID(),
});

describe("the saved card order", () => {
	beforeAll(() => {
		i18n.load("en-US", {});
		i18n.activate("en-US");
	});

	it("keeps answers tied to the same question through moves, images and deletion", () => {
		const question = hostRow("What needs to change?");
		const details = hostRow("How did you get here?");
		const first = {
			...question,
			host: {
				id: question.id,
				index: 0,
				kind: "question" as const,
				verify: "points" as const,
			},
		};
		const second = {
			...details,
			host: {
				fields: [{ key: "mode", label: "Mode" }],
				id: details.id,
				index: 1,
				kind: "demographics" as const,
				verify: "fields" as const,
			},
		};
		const journey = {
			map: false,
			order: ["title", question.id, details.id, "summary"],
			receipt: true,
		};
		const fields = cardFields(
			[second, hostRow("", image()), first],
			legacy,
			journey,
		);
		const updated = { ...legacy, ...fields };
		const rows = editorRows(updated);
		expect(rows.map((r) => r.host?.id)).toEqual([
			details.id,
			undefined,
			question.id,
		]);
		expect(rows[2].host?.index).toBe(2);
		expect(fields.portal_card_settings?.journey).toEqual(journey);
		expect(
			cardFields(rows.slice(1), updated).portal_card_settings?.journey?.order,
		).toEqual(["title", question.id, "summary"]);
	});
	it("leaves a legacy guide and its prompt intact until a setting changes", () => {
		const rows = editorRows(legacy);
		const fields = cardFields(rows, legacy);
		expect(fields.default_conversation_description).toBe(
			legacy.default_conversation_description,
		);
		expect(fields.portal_card_settings).toBeNull();
		expect(rows.at(-1)?.explore).toMatchObject({
			crossPollination: true,
			mode: "custom",
			prompt: legacy.get_reply_prompt,
		});
		const added = exploreRow(legacy, false);
		const edited = cardFields([added, ...rows], legacy);
		expect(edited.explore_card_positions).toEqual([0, 3]);
		expect(edited.portal_card_settings?.explore).toMatchObject([
			{
				crossPollination: false,
				endsAt: null,
				id: added.id,
				mode: "custom",
				prompt:
					"Ask one open question that helps the group go deeper on their last point.",
				rounds: 1,
			},
			{
				crossPollination: true,
				id: rows.at(-1)?.id,
				mode: "custom",
				prompt: legacy.get_reply_prompt,
			},
		]);
		expect(edited.default_conversation_description).toBe(
			legacy.default_conversation_description,
		);
	});
	it("restores images, standalone pictures and adjacent Explore steps in the same order", () => {
		const [first, second, third, old] = editorRows(legacy);
		const [map, photo, poster, icon] = [image(), image(), image(), image()];
		const extra = exploreRow(legacy, false);
		const rows = [
			hostRow("", map),
			first,
			{ ...second, image: photo },
			hostRow("   "),
			{ ...extra, image: poster },
			old,
			hostRow("", icon),
			third,
		];
		const fields = cardFields(rows, legacy);
		expect(fields.default_conversation_description).toBe(
			legacy.default_conversation_description,
		);
		expect(fields.explore_card_positions).toEqual([3, 3]);
		const hosts = hostCardsOf(
			fields.default_conversation_description,
			fields.portal_card_settings,
		);
		expect(hosts.map((h) => h.image)).toEqual([
			map,
			undefined,
			photo,
			icon,
			undefined,
		]);
		expect(
			talkSteps(hosts, true, fields.explore_card_positions).map((s) => s.type),
		).toEqual(["host", "host", "host", "explore", "explore", "host", "host"]);
		const restored = editorRows({ ...legacy, ...fields });
		expect(restored.map((r) => r.image)).toEqual([
			map,
			undefined,
			photo,
			poster,
			undefined,
			icon,
			undefined,
		]);
		expect(cardFields(restored, { ...legacy, ...fields })).toEqual(fields);
		expect(cardFields(restored.slice(0, 1), legacy)).toMatchObject({
			default_conversation_description: "",
			is_get_reply_enabled: false,
			portal_card_settings: {
				hostImages: [{ image: map, imageOnly: true, index: 0 }],
			},
		});
	});
	it("sends bytes only for new pictures and keeps a failed upload for retry", () => {
		const left = image();
		const right = image();
		const saved: PortalCardSettings = {
			explore: [],
			hostImages: [{ image: left, imageOnly: true, index: 0 }],
		};
		const next = cardFields(
			[
				{
					...exploreRow(legacy, false),
					image: { ...left, alt: "New description" },
				},
				hostRow("", right),
			],
			legacy,
		).portal_card_settings;
		if (!next) throw new Error("Missing card settings");
		expect(cardImageDelta(next, null)).toEqual(next);
		const delta = cardImageDelta(next, saved);
		expect(delta.explore[0].image).toEqual({
			alt: "New description",
			id: left.id,
		});
		expect(delta.hostImages[0].image).toEqual(right);
		expect(cardImageDelta(next, next).hostImages[0].image).not.toHaveProperty(
			"data",
		);
		expect(next.explore[0].image?.data).toBe(left.data);
	});
});
