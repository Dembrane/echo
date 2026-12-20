import { t } from "@lingui/core/macro";
import type { QueryClient } from "@tanstack/react-query";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import {
	api,
	apiNoAuth,
	type ReceiptChange,
	type ReceiptItemView,
	type ReceiptKind,
	type ReceiptPlanEntry,
	type ReceiptView,
	type SharedReceiptItem,
	type SharedReceiptView,
} from "@/lib/api";
import { localeForLanguage } from "@/lib/locale";
import type {
	PreviewHighlight,
	PreviewMessage,
	PreviewScreen,
} from "@/lib/portalPreview/protocol";
import { hostCardsOf } from "@/lib/talkCards";
import type { PopcornMapView } from "@/portal/components/map/types";

/** The made-up conversation every preview screen reads. */
export const PREVIEW_CONVERSATION_ID = "preview";
const RECEIPT_KEY = ["verify", "receipt", PREVIEW_CONVERSATION_ID];
/** The made-up receipt's share token: its read-only page and its map read under it. */
export const PREVIEW_SHARE_TOKEN = "preview";
const sharedKey = (projectId: string) => [
	"verify",
	"receipt-shared",
	projectId,
	PREVIEW_SHARE_TOKEN,
];
const mapKey = (projectId: string) => [
	"verify",
	"receipt-map",
	projectId,
	PREVIEW_SHARE_TOKEN,
];

/** Where a screen opens inside the preview's own router. */
export function previewEntry(
	screen: PreviewScreen,
	language: string,
	projectId: string,
): string {
	const base = `/${localeForLanguage(language)}/${projectId}`;
	const conversation = `${base}/conversation/${PREVIEW_CONVERSATION_ID}`;
	switch (screen) {
		case "landing":
		case "tutorial":
			return `${base}/start`;
		case "privacy":
			return `${base}/start/privacy`;
		case "form":
			return `${base}/start/form`;
		case "recording":
			return conversation;
		case "explore":
			return `${conversation}?echo=1`;
		case "verify-deck":
			return `${conversation}/verify`;
		case "finish":
			return `${conversation}/finish`;
		case "map":
			return `${base}/receipt?k=${PREVIEW_SHARE_TOKEN}&view=map`;
		case "receipt":
			return `${conversation}/finish?step=receipt`;
	}
}

/** An example popcorn of each kind. */
const EXAMPLE_POPCORNS: Record<
	string,
	() => { phrase: string; quote: string }
> = {
	decision: () => ({
		phrase: t`Close the street to cars on Sundays`,
		quote: t`We all agreed to try it this summer.`,
	}),
	distinction: () => ({
		phrase: t`A quiet park is not an empty park`,
		quote: t`Quiet does not mean nobody uses it.`,
	}),
	idea: () => ({
		phrase: t`A weekly market on the square`,
		quote: t`It would bring people out of their houses.`,
	}),
	need: () => ({
		phrase: t`A safe crossing near the school`,
		quote: t`We cross there every morning with the children.`,
	}),
	objection: () => ({
		phrase: t`More parking takes space from the trees`,
		quote: t`I do not want to lose the trees for cars.`,
	}),
	observation: () => ({
		phrase: t`The bus stop has no shelter`,
		quote: t`You stand in the rain for twenty minutes.`,
	}),
	practice: () => ({
		phrase: t`Neighbours share one lawnmower`,
		quote: t`We keep it in my shed and pass the key around.`,
	}),
	question: () => ({
		phrase: t`Who looks after the new park?`,
		quote: t`Nobody seems to know who to call.`,
	}),
	todo: () => ({
		phrase: t`Ask the council about the bus times`,
		quote: t`Someone should just write to them.`,
	}),
};

const examplePopcorn = (kind: ReceiptKind) => EXAMPLE_POPCORNS[kind]();

const BLOCK_OF: Partial<Record<PreviewHighlight, ReceiptItemView["block"]>> = {
	"verify-moments": "popcorn",
	"verify-summary": "summary",
	"verify-title": "title",
	"verify-who": "demographics",
};

