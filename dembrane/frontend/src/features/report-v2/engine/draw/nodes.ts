import type { CardBox } from "@/components/map/cards/layout";
import type { CardBoxes } from "../../layout/compute";
import {
	categoryColorToken,
	conversationTone,
	kindColorToken,
	projectOfNode,
	projectTone,
} from "../../model/colors";
import {
	conversationVerification,
	popcornVerification,
} from "../../model/filters";
import type {
	ColorBy,
	ConversationNode,
	EngineLabels,
	EngineView,
	MapIndex,
	NodeType,
	PopcornNode,
	ReportProject,
	SpotlightPlacement,
} from "../../types";
import {
	type Camera,
	DETAIL_K,
	MARKER_TEXT_MIN_PX,
	type Size,
	type Tier,
} from "../camera";
import { spotlightContentTier } from "../spotlight";
import type { KindSpriteCache } from "../sprites";
import { type CanvasTokens, mixColor } from "../tokens";

const CULL_PAD = 40;
const DIM_ALPHA = 0.16;
const DIM_CONTENT_ALPHA = 0.24;
/** A card lit faintly (a selected Popcorn's links): fill and content strength. */
const FAINT_ALPHA = 0.5;
const FAINT_CONTENT_ALPHA = 0.6;

/** How strongly a card is drawn: lit, faintly lit, or dimmed. */
export type Dim = "lit" | "faint" | "dim";
const BELOW_ALPHA = 0.48;
const CONVERSATION_BAND_MAP_PX = 6;
/** An unverified card's theme fill is half strength. */
const UNVERIFIED_FILL = 0.5;
/** An unverified card's top and bottom rules: dash and gap, screen px. */
const UNVERIFIED_DASH = [4, 3];
/** The one text weight of the design grammar. */
const WEIGHT = 320;
/** A card's icon rows: row height, icon size and the gap from icon to text, screen px. */
const ROW_H = 20;
const ICON_SIZE = 16;
const ICON_GAP = 6;
/**
 * Zoom bands, by a card's width on screen in CSS px: narrower than CARD_ICON_MIN_PX a card is
 * a plain colour block, narrower than CARD_TITLE_MIN_PX it shows its icon, and from there its
 * title. A popcorn card (176 map units wide) crosses them at zoom 0.2 and 0.84, so the
 * story's least zoom (FOCUS_MIN_K, 0.86) shows titles. At 148 px a phrase of 128
 * characters, the longest seen, fits whole at the floor size.
 */
export const CARD_ICON_MIN_PX = 36;
export const CARD_TITLE_MIN_PX = 148;
/** A Popcorn's title type, CSS px: it shrinks from the largest to the floor to fit whole. */
const TITLE_MAX_PX = 14;
const TITLE_MIN_PX = 10;
const TITLE_LINE_RATIO = 1.28;

/** What a card shows: a plain block, its icon, its title, or its title with detail. */
export type CardContent = "block" | "compact" | Tier;

/** The band of a card `sw` CSS px wide on screen, the camera's tier choosing detail. */
export function cardContent(
	tier: Tier,
	sw: number,
	compact = false,
): CardContent {
	if (compact && sw >= MARKER_TEXT_MIN_PX && sw < CARD_TITLE_MIN_PX)
		return "compact";
	if (sw < CARD_ICON_MIN_PX) return "block";
	if (sw < CARD_TITLE_MIN_PX) return "icon";
	return tier === "detail" ? "detail" : "phrase";
}

/** A note with its own icon and title, such as a private argument.
 * Only display text belongs in the drawing pass. */
export interface MapNote extends Pick<PopcornNode, "id" | "phrase"> {
	label: string;
	icon: string;
	tint: keyof CanvasTokens["tags"];
}

export interface RenderNode {
	note?: MapNote;
	id: string;
	type: NodeType;
	x: number;
	y: number;
	alpha: number;
	below: boolean;
}

