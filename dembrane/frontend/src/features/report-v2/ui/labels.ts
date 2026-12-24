import { plural, t } from "@lingui/core/macro";
import {
	ArrowsSplitIcon,
	BinocularsIcon,
	CheckSquareIcon,
	FlagIcon,
	HandPalmIcon,
	HandshakeIcon,
	type Icon,
	LightbulbIcon,
	QuestionIcon,
	SignpostIcon,
} from "@phosphor-icons/react";
import {
	type Chapter,
	RECEIPT_KINDS,
	THEME_COLOR_TOKENS,
	type ViewSpec,
} from "../contract/contract.gen";
import type {
	ConversationNode,
	ReceiptKind,
	ReportIndex,
	Theme,
} from "../types";

export const KIND_ICON: Record<ReceiptKind, Icon> = {
	decision: HandshakeIcon,
	distinction: ArrowsSplitIcon,
	idea: LightbulbIcon,
	need: FlagIcon,
	objection: HandPalmIcon,
	observation: BinocularsIcon,
	practice: SignpostIcon,
	question: QuestionIcon,
	todo: CheckSquareIcon,
};

/** Host only: the mark on a Popcorn its participant has not approved yet. */
export function notVerifiedLabel(): string {
	return t`Not verified`;
}

export function kindLabel(kind: ReceiptKind): string {
	switch (kind) {
		case "need":
			return t`Need`;
		case "observation":
			return t`Observation`;
		case "distinction":
			return t`Distinction`;
		case "practice":
			return t`Practice`;
		case "idea":
			return t`Idea`;
		case "objection":
			return t`Objection`;
		case "question":
			return t`Question`;
		case "decision":
			return t`Decision`;
		case "todo":
			return t`To do`;
	}
}

export function reportTitle(title: string): string {
	return title.trim() || t`Conversation report`;
}

export function viewLabel(view: ViewSpec): string {
	const titled = view.title?.trim();
	if (titled) return titled;

	switch (view.id) {
		case "saved_time":
			return t`Timeline`;
		case "mst":
			return t`Map`;
		case "themes":
			return t`Themes`;
		case "kinds":
			return t`Kinds`;
		case "conversations":
			return t`Conversations`;
		case "projects":
			return t`Projects`;
		case "tension_1d":
			return t`Tension`;
		case "tension_2d":
			return t`Two tensions`;
	}

	switch (view.type) {
		case "tree":
			return t`Map`;
		case "frames":
			return t`Conversations`;
		case "triangle":
			return t`Triangle`;
		case "grid": {
			if (view.y) {
				if (view.x.kind === "score" && view.y.kind === "score") {
					return t`Two tensions`;
				}
				return t`Matrix`;
			}
			if (view.x.kind === "score") return t`Tension`;
			if (view.x.kind === "time") return t`Timeline`;
			switch (view.x.by) {
				case "theme":
					return t`Themes`;
				case "kind":
					return t`Kinds`;
				case "conversation":
					return t`Conversations`;
				case "category":
					return t`Categories`;
				case "tag":
					return t`Tags`;
				case "demographic":
					return t`Groups`;
				case "project":
					return t`Projects`;
			}
		}
	}
}

export function groupLabel(key: "_none" | "_small"): string {
	return key === "_none" ? t`Not placed` : t`Smaller groups`;
}

/** A time bin key in the reader's language: a day, "Week 47", a month, or "Conversation 04". */
export function timeBinLabel(key: string, locale?: string): string {
	const format = (date: Date, opts: Intl.DateTimeFormatOptions) => {
		try {
			return new Intl.DateTimeFormat(locale, {
				...opts,
				timeZone: "UTC",
			}).format(date);
		} catch {
			return key;
		}
	};
	if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
		const date = new Date(`${key}T00:00:00Z`);
		if (!Number.isNaN(date.getTime()))
			return format(date, { day: "numeric", month: "short" });
	}
	const weekMatch = /^\d{4}-W(\d{1,2})$/.exec(key);
	if (weekMatch) {
		const week = Number(weekMatch[1]);
		return t`Week ${week}`;
	}
	if (/^\d{4}-\d{2}$/.test(key)) {
		const date = new Date(`${key}-01T00:00:00Z`);
		if (!Number.isNaN(date.getTime()))
			return format(date, { month: "long", year: "numeric" });
	}
	if (/^\d{2,3}$/.test(key)) {
		return t`Conversation ${key}`;
	}
	return key;
}

