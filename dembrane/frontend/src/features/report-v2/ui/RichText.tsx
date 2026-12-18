import { parseRichText } from "../model/richText";
import type { ReportIndex, Selection } from "../types";
import { themeTagVar } from "./labels";
import classes from "./RichText.module.css";

export interface RichTextProps {
	text: string;
	index: ReportIndex;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
	className?: string;
}

export function RichText({
	text,
	index,
	onSelect,
	onHoverNode,
	className,
}: RichTextProps) {
	const paragraphs = parseRichText(text, index);
	if (paragraphs.length === 0) return null;

	let pOffset = 0;
	const keyedParagraphs = paragraphs.map((segments) => {
		const pKey = `p-${pOffset}`;
		let sOffset = pOffset;
		const keyedSegments = segments.map((seg) => {
			const sKey =
				seg.type === "text" ? `t-${sOffset}` : `r-${sOffset}-${seg.code}`;
			sOffset += seg.type === "text" ? seg.text.length : seg.label.length + 1;
			return { key: sKey, seg };
		});
		pOffset = sOffset + 2;
		return { key: pKey, segments: keyedSegments };
	});

	return (
		<div className={className}>
			{keyedParagraphs.map(({ key, segments }) => (
				<p className={classes.paragraph} key={key}>
					{segments.map(({ key: segKey, seg }) => {
						if (seg.type === "text") {
							return <span key={segKey}>{seg.text}</span>;
						}
						const theme =
							seg.ref.type === "theme"
								? index.themes.get(seg.ref.id)
								: undefined;
						// A theme lights its cards on the map, like a Popcorn or a conversation.
						const nodeId =
							seg.ref.type === "popcorn" ||
							seg.ref.type === "conversation" ||
							seg.ref.type === "theme"
								? seg.ref.id
								: null;
						// A link, not a button: buttons cannot wrap across lines, so a long label
						// would break the sentence. The href is the node's deep link.
						return (
							<a
								className={classes.refButton}
								href={seg.ref.type === "theme" ? "#" : `#node=${seg.code}`}
								key={segKey}
								onBlur={nodeId ? () => onHoverNode?.(null) : undefined}
								onClick={(event) => {
									event.preventDefault();
									onSelect(seg.ref);
								}}
								onFocus={nodeId ? () => onHoverNode?.(nodeId) : undefined}
								onMouseEnter={nodeId ? () => onHoverNode?.(nodeId) : undefined}
								onMouseLeave={nodeId ? () => onHoverNode?.(null) : undefined}
								style={
									theme
										? { backgroundColor: themeTagVar(theme.colorToken) }
										: undefined
								}
							>
								{seg.label}
							</a>
						);
					})}
				</p>
			))}
		</div>
	);
}