export interface DrawnCard {
	id: string;
	type: NodeType;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface NodeBuckets {
	dimmed: RenderNode[];
	faint: RenderNode[];
	normal: RenderNode[];
	matched: RenderNode[];
	hovered: RenderNode[];
	selected: RenderNode[];
	spotlit: RenderNode[];
}

export function createNodeBuckets(): NodeBuckets {
	return {
		dimmed: [],
		faint: [],
		hovered: [],
		matched: [],
		normal: [],
		selected: [],
		spotlit: [],
	};
}

export type TextWrapCache = Map<string, string[]>;

function fontSpec(weight: number, sizePx: number, family: string): string {
	return `${weight} ${sizePx}px ${family}`;
}

/**
 * Precomputes each Conversation's resolved tint colour for `colorBy === "conversation"`,
 * blending two tag tokens evenly when `conversationTone` specifies a pair. Built once per
 * data/token update so per-frame card drawing is an O(1) lookup.
 */
export function buildConversationTints(
	index: MapIndex,
	tokens: CanvasTokens,
): Map<string, string> {
	const tints = new Map<string, string>();
	for (const convId of index.conversations.keys()) {
		const tone = conversationTone(index, convId);
		const colA = tokens.tags[tone.a];
		const col = tone.b ? mixColor(colA, tokens.tags[tone.b], 0.5) : colA;
		tints.set(convId, col);
	}
	return tints;
}

/**
 * Cache key for one card bitmap: distinguishes node, content tier, dim state,
 * colour mode, and quantised spotlight scale bucket.
 */
export function cardBitmapKey(
	nodeId: string,
	tier: CardContent,
	dim: Dim,
	colorBy: ColorBy,
	scale: number,
): string {
	return `${nodeId}|${tier}|${dim}|${colorBy}|${scale.toFixed(1)}`;
}

/**
 * Wraps text into lines within maxWidth (rounded to 8px buckets for cache hits) up to maxLines.
 */
export function wrapTextCached(
	ctx: CanvasRenderingContext2D,
	text: string,
	maxWidth: number,
	maxLines: number,
	nodeId: string,
	field: string,
	sizePx: number,
	cache: TextWrapCache,
): string[] {
	const bucketW = Math.max(16, Math.round(maxWidth / 8) * 8);
	const key = `${nodeId}|${field}|${bucketW}|${sizePx}|${maxLines}`;
	const hit = cache.get(key);
	if (hit) return hit;

	const trimmed = text.trim();
	if (!trimmed || maxLines <= 0) {
		cache.set(key, []);
		return [];
	}

	// A receipt summary can be a list. A line break must end the current
	// item even when the next one would fit beside it.
	const words =
		field === "summary"
			? (trimmed.match(/\n|\S+/g) ?? [])
			: trimmed.split(/\s+/);
	const lines: string[] = [];
	let current = "";
	let truncated = false;

	for (const word of words) {
		const candidate = current ? `${current} ${word}` : word;
		if (
			word !== "\n" &&
			(!current || ctx.measureText(candidate).width <= bucketW)
		) {
			current = candidate;
			continue;
		}
		if (current) lines.push(current);
		if (lines.length >= maxLines) {
			truncated = true;
			current = "";
			break;
		}
		current = word === "\n" ? "" : word;
	}
	if (current && lines.length < maxLines) {
		lines.push(current);
	}

	// Ellipsize last line if text was truncated or still wider than bucketW.
	if (lines.length > 0) {
		const lastIdx = lines.length - 1;
		let line = truncated
			? `${lines[lastIdx].replace(/\.+$/, "")}...`
			: lines[lastIdx];
		while (line.length > 4 && ctx.measureText(line).width > bucketW) {
			line = `${line.slice(0, -4).trimEnd()}...`;
		}
		lines[lastIdx] = line;
	}

	cache.set(key, lines);
	return lines;
}

function resolveConversationTint(
	conversationId: string,
	index: MapIndex,
	tokens: CanvasTokens,
	conversationTints: ReadonlyMap<string, string> | null,
): string {
	const cached = conversationTints?.get(conversationId);
	if (cached) return cached;
	const tone = conversationTone(index, conversationId);
	const colA = tokens.tags[tone.a];
	return tone.b ? mixColor(colA, tokens.tags[tone.b], 0.5) : colA;
}

function cardTint(
	node: RenderNode,
	colorBy: ColorBy,
	index: MapIndex,
	tokens: CanvasTokens,
	conversationTints: ReadonlyMap<string, string> | null,
): string {
	if (node.note) return tokens.tags[node.note.tint];
	if (colorBy === "none") {
		return tokens.surface;
	}

	if (colorBy === "project") {
		const projectId = projectOfNode(index, node.id);
		if (!projectId) return tokens.surface;
		const tone = projectTone(index, projectId);
		const colA = tokens.tags[tone.a];
		return tone.b ? mixColor(colA, tokens.tags[tone.b], 0.5) : colA;
	}
	// A project node is neutral in every other colouring.
	if (node.type === "project") return tokens.tags.neutral;

	if (colorBy === "conversation") {
		if (node.type === "popcorn") {
			const pop = index.popcorns.get(node.id);
			return pop
				? resolveConversationTint(
						pop.conversationId,
						index,
						tokens,
						conversationTints,
					)
				: tokens.surface;
		}
		return resolveConversationTint(node.id, index, tokens, conversationTints);
	}

	if (colorBy === "kind") {
		if (node.type === "popcorn") {
			const pop = index.popcorns.get(node.id);
			return pop ? tokens.tags[kindColorToken(pop.kind)] : tokens.tags.neutral;
		}
		return tokens.tags.neutral;
	}

	if (colorBy.startsWith("category:")) {
		const measureId = colorBy.slice("category:".length);
		const token = categoryColorToken(index, measureId, node.id);
		return tokens.tags[token];
	}

	if (node.type === "popcorn") {
		const pop = index.popcorns.get(node.id);
		// None of the above: grey, like an unassigned category.
		if (pop && pop.themeId === null) return tokens.tags.neutral;
		const theme = pop?.themeId ? index.themes.get(pop.themeId) : undefined;
		return theme ? tokens.tags[theme.colorToken] : tokens.surface;
	}
	const conv = index.conversations.get(node.id);
	const theme = conv ? index.themes.get(conv.primaryThemeId) : undefined;
	return theme ? tokens.tags[theme.colorToken] : tokens.surface;
}

/**
 * The Popcorn's whole phrase in the largest size from `maxPx` down to `minPx` at which all of
 * it fits in `availH`; null when it does not fit even at `minPx`.
 */
function fitPhrase(
	ctx: CanvasRenderingContext2D,
	pop: Pick<PopcornNode, "id" | "phrase">,
	innerW: number,
	availH: number,
	maxPx: number,
	minPx: number,
	tokens: CanvasTokens,
	wrapCache: TextWrapCache,
): { lines: string[]; size: number; lineH: number } | null {
	for (let size = maxPx; size >= minPx; size--) {
		const lineH = Math.round(size * TITLE_LINE_RATIO);
		const maxLines = Math.floor(availH / lineH);
		if (maxLines < 1) continue;
		ctx.font = fontSpec(WEIGHT, size, tokens.fontFamily);
		// One line more than fits: a phrase that needs it comes back over the limit.
		const lines = wrapTextCached(
			ctx,
			pop.phrase,
			innerW,
			maxLines + 1,
			pop.id,
			"title",
			size,
			wrapCache,
		);
		if (lines.length <= maxLines) return { lineH, lines, size };
	}
	return null;
}

/** The phrase at the floor size, cut to the lines that fit: only when nothing else fits. */
function floorPhrase(
	ctx: CanvasRenderingContext2D,
	pop: Pick<PopcornNode, "id" | "phrase">,
	innerW: number,
	availH: number,
	minPx: number,
	tokens: CanvasTokens,
	wrapCache: TextWrapCache,
): { lines: string[]; size: number; lineH: number } {
	const lineH = Math.round(minPx * TITLE_LINE_RATIO);
	ctx.font = fontSpec(WEIGHT, minPx, tokens.fontFamily);
	const lines = wrapTextCached(
		ctx,
		pop.phrase,
		innerW,
		Math.max(1, Math.floor(availH / lineH)),
		pop.id,
		"title",
		minPx,
		wrapCache,
	);
	return { lineH, lines, size: minPx };
}

function drawPhrase(
	ctx: CanvasRenderingContext2D,
	phrase: { lines: string[]; size: number; lineH: number },
	x: number,
	top: number,
	tokens: CanvasTokens,
): number {
	ctx.fillStyle = tokens.text;
	ctx.font = fontSpec(WEIGHT, phrase.size, tokens.fontFamily);
	ctx.textAlign = "left";
	ctx.textBaseline = "top";
	let y = top;
	for (const line of phrase.lines) {
		ctx.fillText(line, x, y);
		y += phrase.lineH;
	}
	return y;
}

/**
 * A Popcorn card's content. The icon band shows its kind icon; the title bands show its whole
 * phrase, the type shrinking to fit rather than cutting it short. The quote is never drawn on
 * the map: the side panel has it.
 */
function drawPopcornContent(
	ctx: CanvasRenderingContext2D,
	pop: PopcornNode | MapNote,
	left: number,
	top: number,
	sw: number,
	sh: number,
	content: CardContent,
	effectiveK: number,
	index: MapIndex,
	labels: EngineLabels,
	tokens: CanvasTokens,
	sprites: KindSpriteCache,
	wrapCache: TextWrapCache,
): void {
	const note = "icon" in pop;
	const code = note ? "" : pop.code;
	const sprite = note
		? sprites.getNamed(pop.icon)
		: (sprites.get(pop.kind) ?? sprites.getNamed("popcorn"));
	if (content === "icon") {
		const iconSize = Math.max(12, Math.min(28, Math.min(sw, sh) * 0.45));
		const cx = left + sw * 0.5;
		const cy = top + sh * 0.5;
		if (sprite) {
			ctx.drawImage(
				sprite,
				cx - iconSize * 0.5,
				cy - iconSize * 0.5,
				iconSize,
				iconSize,
			);
		} else if (sw >= 24) {
			ctx.fillStyle = tokens.text;
			ctx.font = fontSpec(WEIGHT, 14, tokens.fontFamily);
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText(code, cx, cy);
		}
		return;
	}

	if (content === "compact") {
		// Leave the entire face to the participant's words. A tap opens the
		// full text, kind, day and (when available) the original quote.
		const pad = 6;
		const w = sw - pad * 2;
		const h = sh - pad * 2;
		const phrase =
			fitPhrase(ctx, pop, w, h, 14, 11, tokens, wrapCache) ??
			floorPhrase(ctx, pop, w, h, 11, tokens, wrapCache);
		drawPhrase(ctx, phrase, left + pad, top + pad, tokens);
		return;
	}

	// Type grows with the card past the zoom where detail starts, so a large card is filled
	// rather than left with an empty block. Whole px keeps the wrap cache hitting.
	const detail = content === "detail";
	const u = detail ? Math.max(1, Math.min(2, effectiveK / DETAIL_K)) : 1;
	const px = (n: number) => Math.round(n * u);
	const rowH = px(ROW_H);
	const pad = detail
		? px(Math.max(10, Math.min(14, (sw / u) * 0.05)))
		: Math.max(8, Math.min(12, sw * 0.06));
	const innerW = sw - pad * 2;
	if (innerW < 24) return;
	const maxPx = px(detail ? 15 : TITLE_MAX_PX);
	const minPx = px(TITLE_MIN_PX);

	const label = note ? pop.label : labels.kind(pop.kind);
	const notVerified =
		!note && popcornVerification(index, pop) === "unverified"
			? ` · ${labels.notVerified}`
			: "";
	const header = !code
		? label
		: detail
			? `${code} · ${label}${notVerified}`
			: `${code}${notVerified}`;
	const headerH = rowH + px(detail ? 4 : 2);
	const bodyTop = top + pad;
	const bodyH = sh - pad * 2;

	// The detail band names the Conversation along the bottom when the phrase still fits.
	const conv =
		detail && !note ? index.conversations.get(pop.conversationId) : undefined;
	const attributionH = conv ? rowH + px(8) : 0;

	let withHeader = true;
	let withAttribution = conv !== undefined;
	let phrase = fitPhrase(
		ctx,
		pop,
		innerW,
		bodyH - headerH - attributionH,
		maxPx,
		minPx,
		tokens,
		wrapCache,
	);
	if (!phrase && withAttribution) {
		withAttribution = false;
		phrase = fitPhrase(
			ctx,
			pop,
			innerW,
			bodyH - headerH,
			maxPx,
			minPx,
			tokens,
			wrapCache,
		);
	}
	if (!phrase) {
		// The phrase comes before the code: on a card too small for both, only the phrase.
		withHeader = false;
		phrase =
			fitPhrase(ctx, pop, innerW, bodyH, maxPx, minPx, tokens, wrapCache) ??
			floorPhrase(ctx, pop, innerW, bodyH, minPx, tokens, wrapCache);
	}

	let cursorY = bodyTop;
	if (withHeader) {
		drawIconRow(
			ctx,
			sprite ?? null,
			header,
			left + pad,
			cursorY,
			innerW,
			tokens.muted,
			tokens,
			u,
		);
		cursorY += headerH;
	}
	drawPhrase(ctx, phrase, left + pad, cursorY, tokens);

	if (conv && withAttribution) {
		const convTitle = conv.title || labels.untitledConversation(conv.code);
		const date = labels.timeBin(conv.createdAt.slice(0, 10));
		const chatSprite = sprites.getNamed("conversation") ?? null;
		ctx.font = fontSpec(WEIGHT, px(14), tokens.fontFamily);
		const [line] = wrapTextCached(
			ctx,
			date ? `${convTitle} · ${date}` : convTitle,
			innerW - (chatSprite ? px(ICON_SIZE + ICON_GAP) : 0),
			1,
			pop.id,
			"detailConvTitle",
			px(14),
			wrapCache,
		);
		drawIconRow(
			ctx,
			chatSprite,
			line ?? date,
			left + pad,
			top + sh - pad - rowH,
			innerW,
			tokens.muted,
			tokens,
			u,
		);
	}
}

/**
 * One 14px text row of height ROW_H with an optional 16px icon before it, icon and text
 * sharing the row's centre line; every size times `u`.
 */
function drawIconRow(
	ctx: CanvasRenderingContext2D,
	icon: CanvasImageSource | null,
	text: string,
	x: number,
	top: number,
	maxW: number,
	color: string,
	tokens: CanvasTokens,
	u = 1,
): void {
	const iconSize = Math.round(ICON_SIZE * u);
	const mid = top + Math.round(ROW_H * u) / 2;
	if (icon) {
		ctx.drawImage(icon, x, Math.round(mid - iconSize / 2), iconSize, iconSize);
	}
	const textX = x + (icon ? iconSize + Math.round(ICON_GAP * u) : 0);
	ctx.fillStyle = color;
	ctx.font = fontSpec(WEIGHT, Math.round(14 * u), tokens.fontFamily);
	ctx.textAlign = "left";
	ctx.textBaseline = "middle";
	ctx.fillText(text, textX, mid, Math.max(1, maxW - (textX - x)));
	ctx.textBaseline = "top";
}

function drawConversationContent(
	ctx: CanvasRenderingContext2D,
	conv: ConversationNode,
	left: number,
	top: number,
	sw: number,
	sh: number,
	tier: Tier,
	index: MapIndex,
	labels: EngineLabels,
	tokens: CanvasTokens,
	sprites: KindSpriteCache,
	wrapCache: TextWrapCache,
): void {
	const memberIds = index.conversationMembers.get(conv.id) ?? [];

	if (tier === "icon") {
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillStyle = tokens.text;
		ctx.font = fontSpec(WEIGHT, 14, tokens.fontFamily);
		const cx = left + sw * 0.5;
		const cy = top + sh * 0.36;
		if (sw >= 24) {
			ctx.fillText(conv.code, cx, cy);
		}

		// Kind icon strip of the conversation's Popcorns.
		const iconSize = Math.max(10, Math.min(18, sw * 0.14));
		const maxIcons = Math.min(memberIds.length, 5);
		if (maxIcons > 0 && sw >= 36) {
			const gap = 3;
			const stripW = maxIcons * iconSize + (maxIcons - 1) * gap;
			let ix = cx - stripW * 0.5;
			const iy = top + sh * 0.66 - iconSize * 0.5;
			for (let i = 0; i < maxIcons; i++) {
				const pop = index.popcorns.get(memberIds[i]);
				const sprite = pop ? sprites.get(pop.kind) : undefined;
				if (sprite) {
					ctx.drawImage(sprite, ix, iy, iconSize, iconSize);
				}
				ix += iconSize + gap;
			}
		}
		return;
	}

	const pad = Math.max(10, Math.min(14, sw * 0.05));
	const innerW = sw - pad * 2;
	if (innerW < 28) return;

	let cursorY = top + pad;

	// Code header.
	ctx.textAlign = "left";
	ctx.textBaseline = "top";
	ctx.fillStyle = tokens.muted;
	ctx.font = fontSpec(WEIGHT, 14, tokens.fontFamily);
	// A receipt can precede its first key point. Use the date in that
	// case. On a report count the full list even if the Map shows a subset.
	const detail =
		index.artifact.standaloneConversations && !conv.popcornIds.length
			? labels.timeBin(conv.createdAt.slice(0, 10))
			: labels.counts(conv.popcornIds.length, 1);
	ctx.fillText(
		detail ? `${conv.code} · ${detail}` : conv.code,
		left + pad,
		cursorY,
		innerW,
	);
	cursorY += 22;

	// Title in stronger weight so Conversation cards stand apart from Popcorn cards.
	const titleText = conv.title || labels.untitledConversation(conv.code);
	ctx.fillStyle = tokens.text;
	ctx.font = fontSpec(WEIGHT, 16, tokens.fontFamily);
	const titleMaxLines =
		tier === "detail"
			? 2
			: Math.max(1, Math.floor((top + sh - pad - cursorY) / 21));
	const titleLines = wrapTextCached(
		ctx,
		titleText,
		innerW,
		titleMaxLines,
		conv.id,
		"convTitleStrong",
		16,
		wrapCache,
	);
	for (const line of titleLines) {
		ctx.fillText(line, left + pad, cursorY);
		cursorY += 21;
	}

	if (tier !== "detail") return;

	// Detail tier: summary lines.
	if (conv.summary && cursorY + 20 <= top + sh - pad) {
		cursorY += 4;
		const summaryMaxLines = Math.max(
			1,
			Math.floor((top + sh - pad - 24 - cursorY) / 18),
		);
		ctx.fillStyle = tokens.muted;
		ctx.font = fontSpec(WEIGHT, 14, tokens.fontFamily);
		const summaryLines = wrapTextCached(
			ctx,
			conv.summary,
			innerW,
			summaryMaxLines,
			conv.id,
			"summary",
			14,
			wrapCache,
		);
		for (const line of summaryLines) {
			ctx.fillText(line, left + pad, cursorY);
			cursorY += 18;
		}
	}

	// Kind strip along the bottom edge.
	const maxIcons = Math.min(memberIds.length, 6);
	if (maxIcons > 0 && top + sh - pad - 16 >= cursorY) {
		const iy = top + sh - pad - 16;
		let ix = left + pad;
		for (let i = 0; i < maxIcons; i++) {
			const pop = index.popcorns.get(memberIds[i]);
			const sprite = pop ? sprites.get(pop.kind) : undefined;
			if (sprite) {
				ctx.drawImage(sprite, ix, iy, 16, 16);
				ix += 20;
			}
		}
	}
}

/** A project card: its code and counts, then its name. */
function drawProjectContent(
	ctx: CanvasRenderingContext2D,
	project: ReportProject,
	left: number,
	top: number,
	sw: number,
	sh: number,
	tier: Tier,
	index: MapIndex,
	labels: EngineLabels,
	tokens: CanvasTokens,
	wrapCache: TextWrapCache,
): void {
	if (tier === "icon") {
		if (sw < 24) return;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillStyle = tokens.text;
		ctx.font = fontSpec(WEIGHT, 14, tokens.fontFamily);
		ctx.fillText(project.code, left + sw * 0.5, top + sh * 0.5);
		return;
	}

	const pad = Math.max(10, Math.min(14, sw * 0.05));
	const innerW = sw - pad * 2;
	if (innerW < 28) return;
	const convIds = index.projectMembers.get(project.id) ?? [];
	let popcorns = 0;
	for (const id of convIds) {
		popcorns += index.conversations.get(id)?.popcornIds.length ?? 0;
	}

	let cursorY = top + pad;
	ctx.textAlign = "left";
	ctx.textBaseline = "top";
	ctx.fillStyle = tokens.muted;
	ctx.font = fontSpec(WEIGHT, 14, tokens.fontFamily);
	ctx.fillText(
		`${project.code} · ${labels.counts(popcorns, convIds.length)}`,
		left + pad,
		cursorY,
		innerW,
	);
	cursorY += 22;

	ctx.fillStyle = tokens.text;
	ctx.font = fontSpec(WEIGHT, 18, tokens.fontFamily);
	const lines = wrapTextCached(
		ctx,
		project.name || project.code,
		innerW,
		Math.max(1, Math.floor((top + sh - pad - cursorY) / 23)),
		project.id,
		"projectName",
		18,
		wrapCache,
	);
	for (const line of lines) {
		ctx.fillText(line, left + pad, cursorY);
		cursorY += 23;
	}
}

interface CardBitmap {
	canvas: HTMLCanvasElement;
	k: number;
	px: number;
}

/** A bitmap is reused while the zoom stays within this ratio of the zoom it was drawn at. */
const BITMAP_K_TOLERANCE = 1.01;
/** New bitmaps drawn per frame; cards beyond it are drawn directly that frame. */
const BITMAP_BUILDS_PER_FRAME = 32;

/**
 * Card bitmaps keyed by node, tier, dim state, colour mode, and spotlight scale bucket.
 * Used while the map moves so each card is one drawImage. Least recently used entries go
 * first once the pixel budget is spent.
 */
export class CardBitmapCache {
	private entries = new Map<string, CardBitmap>();
	private pixels = 0;
	private supported: boolean | null = null;
	builds = 0;
	scale = 1;

