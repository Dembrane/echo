import type { EntityMode, Guide, MapIndex, MapPoint } from "../types";
import {
	bestFit,
	estimateColumnHeaderH,
	GROUP_GAP,
	GROUP_PAD,
	upTo,
} from "./columns";
import type { CardBoxes } from "./compute";

/** The most Popcorns across one conversation's frame. */
const MAX_POP_COLS = 6;

function resolveConversationOrder(
	index: MapIndex,
	order: readonly string[],
): string[] {
	const seen = new Set<string>();
	const ordered: string[] = [];
	for (const id of order) {
		if (index.conversations.has(id) && !seen.has(id)) {
			seen.add(id);
			ordered.push(id);
		}
	}
	const rest = [...index.conversations.values()]
		.filter((c) => !seen.has(c.id))
		.sort(
			(a, b) =>
				a.createdAt.localeCompare(b.createdAt) || a.code.localeCompare(b.code),
		);
	for (const c of rest) ordered.push(c.id);
	return ordered;
}

/**
 * Conversations frames grid, oldest first:
 * - In Popcorns mode, each conversation is a frame with its Popcorns packed inside, as many
 *   across as makes the grid fill the map's shape best (at least 2).
 * - In Conversations mode, each frame holds its conversation card.
 * - In Both mode, the conversation card sits at the top of the frame body and its Popcorns
 *   pack directly below it inside the same frame.
 */