/** The receipt's plan: the cards the host switched on, one summary the chosen topics steer. */
export function previewPlan({ project }: PreviewMessage): ReceiptPlanEntry[] {
	const r = project.receipt_template;
	const plan: ReceiptPlanEntry[] = [
		...(r.title.on ? [{ block: "title" as const, id: "title" }] : []),
		...(r.summary.on ? [{ block: "summary" as const, id: "summary" }] : []),
		...(r.demographics.on && r.demographics.fields.length
			? [{ block: "demographics" as const, id: "demographics" }]
			: []),
		...(r.popcorns.on && r.popcorns.kinds.length
			? [{ block: "popcorns" as const, id: "popcorns" }]
			: []),
	];
	const settings = project.portal_card_plan;
	for (const { host, body } of hostCardsOf(
		project.default_conversation_description,
		settings,
	)) {
		if (!host?.verify) continue;
		plan.push({
			block: host.kind === "demographics" ? "demographics" : "summary",
			id: host.id,
			label: body,
			source: host.verify,
			...(host.kind === "demographics" && { fields: host.fields }),
		});
	}
	const order = settings?.journey?.order ?? [];
	const rank = (id: string) => {
		const index = order.indexOf(id);
		return index < 0 ? order.length : index;
	};
	return plan.sort((a, b) => rank(a.id) - rank(b.id));
}

/**
 * The receipt the deck shows: the host's cards with example wording, every card already
 * on screen once, none checked. The card the open option changes comes first, so it is the
 * one on screen. On the thank-you and receipt screens every card is already checked, in deck order.
 */
export function previewReceipt(message: PreviewMessage): ReceiptView {
	const { project, verify, highlight, screen } = message;
	const checked = screen === "finish" || screen === "receipt";
	const r = project.receipt_template;
	const plan = previewPlan(message);
	const at = new Date().toISOString();
	const base = {
		decided_at: checked ? at : null,
		// Example wording is hand-written, so it carries no Generated tag.
		last_source: "manual_edit" as const,
		previous: null,
		rev: 1,
		revising_at: null,
		shown_at: at,
		status: checked ? ("approved" as const) : ("pending" as const),
	};
	const items: ReceiptItemView[] = plan.flatMap((entry): ReceiptItemView[] => {
		switch (entry.block) {
			case "title":
				return [
					{
						...base,
						block: "title",
						id: "title",
						text: t`Buses for the north`,
					},
				];
			case "summary":
				// The example or the tried result.
				return [
					{
						...base,
						block: "summary",
						id: entry.id,
						label: entry.label ?? t`Summary`,
						// A Try it result is the model's own wording.
						last_source:
							!entry.source && verify?.source === "model"
								? "ai_fast"
								: "manual_edit",
						text:
							entry.source === "points"
								? t`- Keep the last bus running past the end of the night shift.\n- Make it wait for the last train.`
								: entry.source === "answer"
									? t`We need a bus home after the night shift.`
									: (verify?.text ?? ""),
						topic_key: "",
					},
				];
			case "demographics":
				return [
					{
						...base,
						block: "demographics",
						id: entry.id,
						label: entry.label,
						rows: (entry.fields ?? r.demographics.fields).map((f) => ({
							key: f.key,
							label: f.label,
							value: t`Example answer`,
						})),
					},
				];
			default:
				return [0, 1, 2].map((n) => {
					const kind = r.popcorns.kinds[n % r.popcorns.kinds.length];
					return {
						...base,
						...examplePopcorn(kind),
						block: "popcorn",
						id: `p${n + 1}`,
						importance_rank: n + 1,
						kind,
					};
				});
		}
	});
	const first = highlight ? BLOCK_OF[highlight] : undefined;
	const current = items.findIndex((i) => i.block === first);
	if (current > 0 && !checked) items.unshift(...items.splice(current, 1));
	return {
		artifact_id: "preview-receipt",
		blocks: plan.map((p) => p.id),
		conversation_id: PREVIEW_CONVERSATION_ID,
		finish_unlocked: checked,
		items,
		landscape_status: null,
		markdown: "",
		plan,
		popcorn_kinds: r.popcorns.kinds,
		seq: 1,
		share_token: PREVIEW_SHARE_TOKEN,
		title_max: 60,
		upgrade: { due: false, state: null },
	};
}