	// ponytail: 12M backing pixels (about 48 MB); lower it if phones drop canvases.
	constructor(private readonly budgetPx = 12_000_000) {}

	clear(): void {
		this.entries.clear();
		this.pixels = 0;
	}

	/** One probe: jsdom has no 2D context and logs on every getContext call. */
	private available(): boolean {
		if (this.supported === null) {
			try {
				this.supported =
					typeof document !== "undefined" &&
					document.createElement("canvas").getContext("2d") !== null;
			} catch {
				this.supported = false;
			}
		}
		return this.supported;
	}

	get(key: string, k: number): HTMLCanvasElement | null {
		const hit = this.entries.get(key);
		if (!hit) return null;
		const ratio = k / hit.k;
		if (ratio > BITMAP_K_TOLERANCE || ratio < 1 / BITMAP_K_TOLERANCE) {
			return null;
		}
		this.entries.delete(key);
		this.entries.set(key, hit);
		return hit.canvas;
	}

	build(
		key: string,
		k: number,
		sw: number,
		sh: number,
		paint: (ctx: CanvasRenderingContext2D) => void,
	): HTMLCanvasElement | null {
		if (this.builds >= BITMAP_BUILDS_PER_FRAME || !this.available()) {
			return null;
		}
		const w = Math.max(1, Math.ceil(sw * this.scale));
		const h = Math.max(1, Math.ceil(sh * this.scale));
		const canvas = document.createElement("canvas");
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		this.builds++;
		ctx.setTransform(w / sw, 0, 0, h / sh, 0, 0);
		paint(ctx);

		const old = this.entries.get(key);
		if (old) {
			this.pixels -= old.px;
			this.entries.delete(key);
		}
		this.entries.set(key, { canvas, k, px: w * h });
		this.pixels += w * h;
		for (const [oldKey, entry] of this.entries) {
			if (this.pixels <= this.budgetPx || oldKey === key) break;
			this.entries.delete(oldKey);
			this.pixels -= entry.px;
		}
		return canvas;
	}
}

/** Host only: a Popcorn not approved yet, or a conversation on the host's own text. */
function isUnverified(node: RenderNode, index: MapIndex): boolean {
	if (node.note || node.type === "project") return false;
	if (node.type === "popcorn") {
		const pop = index.popcorns.get(node.id);
		return pop ? popcornVerification(index, pop) === "unverified" : false;
	}
	const conv = index.conversations.get(node.id);
	return conv ? conversationVerification(index, conv) === "unverified" : false;
}

function strokeOutline(
	ctx: CanvasRenderingContext2D,
	left: number,
	top: number,
	sw: number,
	sh: number,
	tokens: CanvasTokens,
	outlineWidth: number,
): void {
	ctx.strokeStyle = tokens.action;
	ctx.lineWidth = outlineWidth;
	ctx.strokeRect(
		left + outlineWidth * 0.5,
		top + outlineWidth * 0.5,
		sw - outlineWidth,
		sh - outlineWidth,
	);
}

/**
 * Fill, rules and content of one card at (left, top), clipped to the card.
 * Dimmed cards fill with an opaque pre-blended colour so lines behind them never show
 * through, then draw borders, icons and text at a muted alpha on top.
 */
function paintCardBody(
	ctx: CanvasRenderingContext2D,
	node: RenderNode,
	left: number,
	top: number,
	sw: number,
	sh: number,
	effectiveK: number,
	content: CardContent,
	colorBy: ColorBy,
	dim: Dim,
	baseAlpha: number,
	index: MapIndex,
	labels: EngineLabels,
	tokens: CanvasTokens,
	sprites: KindSpriteCache,
	wrapCache: TextWrapCache,
	conversationTints: ReadonlyMap<string, string> | null,
	outlineWidth: number,
): void {
	const unverified = isUnverified(node, index);
	const fullTint = cardTint(node, colorBy, index, tokens, conversationTints);
	const tint = unverified
		? mixColor(fullTint, tokens.background, UNVERIFIED_FILL)
		: fullTint;
	const fillMix = dim === "dim" ? DIM_ALPHA : dim === "faint" ? FAINT_ALPHA : 1;
	const contentAlpha =
		baseAlpha *
		(dim === "dim"
			? DIM_CONTENT_ALPHA
			: dim === "faint"
				? FAINT_CONTENT_ALPHA
				: 1);
	const muted = (color: string) =>
		fillMix < 1 ? mixColor(color, tokens.background, fillMix) : color;

	let contentTop = top;
	let contentH = sh;

	ctx.globalAlpha = baseAlpha;

	if (node.type !== "popcorn") {
		// Distinct Conversation (and project) card: paper surface with a heavier top band (~6 map px).
		const surfaceFill = muted(tokens.surface);
		const bandFill = muted(tint);
		const bandH = Math.min(
			sh * 0.25,
			Math.max(2, Math.round(CONVERSATION_BAND_MAP_PX * effectiveK)),
		);

		ctx.fillStyle = surfaceFill;
		ctx.fillRect(left, top, sw, sh);

		ctx.fillStyle = bandFill;
		ctx.fillRect(left, top, sw, bandH);

		contentTop = top + bandH;
		contentH = Math.max(0, sh - bandH);
	} else {
		// Popcorn card: tinted tag card (opaque pre-blended fill when dimmed).
		ctx.fillStyle = muted(tint);
		ctx.fillRect(left, top, sw, sh);
	}

	// Top and bottom 1px rules in --app-control-rule; dashed in --app-muted when unverified.
	ctx.globalAlpha = contentAlpha;
	ctx.strokeStyle = unverified ? tokens.muted : tokens.controlRule;
	ctx.lineWidth = 1;
	if (unverified) ctx.setLineDash(UNVERIFIED_DASH);
	const topY = Math.round(top) + 0.5;
	const botY = Math.round(top + sh) - 0.5;
	ctx.beginPath();
	ctx.moveTo(left, topY);
	ctx.lineTo(left + sw, topY);
	ctx.moveTo(left, botY);
	ctx.lineTo(left + sw, botY);
	ctx.stroke();
	if (unverified) ctx.setLineDash([]);

	if (outlineWidth > 0) {
		ctx.globalAlpha = baseAlpha;
		strokeOutline(ctx, left, top, sw, sh, tokens, outlineWidth);
	}

	// The far band: a plain colour block.
	if (content === "block") return;

	// Clip card interior so text never overflows the square.
	ctx.beginPath();
	ctx.rect(left, top, sw, sh);
	ctx.clip();

	ctx.globalAlpha = contentAlpha;

	if (node.type === "popcorn") {
		const pop = node.note ?? index.popcorns.get(node.id);
		if (pop) {
			drawPopcornContent(
				ctx,
				pop,
				left,
				contentTop,
				sw,
				contentH,
				content,
				effectiveK,
				index,
				labels,
				tokens,
				sprites,
				wrapCache,
			);
		}
		return;
	}
	// Only point cards have a compact face.
	if (content === "compact") return;
	if (node.type === "project") {
		const project = index.projects.get(node.id);
		if (project) {
			drawProjectContent(
				ctx,
				project,
				left,
				contentTop,
				sw,
				contentH,
				content,
				index,
				labels,
				tokens,
				wrapCache,
			);
		}
	} else {
		const conv = index.conversations.get(node.id);
		if (conv) {
			drawConversationContent(
				ctx,
				conv,
				left,
				contentTop,
				sw,
				contentH,
				content,
				index,
				labels,
				tokens,
				sprites,
				wrapCache,
			);
		}
	}
}

function drawCard(
	ctx: CanvasRenderingContext2D,
	node: RenderNode,
	drawX: number,
	drawY: number,
	scale: number,
	box: CardBox,
	cam: Camera,
	cardTier: Tier,
	colorBy: ColorBy,
	dim: Dim,
	index: MapIndex,
	labels: EngineLabels,
	tokens: CanvasTokens,
	sprites: KindSpriteCache,
	wrapCache: TextWrapCache,
	conversationTints: ReadonlyMap<string, string> | null,
	bitmaps: CardBitmapCache | null,
	bucketAlpha: number,
	outlineWidth: number,
	compact = false,
): void {
	const alpha = Math.max(0, Math.min(1, bucketAlpha * node.alpha));
	if (alpha <= 0.01) return;

	const effectiveK = cam.k * scale;
	const sw = box.w * effectiveK;
	const sh = box.h * effectiveK;
	const left = drawX * cam.k + cam.x - sw * 0.5;
	const top = drawY * cam.k + cam.y - sh * 0.5;
	const content = cardContent(cardTier, sw, compact);

	if (bitmaps) {
		const key = cardBitmapKey(node.id, content, dim, colorBy, scale);
		const bitmap =
			bitmaps.get(key, cam.k) ??
			bitmaps.build(key, cam.k, sw, sh, (off) =>
				paintCardBody(
					off,
					node,
					0,
					0,
					sw,
					sh,
					effectiveK,
					content,
					colorBy,
					dim,
					1,
					index,
					labels,
					tokens,
					sprites,
					wrapCache,
					conversationTints,
					0,
				),
			);
		if (bitmap) {
			ctx.globalAlpha = alpha;
			ctx.drawImage(bitmap, left, top, sw, sh);
			if (outlineWidth > 0) {
				strokeOutline(ctx, left, top, sw, sh, tokens, outlineWidth);
			}
			return;
		}
	}

	ctx.save();
	paintCardBody(
		ctx,
		node,
		left,
		top,
		sw,
		sh,
		effectiveK,
		content,
		colorBy,
		dim,
		alpha,
		index,
		labels,
		tokens,
		sprites,
		wrapCache,
		conversationTints,
		outlineWidth,
	);
	ctx.restore();
}

export function markerRadius(box: CardBox, k: number, minimum = 3) {
	return Math.max(minimum, Math.min(18, box.h * k * 0.43));
}

/** The drawing and pointer layers switch shape at the same width. */
export function showsDot(type: NodeType, width: number) {
	return (
		width < (type === "conversation" ? CARD_TITLE_MIN_PX : MARKER_TEXT_MIN_PX)
	);
}

type NodeView = Pick<
	EngineView,
	| "highlightIds"
	| "highlightEdges"
	| "linkedIds"
	| "focusIds"
	| "matchIds"
	| "selectedId"
	| "belowHorizon"
	| "colorBy"
	| "compactPoints"
	| "markers"
> & {
	/** A moving layout can show conversations as dots alongside points. */
	markerFloor?: number;
	nearbyIds?: ReadonlySet<string>;
};

/**
 * Sorts visible nodes into draw buckets (dimmed, normal, filter match, hovered, selected,
 * enlarged spotlit) using reused arrays, draws them back-to-front, and records the exact
 * drawn rectangles (including enlarged spotlit bounds) for backwards hit testing.
 */
export function drawNodes(
	ctx: CanvasRenderingContext2D,
	renderNodes: Iterable<RenderNode>,
	view: NodeView,
	hoveredId: string | null,
	index: MapIndex,
	labels: EngineLabels,
	cam: Camera,
	stage: Size,
	tier: Tier,
	boxes: CardBoxes,
	tokens: CanvasTokens,
	sprites: KindSpriteCache,
	wrapCache: TextWrapCache,
	buckets: NodeBuckets,
	drawnOut: DrawnCard[],
	bitmaps: CardBitmapCache | null = null,
	spotlights: ReadonlyMap<string, SpotlightPlacement> | null = null,
	conversationTints: ReadonlyMap<string, string> | null = null,
): void {
	if (bitmaps) bitmaps.builds = 0;
	buckets.dimmed.length = 0;
	buckets.faint.length = 0;
	buckets.normal.length = 0;
	buckets.matched.length = 0;
	buckets.hovered.length = 0;
	buckets.selected.length = 0;
	buckets.spotlit.length = 0;
	drawnOut.length = 0;

	const focusSet =
		view.focusIds && view.focusIds.size > 0 ? view.focusIds : null;
	const highlightSet = view.highlightIds.size > 0 ? view.highlightIds : null;
	const filterSet = view.matchIds;
	const edgeEndSet =
		view.highlightEdges.length > 0
			? new Set<string>(view.highlightEdges.flatMap((e) => [e.a, e.b]))
			: null;
	const linkedSet =
		view.linkedIds && view.linkedIds.size > 0 ? view.linkedIds : null;
	const hasFocusDim =
		focusSet !== null || highlightSet !== null || linkedSet !== null;
	const hideBelow = view.belowHorizon === "hide";

	for (const node of renderNodes) {
		if (node.alpha <= 0.01) continue;
		if (hideBelow && node.below) continue;
		const box = node.type === "popcorn" ? boxes.popcorn : boxes.conversation;
		const placement = spotlights?.get(node.id);
		const isEnlargedSpotlit =
			placement !== undefined && placement.scale > 1.001;
		// A placement at scale 1 is a neighbour moved aside for an enlarged card.
		const drawX = placement ? placement.x : node.x;
		const drawY = placement ? placement.y : node.y;
		const scale = isEnlargedSpotlit ? placement.scale : 1;

		const sw = box.w * scale * cam.k;
		const sh = box.h * scale * cam.k;
		const sx = drawX * cam.k + cam.x;
		const sy = drawY * cam.k + cam.y;

		if (
			sx + sw * 0.5 < -CULL_PAD ||
			sx - sw * 0.5 > stage.w + CULL_PAD ||
			sy + sh * 0.5 < -CULL_PAD ||
			sy - sh * 0.5 > stage.h + CULL_PAD
		) {
			continue;
		}

		if (isEnlargedSpotlit) {
			buckets.spotlit.push(node);
		} else if (view.selectedId === node.id) {
			buckets.selected.push(node);
		} else if (hoveredId === node.id) {
			buckets.hovered.push(node);
		} else if (filterSet !== null) {
			if (filterSet.has(node.id) || edgeEndSet?.has(node.id)) {
				buckets.matched.push(node);
			} else if (linkedSet?.has(node.id)) {
				buckets.faint.push(node);
			} else {
				buckets.dimmed.push(node);
			}
		} else if (hasFocusDim) {
			if (
				focusSet?.has(node.id) ||
				highlightSet?.has(node.id) ||
				edgeEndSet?.has(node.id)
			) {
				buckets.normal.push(node);
			} else if (linkedSet?.has(node.id)) {
				buckets.faint.push(node);
			} else {
				buckets.dimmed.push(node);
			}
		} else {
			buckets.normal.push(node);
		}
	}

	const emitBucket = (
		list: readonly RenderNode[],
		dim: Dim,
		respectBelow: boolean,
		outlineWidth: number,
	) => {
		for (const node of list) {
			const box = node.type === "popcorn" ? boxes.popcorn : boxes.conversation;
			const bucketAlpha =
				dim !== "dim" && respectBelow && node.below ? BELOW_ALPHA : 1;
			const moved = spotlights?.get(node.id);
			const x = moved ? moved.x : node.x;
			const y = moved ? moved.y : node.y;
			const local = view.markerFloor !== undefined;
			const isMarker = local || (view.markers && node.type === "popcorn");
			const highlighted =
				local && (view.nearbyIds?.has(node.id) || focusSet?.has(node.id));
			const stroke = highlighted ? Math.max(outlineWidth, 2) : outlineWidth;
			const marked = view.markers?.has(node.id);
			if (isMarker && showsDot(node.type, box.w * cam.k)) {
				const sx = x * cam.k + cam.x;
				const sy = y * cam.k + cam.y;
				const radius = markerRadius(box, cam.k, view.markerFloor);
				const kind = index.popcorns.get(node.id)?.kind;
				const sprite = node.note
					? sprites.getNamed(node.note.icon)
					: node.type === "conversation"
						? sprites.getNamed("conversation")
						: (kind && sprites.get(kind)) || sprites.getNamed("popcorn");
				ctx.save();
				ctx.globalAlpha =
					node.alpha *
					bucketAlpha *
					(local && dim === "dim" ? DIM_CONTENT_ALPHA : 1);
				ctx.beginPath();
				ctx.arc(sx, sy, radius, 0, Math.PI * 2);
				// Compact markers keep their identity colour as the icon comes into view.
				ctx.fillStyle = marked
					? tokens.actionTint
					: local
						? cardTint(node, view.colorBy, index, tokens, conversationTints)
						: view.colorBy === "kind" && kind
							? tokens.tags[kindColorToken(kind)]
							: tokens.surface;
				ctx.fill();
				if (isUnverified(node, index)) ctx.setLineDash([3, 3]);
				ctx.lineWidth = Math.max(marked ? 2.5 : 1.5, stroke);
				ctx.strokeStyle =
					marked || highlighted
						? tokens.action
						: outlineWidth
							? tokens.text
							: tokens.controlRule;
				ctx.stroke();
				if (isUnverified(node, index)) ctx.setLineDash([]);
				if (view.selectedId === node.id) {
					ctx.beginPath();
					ctx.arc(sx, sy, radius + 4, 0, Math.PI * 2);
					ctx.lineWidth = 2;
					ctx.strokeStyle = tokens.text;
					ctx.stroke();
				}
				if (radius >= (local ? 5 : 10) && sprite) {
					const size = radius * (radius < 8 ? 1.45 : 1.25);
					ctx.drawImage(sprite, sx - size / 2, sy - size / 2, size, size);
				}
				ctx.restore();
			} else {
				drawCard(
					ctx,
					node,
					x,
					y,
					1,
					box,
					cam,
					tier,
					view.colorBy,
					dim,
					index,
					labels,
					tokens,
					sprites,
					wrapCache,
					conversationTints,
					bitmaps,
					bucketAlpha,
					marked ? Math.max(3, stroke) : stroke,
					node.type === "popcorn" && (isMarker || view.compactPoints),
				);
			}
			drawnOut.push({
				h: box.h,
				id: node.id,
				type: node.type,
				w: box.w,
				x,
				y,
			});
		}
	};

	emitBucket(buckets.dimmed, "dim", false, 0);
	emitBucket(buckets.faint, "faint", true, 0);
	emitBucket(buckets.normal, "lit", true, 0);
	emitBucket(buckets.matched, "lit", true, 0);
	emitBucket(buckets.hovered, "lit", false, 2);
	emitBucket(buckets.selected, "lit", false, 2.5);

	// Enlarged spotlit cards draw last (on top), fully opaque, at readable content tier.
	if (buckets.spotlit.length > 0 && spotlights) {
		const drawSpotlit = (node: RenderNode, outlineWidth: number) => {
			const placement = spotlights.get(node.id);
			if (!placement) return;
			const box = node.type === "popcorn" ? boxes.popcorn : boxes.conversation;
			const scale = placement.scale;
			const cardTier = spotlightContentTier(cam.k, tier, scale);
			drawCard(
				ctx,
				node,
				placement.x,
				placement.y,
				scale,
				box,
				cam,
				cardTier,
				view.colorBy,
				"lit",
				index,
				labels,
				tokens,
				sprites,
				wrapCache,
				conversationTints,
				bitmaps,
				1,
				outlineWidth,
			);
			drawnOut.push({
				h: box.h * scale,
				id: node.id,
				type: node.type,
				w: box.w * scale,
				x: placement.x,
				y: placement.y,
			});
		};

		for (const node of buckets.spotlit) {
			if (node.id !== hoveredId && node.id !== view.selectedId) {
				drawSpotlit(node, 0);
			}
		}
		for (const node of buckets.spotlit) {
			if (node.id === hoveredId && node.id !== view.selectedId) {
				drawSpotlit(node, 2);
			}
		}
		for (const node of buckets.spotlit) {
			if (node.id === view.selectedId) {
				drawSpotlit(node, 2.5);
			}
		}
	}

	ctx.globalAlpha = 1;
}
