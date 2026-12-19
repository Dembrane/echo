import { useLingui } from "@lingui/react/macro";
import { useReportV2Catalog } from "../../i18n";
import type { PopcornNode, ReportIndex, Theme } from "../../types";
import classes from "./Rail.module.css";
import type { ThemeRailProps } from "./ThemeRail";

/** The denominator is all conversations on the map, regardless of tab, filter,
 * or presence in this theme. A conversation can contain conflicting views. */
export function countPosition(theme: Theme, index: ReportIndex) {
	const position = theme.position;
	if (!position?.support.length) return null;
	const members = new Set(theme.popcornIds);
	const seen = new Set<string>();
	const resolve = (ids: string[]) => {
		const cards: PopcornNode[] = [];
		for (const id of ids) {
			const card = index.popcorns.get(id);
			if (
				!card?.verified ||
				!members.has(id) ||
				card.themeId !== theme.id ||
				seen.has(id) ||
				!index.conversations.has(card.conversationId)
			)
				return null;
			seen.add(id);
			cards.push(card);
		}
		return cards;
	};
	const supporting = resolve(position.support);
	const opposing = resolve(position.oppose);
	if (!supporting?.length || !opposing) return null;
	const yes = new Set(supporting.map((p) => p.conversationId));
	const no = new Set(opposing.map((p) => p.conversationId));
	const both = [...yes].filter((id) => no.has(id)).length;
	const support = yes.size - both;
	const oppose = no.size - both;
	const identified = support + oppose + both;
	if (identified < 2) return null;
	const total = index.conversations.size;
	const complete =
		position.complete &&
		!index.artifact.meta.capped &&
		theme.popcornIds.every((id) => index.popcorns.get(id)?.verified);
	const majority =
		complete && support * 2 > total
			? "support"
			: complete && oppose * 2 > total
				? "oppose"
				: null;
	return {
		both,
		complete,
		majority,
		oppose,
		opposing,
		other: total - identified,
		support,
		supporting,
		total,
	};
}

export function ThemeEvidence({
	theme,
	index,
	onSelect,
	onHoverNode,
}: Pick<ThemeRailProps, "theme" | "index" | "onSelect" | "onHoverNode">) {
	useReportV2Catalog();
	const { t } = useLingui();
	const result = countPosition(theme, index);
	if (!result) return null;
	const {
		supporting,
		opposing,
		support,
		oppose,
		both,
		other,
		total,
		complete,
		majority,
	} = result;

	// A sample cannot tell us which other conversations took no position.
	// Keep the numbers as text, and show proportions only with full coverage.
	const count = (amount: number) => (
		<dd>
			{complete && (
				<span className={classes.positionTrack} aria-hidden="true">
					<span style={{ width: `${(100 * amount) / total}%` }} />
				</span>
			)}
			<span style={{ minWidth: `${String(total).length}ch` }}>{amount}</span>
		</dd>
	);
	const source = (card: PopcornNode, full: boolean) => (
		<button
			className={full ? classes.statement : classes.sourceCode}
			key={card.id}
			type="button"
			onBlur={() => onHoverNode?.(null)}
			onClick={() => onSelect({ id: card.id, type: "popcorn" })}
			onFocus={() => onHoverNode?.(card.id)}
			onMouseEnter={() => onHoverNode?.(card.id)}
			onMouseLeave={() => onHoverNode?.(null)}
			aria-label={full ? undefined : `${card.code} · ${card.phrase}`}
			title={full ? undefined : card.phrase}
		>
			<span>{card.code}</span>
			{full && <span dir="auto">{card.phrase}</span>}
		</button>
	);

	return (
		<section className={classes.evidence}>
			<h3>
				{majority === "support"
					? t`Support in a majority of conversations`
					: majority === "oppose"
						? t`Opposition in a majority of conversations`
						: t`Positions in the report`}
			</h3>
			{majority === "oppose" && (
				<p className={classes.metaText}>{t`In support`}</p>
			)}
			{source(supporting[0], true)}
			{opposing.length > 0 && (
				<>
					<p className={classes.metaText}>
						{majority === "oppose" ? t`In opposition` : t`Counterpoint`}
					</p>
					{source(opposing[0], true)}
				</>
			)}
			{complete ? (
				<p
					className={classes.metaText}
				>{t`Across all ${total} conversations`}</p>
			) : (
				<p className={classes.sampleNote}>
					{t`Only a selection of the evidence was assessed. Other positions may be missing.`}
				</p>
			)}
			<dl className={classes.positionCounts}>
				<dt>{t`Support only`}</dt>
				{count(support)}
				<dt>{t`Opposition only`}</dt>
				{count(oppose)}
				{both > 0 && (
					<>
						<dt>{t`Both positions`}</dt>
						{count(both)}
					</>
				)}
				{complete && other > 0 && (
					<>
						<dt>{t`No position identified`}</dt>
						{count(other)}
					</>
				)}
			</dl>
			<p
				className={classes.metaText}
			>{t`A language model grouped confirmed Popcorns by position. Each conversation counts once, regardless of how many people spoke.`}</p>
			<details className={classes.positionSources}>
				<summary>{t`Check the evidence`}</summary>
				<p>{t`In support`}</p>
				<div className={classes.inlineMeta}>
					{supporting.map((card) => source(card, false))}
				</div>
				{opposing.length > 0 && (
					<>
						<p>{t`In opposition`}</p>
						<div className={classes.inlineMeta}>
							{opposing.map((card) => source(card, false))}
						</div>
					</>
				)}
			</details>
		</section>
	);
}