export function conversationTitle(conversation: ConversationNode): string {
	const trimmed = conversation.title.trim();
	if (trimmed) return trimmed;
	const code = conversation.code;
	return t`Conversation ${code}`;
}

export function themeTagVar(token: Theme["colorToken"]): string {
	return `var(--app-tag-${token})`;
}

export function kindTagVar(kind: ReceiptKind): string {
	const idx = RECEIPT_KINDS.indexOf(kind);
	const token =
		THEME_COLOR_TOKENS[(idx >= 0 ? idx : 0) % THEME_COLOR_TOKENS.length] ??
		"blue";
	return `var(--app-tag-${token})`;
}

export function bucketTagVar(bucketIndex: number): string {
	const token =
		THEME_COLOR_TOKENS[Math.max(0, bucketIndex) % THEME_COLOR_TOKENS.length] ??
		"blue";
	return `var(--app-tag-${token})`;
}

export function formatReportDay(createdAt: string): string {
	const day = createdAt.slice(0, 10);
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
	if (!match) return day;
	const date = new Date(
		Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
	);
	if (Number.isNaN(date.getTime())) return day;
	try {
		return new Intl.DateTimeFormat(undefined, {
			day: "numeric",
			month: "short",
			timeZone: "UTC",
			year: "numeric",
		}).format(date);
	} catch {
		return day;
	}
}

function numFact(
	facts: Chapter["facts"],
	key: string,
	fallback: number,
): number {
	const val = facts[key];
	if (typeof val === "number") return val;
	if (typeof val === "string") {
		const n = Number(val);
		if (!Number.isNaN(n)) return n;
	}
	return fallback;
}

function strFact(facts: Chapter["facts"], key: string, fallback = ""): string {
	const val = facts[key];
	if (typeof val === "string") return val;
	if (typeof val === "number") return String(val);
	return fallback;
}

function clipWords(text: string, maxWords: number): string {
	const words = text.trim().split(/\s+/);
	if (words.length <= maxWords) return text.trim();
	return `${words.slice(0, maxWords).join(" ")}...`;
}

function resolvePopcornToken(
	index: ReportIndex,
	code: string,
	fallbackId?: string,
): { code: string; label: string } | null {
	const nodeId = code ? index.byCode.get(code) : fallbackId;
	const popcorn = nodeId ? index.popcorns.get(nodeId) : undefined;
	const resolvedCode = code || popcorn?.code || "";
	if (!resolvedCode) return null;
	const label = popcorn ? clipWords(popcorn.phrase, 6) : resolvedCode;
	return { code: resolvedCode, label };
}

/**
 * Fallback title and body for any chapter whose AI title or body is null.
 * Covers every entry in CHAPTER_TEMPLATES in the reader's language via Lingui.
 */