/** The made-up receipt as its share link reads it: approved cards only, no who took part. */
export function previewSharedReceipt(
	message: PreviewMessage,
): SharedReceiptView {
	const { items } = previewReceipt({ ...message, screen: "receipt" });
	return {
		checked_at: new Date().toISOString(),
		items: items.flatMap((i): SharedReceiptItem[] => {
			switch (i.block) {
				case "title":
					return [{ block: "title", id: i.id, text: i.text }];
				case "summary":
					return [{ block: "summary", id: i.id, label: i.label, text: i.text }];
				case "popcorn":
					return [
						{
							block: "popcorn",
							id: i.id,
							kind: i.kind,
							phrase: i.phrase,
							quote: i.quote,
						},
					];
				default:
					return [];
			}
		}),
		language: message.project.language,
		map_enabled: message.project.portal_card_plan?.journey?.map,
		markdown: "",
	};
}

const MAP_KINDS = Object.keys(EXAMPLE_POPCORNS) as ReceiptKind[];

/**
 * The project's map in the preview: a dozen Popcorns, four of them the made-up receipt's
 * (the host's kinds, first in receipt order), on one spanning tree. Only the example
 * popcorns' words, so the preview adds nothing to translate: once a kind's phrase is on
 * the map, its quote stands in as the next phrase of that kind.
 */
export function previewMap({ project }: PreviewMessage): PopcornMapView {
	const selected = project.receipt_template.popcorns.kinds;
	const kinds = selected.length ? selected : MAP_KINDS;
	const now = Date.now();
	const used = new Set<string>();
	const node = (n: number, kind: ReceiptKind, mine: boolean) => {
		const example = examplePopcorn(kind);
		const phrase = used.has(example.phrase) ? example.quote : example.phrase;
		used.add(phrase);
		return {
			date: new Date(now - (mine ? 0 : (1 + (n % 4)) * 86_400_000))
				.toISOString()
				.slice(0, 10),
			id: `n${String(n).padStart(2, "0")}`,
			kind,
			mine,
			phrase,
			quote: mine && phrase !== example.quote ? example.quote : null,
		};
	};
	// Yours first, so they keep the receipt's words; spread through the map by id.
	const mine = [0, 1, 2, 3].map((m) =>
		node(m * 3, kinds[m % kinds.length], true),
	);
	const others = [1, 2, 4, 5, 7, 8, 10, 11].map((n, o) =>
		node(n, MAP_KINDS[o % MAP_KINDS.length], false),
	);
	const nodes = project.is_receipt_map_shared
		? [...mine, ...others].sort((a, b) => a.id.localeCompare(b.id))
		: mine;
	return {
		capped: false,
		// A binary tree over the ids: n - 1 edges, distances spread over 0.15 to 0.6.
		edges: nodes.slice(1).map((n, i) => ({
			distance: 0.15 + (((i + 1) * 7) % 10) / 20,
			source: nodes[Math.floor(i / 2)].id,
			target: n.id,
		})),
		focus: mine[0].id,
		nodes,
		scope: project.is_receipt_map_shared ? "project" : "own",
	};
}

/**
 * A write to the made-up receipt: the change applied, `seq` one higher, nothing sent.
 * Finish unlocks as on the server: three approvals, or min(3, cards) decided (every block
 * of the made-up receipt is written).
 */
function writeReceipt(
	view: ReceiptView,
	itemId: string,
	change: (item: ReceiptItemView) => ReceiptItemView,
): ReceiptView {
	const items = view.items.map((i) => (i.id === itemId ? change(i) : i));
	const approved = items.filter((i) => i.status === "approved").length;
	const decided = items.filter((i) => i.status !== "pending").length;
	return {
		...view,
		finish_unlocked:
			view.finish_unlocked ||
			approved >= 3 ||
			(items.length > 0 && decided >= Math.min(3, items.length)),
		items,
		seq: view.seq + 1,
	};
}

/**
 * Puts a message's values where the participant screens read them: the queries they
 * already use, keyed as they key them. Nothing is fetched: what a screen asks the API for
 * is answered from these (answerRequests), and anything else is refused.
 */