export function computeConversationFrames(
	index: MapIndex,
	order: readonly string[],
	mode: EntityMode,
	boxes: CardBoxes,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const guides: Guide[] = [];
	const convIds = resolveConversationOrder(index, order);
	if (convIds.length === 0) return { guides, positions };

	const popBox = boxes.popcorn;
	const convBox = boxes.conversation;
	if (mode === "conversations" && index.artifact.standaloneConversations) {
		const stepX = convBox.w + convBox.gap;
		const stepY = convBox.h + convBox.gap;
		const n = convIds.length;
		const cols = bestFit(upTo(n), (count) => ({
			h: Math.ceil(n / count) * stepY,
			w: count * stepX,
		}));
		const rows = Math.ceil(n / cols);
		convIds.forEach((id, i) => {
			positions.set(id, {
				x:
					((i % cols) -
						(Math.min(cols, n - Math.floor(i / cols) * cols) - 1) / 2) *
					stepX,
				y: (Math.floor(i / cols) - (rows - 1) / 2) * stepY,
			});
		});
		return { guides, positions };
	}
	const pad = GROUP_PAD;
	const innerGap = Math.max(popBox.gap, convBox.gap);

	// Popcorns across a frame and frames across the grid: the pair whose grid fills the map's
	// shape best, so the frames are wide and few rows tall rather than a tall strip.
	const measureAt = (popCols: number) => {
		const popGridW = popCols * popBox.w + (popCols - 1) * popBox.gap;
		// Keep frameW wide enough across all three modes that long conversation titles wrap
		// cleanly inside 3 lines without ellipsis, and grid widths stay steady during morphs.
		const frameW = Math.max(popGridW, convBox.w) + pad * 2;
		const frames = convIds.map((convId) => {
			const conv = index.conversations.get(convId);
			const label = conv
				? `${conv.code} · ${conv.title || `Conversation ${conv.code}`}`
				: "";
			const headerH = estimateColumnHeaderH(label, frameW);
			const popIds = index.conversationMembers.get(convId) ?? [];
			const popRows = Math.ceil(popIds.length / popCols);
			const popsH = popRows * popBox.h + Math.max(0, popRows - 1) * popBox.gap;
			const bodyH =
				mode === "popcorns"
					? Math.max(popBox.h, popsH) + pad
					: mode === "conversations"
						? convBox.h + pad
						: // Both: Conversation card on top, Popcorns below it.
							convBox.h + (popRows > 0 ? innerGap + popsH : 0) + pad;
			return { bodyH, convId, headerH, popIds };
		});
		const sizeFor = (candidate: number) => {
			const rows = Math.ceil(frames.length / candidate);
			const w = candidate * frameW + Math.max(0, candidate - 1) * GROUP_GAP;
			let h = Math.max(0, rows - 1) * GROUP_GAP;
			for (let r = 0; r < rows; r++) {
				let rh = 0;
				let rb = 0;
				for (let c = 0; c < candidate; c++) {
					const f = frames[r * candidate + c];
					if (!f) break;
					rh = Math.max(rh, f.headerH);
					rb = Math.max(rb, f.bodyH);
				}
				h += rh + rb;
			}
			return { h, w };
		};
		const gridCols = bestFit(upTo(frames.length), sizeFor);
		return { frames, frameW, gridCols, popCols, ...sizeFor(gridCols) };
	};
	const { frameW, frames, gridCols, popCols } = measureAt(
		mode === "conversations"
			? 2
			: bestFit(upTo(MAX_POP_COLS).slice(1), (c) => measureAt(c)),
	);

	const gridRows = Math.ceil(frames.length / gridCols);
	const rowHeaderHeights: number[] = [];
	const rowHeights: number[] = [];

	for (let r = 0; r < gridRows; r++) {
		let maxHeaderH = 0;
		let maxBodyH = 0;
		for (let c = 0; c < gridCols; c++) {
			const f = frames[r * gridCols + c];
			if (!f) break;
			maxHeaderH = Math.max(maxHeaderH, f.headerH);
			maxBodyH = Math.max(maxBodyH, f.bodyH);
		}
		rowHeaderHeights.push(maxHeaderH);
		rowHeights.push(maxHeaderH + maxBodyH);
	}

	const totalW = gridCols * frameW + Math.max(0, gridCols - 1) * GROUP_GAP;
	const totalH =
		rowHeights.reduce((sum, h) => sum + h, 0) +
		Math.max(0, gridRows - 1) * GROUP_GAP;

	let cursorY = -totalH / 2;
	for (let r = 0; r < gridRows; r++) {
		const rowHeaderH = rowHeaderHeights[r];
		const rowH = rowHeights[r];
		let cursorX = -totalW / 2;

		for (let c = 0; c < gridCols; c++) {
			const f = frames[r * gridCols + c];
			if (!f) break;

			guides.push({
				conversationId: f.convId,
				h: rowH,
				headerH: rowHeaderH,
				type: "frame",
				w: frameW,
				x: cursorX,
				y: cursorY,
			});

			const bodyTop = cursorY + rowHeaderH;
			const popStartX = cursorX + pad + popBox.w / 2;
			const convX = cursorX + pad + convBox.w / 2;

			if (mode === "popcorns") {
				const startY = bodyTop + popBox.h / 2;
				for (let i = 0; i < f.popIds.length; i++) {
					const col = i % popCols;
					const row = Math.floor(i / popCols);
					positions.set(f.popIds[i], {
						x: popStartX + col * (popBox.w + popBox.gap),
						y: startY + row * (popBox.h + popBox.gap),
					});
				}
			} else if (mode === "conversations") {
				positions.set(f.convId, {
					x: convX,
					y: bodyTop + convBox.h / 2,
				});
			} else {
				positions.set(f.convId, {
					x: convX,
					y: bodyTop + convBox.h / 2,
				});
				const popStartY = bodyTop + convBox.h + innerGap + popBox.h / 2;
				for (let i = 0; i < f.popIds.length; i++) {
					const col = i % popCols;
					const row = Math.floor(i / popCols);
					positions.set(f.popIds[i], {
						x: popStartX + col * (popBox.w + popBox.gap),
						y: popStartY + row * (popBox.h + popBox.gap),
					});
				}
			}

			cursorX += frameW + GROUP_GAP;
		}
		cursorY += rowH + GROUP_GAP;
	}

	return { guides, positions };
}