export function fallbackChapterCopy(
	chapter: Chapter,
	index: ReportIndex,
): { title: string; body: string } {
	const { counts } = index.artifact.meta;
	const { facts, stage } = chapter;
	const view = index.viewById.get(chapter.viewId);

	switch (chapter.template) {
		case "selection": {
			const n = numFact(facts, "popcorns", 0);
			const c = numFact(facts, "conversations", 0);
			const points = plural(n, { one: "# key point", other: "# key points" });
			const conversations = plural(c, {
				one: "# conversation",
				other: "# conversations",
			});
			const layout = stage.savedView?.layout;
			const title = stage.savedView?.playback
				? t`Slides`
				: layout === "local"
					? t`Local Map`
					: layout === "timeline"
						? t`Timeline`
						: layout === "popcorn"
							? t`Popcorn`
							: view
								? viewLabel(view)
								: t`Map`;
			return { body: t`${points} from ${conversations}`, title };
		}
		case "intro": {
			const popcorns = numFact(facts, "popcorns", counts.popcorns);
			const conversations = numFact(
				facts,
				"conversations",
				counts.conversations,
			);
			const themes = numFact(facts, "themes", counts.themes);
			return {
				body: t`This map brings together ${popcorns} Popcorns from ${conversations} conversations across ${themes} themes.`,
				title: t`What people shared`,
			};
		}

		case "hub": {
			const code = strFact(facts, "code");
			const nodeId = code
				? index.byCode.get(code)
				: (stage.focusIds[0] ?? index.artifact.meta.rootId);
			const popcorn = nodeId ? index.popcorns.get(nodeId) : undefined;
			const resolvedCode = code || popcorn?.code || "";
			const label =
				strFact(facts, "label") ||
				(popcorn ? clipWords(popcorn.phrase, 6) : resolvedCode);
			const neighbors = numFact(
				facts,
				"neighbors",
				popcorn
					? popcorn.mstNeighbors.length
					: Math.max(0, stage.focusIds.length - 1),
			);
			const conversations = numFact(facts, "conversations", 1);
			const body = resolvedCode
				? t`At the centre sits [[${resolvedCode}|${label}]]. It connects ${neighbors} Popcorns from ${conversations} conversations.`
				: t`At the centre sits a hub connecting ${neighbors} Popcorns from ${conversations} conversations.`;
			return {
				body,
				title: t`At the centre of the map`,
			};
		}

		case "branch": {
			const themeId = stage.highlightThemeId ?? strFact(facts, "themeId");
			const theme = themeId ? index.themes.get(themeId) : undefined;
			const popcorns = numFact(
				facts,
				"popcorns",
				theme?.popcornIds.length ?? stage.focusIds.length,
			);
			const conversations = numFact(
				facts,
				"conversations",
				theme?.conversationIds.length ?? 1,
			);
			const themeTitle = theme?.title ?? strFact(facts, "theme");
			const body = theme
				? t`[[${theme.id}|${theme.title}]] gathers ${popcorns} Popcorns across ${conversations} conversations.`
				: t`This branch gathers ${popcorns} Popcorns across ${conversations} conversations.`;
			return {
				body,
				title: themeTitle || t`A main branch`,
			};
		}

		case "outliers": {
			const count = numFact(
				facts,
				"count",
				numFact(facts, "popcorns", stage.focusIds.length),
			);
			return {
				body: t`These ${count} Popcorns sit farthest from the centre, bringing perspectives that stand apart from the main threads.`,
				title: t`Voices on the edges`,
			};
		}

		case "themes": {
			const themes = numFact(facts, "themes", counts.themes);
			const popcorns = numFact(facts, "popcorns", counts.popcorns);
			return {
				body: t`The ${popcorns} Popcorns fall into ${themes} themes, each formed from a branch of the map.`,
				title: t`Grouped by theme`,
			};
		}

		case "kinds": {
			const kinds = numFact(facts, "kinds", index.kindMembers.size);
			const popcorns = numFact(facts, "popcorns", counts.popcorns);
			return {
				body: t`The ${popcorns} Popcorns span ${kinds} kinds, from observations and needs to ideas and objections.`,
				title: t`Grouped by kind`,
			};
		}

		case "conversations": {
			const conversations = numFact(
				facts,
				"conversations",
				counts.conversations,
			);
			return {
				body: t`Each frame holds one of the ${conversations} conversations in order, with the Popcorns that came from it.`,
				title: t`Conversation by conversation`,
			};
		}

		case "range": {
			const firstPopcorn = stage.focusIds[0]
				? index.popcorns.get(stage.focusIds[0])
				: undefined;
			const code = strFact(facts, "code");
			const convFromCode = code
				? (() => {
						const id = index.byCode.get(code);
						return id ? index.conversations.get(id) : undefined;
					})()
				: undefined;
			const conv =
				convFromCode ??
				(firstPopcorn
					? index.conversations.get(firstPopcorn.conversationId)
					: undefined);
			const themes = numFact(facts, "themes", conv?.themeIds.length ?? 2);
			const popcorns = numFact(
				facts,
				"popcorns",
				conv?.popcornIds.length ?? stage.focusIds.length,
			);
			const body = conv
				? t`[[${conv.code}|${conversationTitle(conv)}]] reaches across ${themes} themes with ${popcorns} Popcorns.`
				: t`One conversation reaches across ${themes} themes with ${popcorns} Popcorns.`;
			return {
				body,
				title: t`One conversation across themes`,
			};
		}

		case "tension_1d": {
			const scaleMeasure =
				view?.type === "grid" && view.x.kind === "score"
					? index.measures.get(view.x.measureId)
					: undefined;
			const left = strFact(
				facts,
				"left",
				scaleMeasure?.type === "scale" ? scaleMeasure.left : "",
			);
			const right = strFact(
				facts,
				"right",
				scaleMeasure?.type === "scale" ? scaleMeasure.right : "",
			);
			const on = numFact(facts, "on", -1);
			const off = numFact(facts, "off", -1);
			let body: string;
			if (left && right && on >= 0 && off >= 0) {
				body = t`${on} Popcorns sit between ${left} on the left and ${right} on the right, with ${off} below the line.`;
			} else if (left && right) {
				body = t`Popcorns placed from ${left} on the left to ${right} on the right. Items below the line sit outside this tension.`;
			} else {
				body = t`Popcorns placed along one tension. Items below the line sit outside it.`;
			}
			return {
				body,
				title: view?.title ?? t`Along one tension`,
			};
		}

		case "tension_2d": {
			const xMeasure =
				view?.type === "grid" && view.x.kind === "score"
					? index.measures.get(view.x.measureId)
					: undefined;
			const yMeasure =
				view?.type === "grid" && view.y?.kind === "score"
					? index.measures.get(view.y.measureId)
					: undefined;
			const left = strFact(
				facts,
				"left",
				xMeasure?.type === "scale" ? xMeasure.left : "",
			);
			const right = strFact(
				facts,
				"right",
				xMeasure?.type === "scale" ? xMeasure.right : "",
			);
			const bottom = strFact(
				facts,
				"bottom",
				yMeasure?.type === "scale" ? yMeasure.left : "",
			);
			const top = strFact(
				facts,
				"top",
				yMeasure?.type === "scale" ? yMeasure.right : "",
			);
			const on = numFact(facts, "on", -1);
			let body: string;
			if (left && right && top && bottom && on >= 0) {
				body = t`${on} Popcorns placed between ${left} and ${right}, and between ${bottom} and ${top}.`;
			} else if (left && right && top && bottom) {
				body = t`Popcorns mapped between ${left} and ${right}, and between ${bottom} and ${top}.`;
			} else {
				body = t`Popcorns mapped across two tensions at once.`;
			}
			return {
				body,
				title: view?.title ?? t`Across two tensions`,
			};
		}

		case "categories": {
			const catMeasure =
				view?.type === "grid" &&
				view.x.kind === "group" &&
				view.x.by === "category" &&
				view.x.measureId
					? index.measures.get(view.x.measureId)
					: undefined;
			const title =
				strFact(facts, "title") ||
				view?.title ||
				(catMeasure?.type === "categories" ? catMeasure.title : "") ||
				t`Groups`;
			const buckets = numFact(
				facts,
				"buckets",
				catMeasure?.type === "categories" ? catMeasure.buckets.length : 0,
			);
			const largest = strFact(facts, "largest");
			const largestCount = numFact(facts, "largestCount", 0);
			const body =
				largest && largestCount > 0
					? t`${title} splits the map into ${buckets} groups. The largest is ${largest}, with ${largestCount} Popcorns.`
					: t`${title} splits the map into ${buckets} groups.`;
			return {
				body,
				title,
			};
		}

		case "matrix": {
			const x = strFact(facts, "x");
			const y = strFact(facts, "y");
			const row = strFact(facts, "row");
			const column = strFact(facts, "column");
			const count = numFact(facts, "count", 0);
			const title = view?.title ?? (x && y ? t`${x} by ${y}` : t`Matrix`);
			const body =
				row && column && count > 0
					? t`${x || t`Columns`} against ${y || t`rows`}. The busiest cell is ${column} and ${row}, with ${count} Popcorns.`
					: x && y
						? t`Comparing ${x} against ${y} across the map.`
						: t`Comparing two dimensions side by side across the map.`;
			return {
				body,
				title,
			};
		}

		case "timeline": {
			const bins = numFact(facts, "bins", 0);
			const firstRaw = strFact(facts, "first");
			const lastRaw = strFact(facts, "last");
			const first = firstRaw ? timeBinLabel(firstRaw) : "";
			const last = lastRaw ? timeBinLabel(lastRaw) : "";
			const body =
				first && last
					? t`${bins} time steps from ${first} to ${last}.`
					: t`The map laid out across ${bins} time steps.`;
			return {
				body,
				title: view?.title ?? t`Over time`,
			};
		}

		case "triangle": {
			const triMeasure =
				view?.type === "triangle"
					? index.measures.get(view.measureId)
					: undefined;
			const a = strFact(
				facts,
				"a",
				triMeasure?.type === "triangle" ? triMeasure.poles[0] : "",
			);
			const b = strFact(
				facts,
				"b",
				triMeasure?.type === "triangle" ? triMeasure.poles[1] : "",
			);
			const c = strFact(
				facts,
				"c",
				triMeasure?.type === "triangle" ? triMeasure.poles[2] : "",
			);
			const on = numFact(facts, "on", counts.popcorns);
			const body =
				a && b && c
					? t`${on} Popcorns sit between ${a}, ${b} and ${c}.`
					: t`${on} Popcorns placed between three poles.`;
			return {
				body,
				title: view?.title ?? t`Three pulls`,
			};
		}

		case "bridge": {
			const edge = stage.highlightEdges[0];
			const tokenA = resolvePopcornToken(
				index,
				strFact(facts, "codeA"),
				edge?.a ?? stage.spotlightIds[0],
			);
			const tokenB = resolvePopcornToken(
				index,
				strFact(facts, "codeB"),
				edge?.b ?? stage.spotlightIds[1],
			);
			const themeA = strFact(facts, "themeA");
			const themeB = strFact(facts, "themeB");
			const title =
				themeA && themeB
					? t`Between ${themeA} and ${themeB}`
					: t`A bridge across themes`;
			let body: string;
			if (tokenA && tokenB && themeA && themeB) {
				body = t`[[${tokenA.code}|${tokenA.label}]] in ${themeA} echoes [[${tokenB.code}|${tokenB.label}]] in ${themeB}.`;
			} else if (tokenA && tokenB) {
				body = t`[[${tokenA.code}|${tokenA.label}]] echoes [[${tokenB.code}|${tokenB.label}]] across themes.`;
			} else {
				body = t`Two Popcorns from different themes echo each other across the map.`;
			}
			return {
				body,
				title,
			};
		}

		case "spotlight": {
			const token = resolvePopcornToken(
				index,
				strFact(facts, "code"),
				stage.spotlightIds[0] ?? stage.focusIds[0],
			);
			const echoes = numFact(facts, "echoes", stage.highlightEdges.length);
			let body: string;
			if (token && echoes === 1) {
				body = t`[[${token.code}|${token.label}]] echoes 1 other Popcorn across the map.`;
			} else if (token) {
				body = t`[[${token.code}|${token.label}]] echoes ${echoes} other Popcorns across the map.`;
			} else {
				body = t`One Popcorn and the ${echoes} echoes linked to it across the map.`;
			}
			return {
				body,
				title: t`One Popcorn up close`,
			};
		}

		case "finale": {
			const popcorns = numFact(facts, "popcorns", counts.popcorns);
			const conversations = numFact(
				facts,
				"conversations",
				counts.conversations,
			);
			return {
				body: t`All ${popcorns} Popcorns and ${conversations} conversations are open to explore. Pick a theme below, or let the map surprise you.`,
				title: t`Explore the map`,
			};
		}
	}
}
