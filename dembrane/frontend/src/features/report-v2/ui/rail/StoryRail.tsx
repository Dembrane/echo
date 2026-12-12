import { t } from "@lingui/core/macro";
import { Button } from "@mantine/core";
import {
	CaretLeftIcon,
	CaretRightIcon,
	ShuffleIcon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useRef } from "react";
import { useReportV2Catalog } from "../../i18n";
import type { ReportIndex, Selection } from "../../types";
import { fallbackChapterCopy, themeTagVar } from "../labels";
import { RichText } from "../RichText";
import classes from "./Rail.module.css";
import { ReportCover } from "./ReportCover";

const TOP_LOCK_PX = 16;
const JUMP_SUPPRESS_MS = 450;
const TRIGGER_RATIO = 0.2;

export interface StoryRailProps {
	index: ReportIndex;
	activeChapter: number | null;
	onChapterChange: (chapterIndex: number | null) => void;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
	onSurprise: () => void;
	onShowWholeMap: () => void;
}

export function StoryRail({
	index,
	activeChapter,
	onChapterChange,
	onSelect,
	onHoverNode,
	onSurprise,
	onShowWholeMap,
}: StoryRailProps) {
	useReportV2Catalog();
	const chapters = index.artifact.chapters;
	// The standard introduction only repeats the counts on the cover.
	// Keep any authored introduction as the next card. Chapter links and
	// map cues continue to use the original index in the saved report.
	const intro = chapters[0];
	const countsOnly = intro?.template === "intro" && !intro.title && !intro.body;
	const offset = countsOnly ? 0 : 1;
	const total = chapters.length + offset;
	const activeCard =
		activeChapter === null || !intro ? 0 : activeChapter + offset;
	const onCardChange = useCallback(
		(card: number) => onChapterChange(card === 0 ? null : card - offset),
		[onChapterChange, offset],
	);
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const sectionRefs = useRef<(HTMLElement | null)[]>([]);
	const suppressUntilRef = useRef(0);
	const rafRef = useRef<number | null>(null);
	const activeCardRef = useRef(activeCard);
	activeCardRef.current = activeCard;
	const initialScrollDoneRef = useRef(false);

	useEffect(() => {
		if (initialScrollDoneRef.current) return;
		initialScrollDoneRef.current = true;
		if (activeCard <= 0) return;
		const el = sectionRefs.current[activeCard];
		if (el && typeof el.scrollIntoView === "function") {
			suppressUntilRef.current = performance.now() + JUMP_SUPPRESS_MS;
			el.scrollIntoView({ behavior: "auto", block: "start" });
		}
	}, [activeCard]);

	const jumpToCard = useCallback(
		(nextIndex: number) => {
			if (nextIndex < 0 || nextIndex >= total) return;
			suppressUntilRef.current = performance.now() + JUMP_SUPPRESS_MS;
			onCardChange(nextIndex);
			const el = sectionRefs.current[nextIndex];
			if (el && typeof el.scrollIntoView === "function") {
				const reduced = globalThis.matchMedia?.(
					"(prefers-reduced-motion: reduce)",
				).matches;
				el.scrollIntoView({
					behavior: reduced ? "auto" : "smooth",
					block: "start",
				});
			}
		},
		[total, onCardChange],
	);

	useEffect(() => {
		const container = scrollRef.current;
		if (!container || total <= 1) return;

		const handleScroll = () => {
			if (rafRef.current !== null) return;
			rafRef.current = window.requestAnimationFrame(() => {
				rafRef.current = null;
				if (performance.now() < suppressUntilRef.current) return;

				if (container.scrollTop <= TOP_LOCK_PX) {
					if (activeCardRef.current !== 0) {
						onCardChange(0);
					}
					return;
				}

				const railRect = container.getBoundingClientRect();
				const firstHeight =
					sectionRefs.current[0]?.getBoundingClientRect().height ?? 0;
				const baseOffset = railRect.height * TRIGGER_RATIO;
				// Keep a short cover active on the first small scroll.
				const triggerOffset =
					firstHeight > 0
						? Math.min(baseOffset, firstHeight * 0.75)
						: baseOffset;
				const triggerY = railRect.top + triggerOffset;

				let nextActive = 0;
				for (let i = 0; i < total; i += 1) {
					const el = sectionRefs.current[i];
					if (!el) continue;
					const rect = el.getBoundingClientRect();
					if (rect.top <= triggerY) {
						nextActive = i;
					} else {
						break;
					}
				}
				if (nextActive !== activeCardRef.current) {
					onCardChange(nextActive);
				}
			});
		};

		container.addEventListener("scroll", handleScroll, { passive: true });
		return () => {
			container.removeEventListener("scroll", handleScroll);
			if (rafRef.current !== null) {
				window.cancelAnimationFrame(rafRef.current);
				rafRef.current = null;
			}
		};
	}, [total, onCardChange]);

	const progressPct = ((activeCard + 1) / total) * 100;

	return (
		<>
			<div className={classes.progressTrack}>
				<div
					className={classes.progressFill}
					style={{ width: `${progressPct}%` }}
				/>
			</div>
			<div className={classes.storyBar}>
				<span
					className={classes.chapterCounter}
					data-testid="report-v2-chapter-counter"
				>
					{`${activeCard + 1} / ${total}`}
				</span>
				<div className={classes.chapterNav}>
					<Button
						aria-label={t`Previous chapter`}
						data-testid="report-v2-chapter-prev"
						disabled={activeCard <= 0}
						onClick={() => jumpToCard(activeCard - 1)}
						size="xs"
						variant="outline"
					>
						<CaretLeftIcon size={16} />
					</Button>
					<Button
						aria-label={t`Next chapter`}
						data-testid="report-v2-chapter-next"
						disabled={activeCard >= total - 1}
						onClick={() => jumpToCard(activeCard + 1)}
						size="xs"
						variant="outline"
					>
						<CaretRightIcon size={16} />
					</Button>
				</div>
			</div>

			<div
				className={classes.scrollArea}
				data-testid="report-v2-story-rail"
				ref={scrollRef}
			>
				<section
					className={classes.chapter}
					data-active={activeCard === 0}
					data-testid="report-v2-cover"
					ref={(el) => {
						sectionRefs.current[0] = el;
					}}
				>
					<ReportCover meta={index.artifact.meta} />
				</section>
				{chapters.map((chapter, idx) => {
					const card = idx + offset;
					if (card === 0) return null;
					const fallback =
						chapter.title === null || chapter.body === null
							? fallbackChapterCopy(chapter, index)
							: null;
					const title = chapter.title ?? fallback?.title ?? "";
					const body = chapter.body ?? fallback?.body ?? "";
					const isLast = idx === chapters.length - 1;

					return (
						<section
							className={classes.chapter}
							data-active={card === activeCard}
							data-testid={`report-v2-chapter-${chapter.id}`}
							key={chapter.id}
							ref={(el) => {
								sectionRefs.current[card] = el;
							}}
						>
							<h2 className={classes.chapterHeading}>{title}</h2>
							<RichText
								index={index}
								onHoverNode={onHoverNode}
								onSelect={onSelect}
								text={body}
							/>

							{isLast ? (
								<>
									<div className={classes.finaleActions}>
										<Button
											data-testid="report-v2-surprise-me"
											leftSection={<ShuffleIcon size={16} />}
											onClick={onSurprise}
											size="sm"
											variant="outline"
										>
											{t`Surprise me`}
										</Button>
										<Button
											data-testid="report-v2-show-whole-map"
											onClick={onShowWholeMap}
											size="sm"
											variant="subtle"
										>
											{t`Show the whole map`}
										</Button>
									</div>

									{index.artifact.themes.length > 0 ? (
										<div className={classes.themeGrid}>
											{index.artifact.themes.map((theme) => (
												<button
													className={classes.themeCard}
													data-testid={`report-v2-theme-card-${theme.id}`}
													key={theme.id}
													onBlur={() => onHoverNode?.(null)}
													onClick={() =>
														onSelect({ id: theme.id, type: "theme" })
													}
													onFocus={() => onHoverNode?.(theme.id)}
													onMouseEnter={() => onHoverNode?.(theme.id)}
													onMouseLeave={() => onHoverNode?.(null)}
													type="button"
												>
													<span
														className={classes.themeTag}
														style={{
															backgroundColor: themeTagVar(theme.colorToken),
														}}
													>
														{theme.title}
													</span>
													<span className={classes.metaText}>
														{t`${theme.popcornIds.length} Popcorns · ${theme.conversationIds.length} conversations`}
													</span>
												</button>
											))}
										</div>
									) : null}
								</>
							) : null}
						</section>
					);
				})}
			</div>
		</>
	);
}