export function seedPreview(
	client: QueryClient,
	projectId: string,
	message: PreviewMessage,
): void {
	const { project, topics } = message;
	const locale = localeForLanguage(project.language);
	const participantProject = {
		...project,
		conversation_limit_seconds: null,
		id: projectId,
		is_ai_available: true,
		// A host can preview the upgrade without switching the live project.
		is_card_portal_enabled: true,
		is_taking_recordings: true,
		selected_verification_key_list: topics.map((t) => t.key).join(","),
		whitelabel_logo_url: null,
	};
	client.setQueryData(["participantProject", projectId], participantProject);
	client.setQueryData(
		["participant", "conversation", projectId, PREVIEW_CONVERSATION_ID],
		{
			id: PREVIEW_CONVERSATION_ID,
			is_anonymized: project.anonymize_transcripts,
			project_id: projectId,
		},
	);
	client.setQueryData(
		["participant", "conversation_chunks", PREVIEW_CONVERSATION_ID],
		[],
	);
	client.setQueryData(
		["participant", "conversation_replies", PREVIEW_CONVERSATION_ID],
		[],
	);
	client.setQueryData(
		["verify", "conversation_artifacts", PREVIEW_CONVERSATION_ID],
		[],
	);
	client.setQueryData(["verify", "topics", projectId], {
		available_topics: topics.map((t) => ({
			is_custom: false,
			key: t.key,
			translations: { [locale]: { label: t.label } },
		})),
		selected_topics: topics.map((t) => t.key),
	});
	// No receipt without Verify: the thank-you page then shows none either.
	if (project.is_verify_enabled)
		client.setQueryData(RECEIPT_KEY, previewReceipt(message));
	else client.removeQueries({ exact: true, queryKey: RECEIPT_KEY });
	// With Popcorns on, the receipt screen offers "See the map": its read-only receipt and
	// its map are the made-up receipt's.
	if (
		project.is_verify_enabled &&
		previewPlan(message).some((p) => p.block === "popcorns")
	) {
		client.setQueryData(sharedKey(projectId), previewSharedReceipt(message));
		if (project.portal_card_plan?.journey?.map !== false) {
			client.setQueryData(mapKey(projectId), previewMap(message));
			return;
		}
	} else client.removeQueries({ exact: true, queryKey: sharedKey(projectId) });
	client.removeQueries({ exact: true, queryKey: mapKey(projectId) });
}

/**
 * The receipt routes inside the frame: entering answers the made-up receipt as it is, and
 * a decision or a typed edit changes it in the cache only. A voice rewrite is refused:
 * nothing records in the preview.
 */
function receiptAnswer(
	view: ReceiptView,
	method: string,
	rest: string,
	body: Record<string, unknown>,
): ReceiptView | undefined {
	if (
		method === "post" &&
		(rest === "/start" ||
			rest === "/seen" ||
			rest === "/popcorns/upgrade" ||
			/^\/blocks\/[^/]+\/generate$/.test(rest))
	)
		return view;
	if (method === "put" && rest === "/items" && Array.isArray(body.changes)) {
		let next = view;
		for (const change of body.changes as ReceiptChange[]) {
			const path = `/items/${encodeURIComponent(change.id)}`;
			if (change.edit)
				next = receiptAnswer(next, "put", path, change.edit) ?? next;
			next =
				receiptAnswer(next, "post", `${path}/decision`, {
					status: change.status,
				}) ?? next;
		}
		return { ...next, seq: view.seq + 1 };
	}
	const item = /^\/items\/([^/]+)(\/decision)?$/.exec(rest);
	if (!item) return undefined;
	const id = decodeURIComponent(item[1]);
	const now = new Date().toISOString();
	if (method === "post" && item[2]) {
		const status = body.status;
		if (status !== "approved" && status !== "dropped" && status !== "pending")
			return undefined;
		return writeReceipt(view, id, (i) => ({
			...i,
			decided_at: status === "pending" ? null : now,
			status,
		}));
	}
	if (method === "put" && !item[2])
		return writeReceipt(view, id, (i) => {
			const next = {
				...i,
				last_source: "manual_edit" as const,
				previous: null,
				rev: i.rev + 1,
				...(body.approve === true && { decided_at: now, status: "approved" }),
			} as ReceiptItemView;
			if (typeof body.text === "string" && "text" in next)
				next.text = body.text;
			if (typeof body.phrase === "string" && "phrase" in next)
				next.phrase = body.phrase;
			if (next.block === "popcorn") {
				const kind = view.popcorn_kinds?.find((k) => k === body.kind);
				if (kind) next.kind = kind;
			}
			if (Array.isArray(body.rows) && next.block === "demographics")
				next.rows = next.rows.map((row) => ({
					...row,
					value: String(
						(body.rows as { key: string; value: string }[]).find(
							(b) => b.key === row.key,
						)?.value ?? row.value,
					),
				}));
			return next;
		});
	return undefined;
}

const refused = () => new TypeError("The portal preview sends nothing.");

/** An answer the portal's own request gets inside the preview, or undefined: refused. */
export function previewAnswer(
	client: QueryClient,
	projectId: string,
	method: string,
	path: string,
	body: Record<string, unknown>,
): unknown {
	const read = (key: unknown[]) => client.getQueryData(key);
	const receipt = read(RECEIPT_KEY) as ReceiptView | undefined;
	const receiptPath = `/verify/receipt/${PREVIEW_CONVERSATION_ID}`;
	const project = `/participant/projects/${projectId}`;
	const conversation = `${project}/conversations/${PREVIEW_CONVERSATION_ID}`;
	if (method === "get") {
		const reads: Record<string, unknown[]> = {
			[project]: ["participantProject", projectId],
			[conversation]: [
				"participant",
				"conversation",
				projectId,
				PREVIEW_CONVERSATION_ID,
			],
			[`${conversation}/chunks`]: [
				"participant",
				"conversation_chunks",
				PREVIEW_CONVERSATION_ID,
			],
			[`${conversation}/replies`]: [
				"participant",
				"conversation_replies",
				PREVIEW_CONVERSATION_ID,
			],
			[`/verify/topics/${projectId}`]: ["verify", "topics", projectId],
			[`/verify/artifacts/${PREVIEW_CONVERSATION_ID}`]: [
				"verify",
				"conversation_artifacts",
				PREVIEW_CONVERSATION_ID,
			],
			[receiptPath]: RECEIPT_KEY,
			"/verify/receipt/shared": sharedKey(projectId),
			"/verify/receipt/shared/map": mapKey(projectId),
		};
		return reads[path] ? read(reads[path]) : undefined;
	}
	// Continue on the start form: the made-up conversation every screen reads.
	if (method === "post" && path === `${project}/conversations/initiate`)
		return read([
			"participant",
			"conversation",
			projectId,
			PREVIEW_CONVERSATION_ID,
		]);
	if (receipt && path.startsWith(receiptPath))
		return receiptAnswer(receipt, method, path.slice(receiptPath.length), body);
	// Asking for the report by email on the thank-you page.
	if (method === "post" && path === "/participant/report/subscribe") return {};
	return undefined;
}

/**
 * Answers the portal's own API requests from the preview's fixtures, inside the frame
 * (ECHO-1062): the API client gets an adapter that never sends, so the host can press
 * Continue, check the Verify cards and edit them, and nothing leaves the frame. A request
 * the fixtures do not answer is refused, as lockDown refuses every real one. Returns the
 * undo, for a test or an unmount.
 */
export function answerRequests(
	client: QueryClient,
	projectId: string,
): () => void {
	const answer: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
		const path = new URL(config.url ?? "", "https://preview.invalid").pathname;
		let body: Record<string, unknown> = {};
		try {
			body = typeof config.data === "string" ? JSON.parse(config.data) : {};
		} catch {
			// Not JSON: none of the answered requests.
		}
		const data = previewAnswer(
			client,
			projectId,
			(config.method ?? "get").toLowerCase(),
			path,
			body ?? {},
		);
		if (data === undefined) throw refused();
		return { config, data, headers: {}, status: 200, statusText: "OK" };
	};
	const refuse: AxiosAdapter = async () => {
		throw refused();
	};
	const before = [apiNoAuth.defaults.adapter, api.defaults.adapter] as const;
	apiNoAuth.defaults.adapter = answer;
	// The signed-in client has nothing to do in a participant screen.
	api.defaults.adapter = refuse;
	return () => {
		[apiNoAuth.defaults.adapter, api.defaults.adapter] = before;
	};
}
