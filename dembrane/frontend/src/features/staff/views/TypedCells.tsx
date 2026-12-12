import {
	CalendarBlank,
	Check,
	CheckSquare,
	CurrencyEur,
	Envelope,
	Hash,
	Link,
	ListBullets,
	Minus,
	Tag,
	TextAa,
} from "@phosphor-icons/react";
import { hasOwn } from "@/lib/hasOwn";
import { formatEur } from "./evaluate";
import styles from "./recordTable.module.css";
import type { FieldKind, SelectOption, StaffBadgeColor } from "./types";

const TAG_TINT_BY_COLOR: Record<StaffBadgeColor, string> = {
	gray: "var(--app-tag-neutral)",
	green: "var(--app-tag-green)",
	limeYellow: "var(--app-tag-lime)",
	primary: "var(--app-tag-blue)",
	red: "var(--app-tag-coral)",
};

const DIRECT_TAG_TINTS = new Set([
	"amber",
	"blue",
	"coral",
	"cyan",
	"green",
	"lime",
	"mauve",
	"neutral",
]);

export function tagTintForColor(color?: StaffBadgeColor | string): string {
	if (!color) return "var(--app-tag-neutral)";
	if (hasOwn(TAG_TINT_BY_COLOR, color)) {
		return TAG_TINT_BY_COLOR[color as StaffBadgeColor];
	}
	if (DIRECT_TAG_TINTS.has(color)) {
		return `var(--app-tag-${color})`;
	}
	return "var(--app-tag-neutral)";
}

export function FieldKindIcon({ kind }: { kind: FieldKind }) {
	switch (kind) {
		case "number":
			return <Hash size={16} weight="light" aria-hidden="true" />;
		case "currency":
		case "currency_eur":
			return <CurrencyEur size={16} weight="light" aria-hidden="true" />;
		case "select":
			return <Tag size={16} weight="light" aria-hidden="true" />;
		case "multiselect":
		case "multi_select":
			return <ListBullets size={16} weight="light" aria-hidden="true" />;
		case "boolean":
			return <CheckSquare size={16} weight="light" aria-hidden="true" />;
		case "date":
			return <CalendarBlank size={16} weight="light" aria-hidden="true" />;
		case "url":
			return <Link size={16} weight="light" aria-hidden="true" />;
		case "email":
			return <Envelope size={16} weight="light" aria-hidden="true" />;
		default:
			return <TextAa size={16} weight="light" aria-hidden="true" />;
	}
}

export function EmptyCell({ align }: { align?: "left" | "right" }) {
	if (align === "right") {
		return (
			<span className={`${styles.numericCell} ${styles.emptyCell}`}>-</span>
		);
	}
	return <span className={styles.emptyCell}>-</span>;
}

function parseFiniteNumber(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed.length === 0) return null;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

export function CurrencyCell({ value }: { value: unknown }) {
	const num = parseFiniteNumber(value);
	if (num === null) return <EmptyCell align="right" />;
	return <span className={styles.numericCell}>{formatEur(num)}</span>;
}

export function NumberCell({
	value,
	format = "number",
}: {
	value: unknown;
	format?: "number" | "hours" | "percent";
}) {
	const num = parseFiniteNumber(value);
	if (num === null) return <EmptyCell align="right" />;
	let display: string;
	if (format === "hours") {
		display = `${num.toFixed(1)}h`;
	} else if (format === "percent") {
		display = `${num.toFixed(1)}%`;
	} else {
		display = Number.isInteger(num)
			? num.toLocaleString("en-GB")
			: num.toLocaleString("en-GB", { maximumFractionDigits: 2 });
	}
	return <span className={styles.numericCell}>{display}</span>;
}

function parseLocalDate(value: unknown): Date | null {
	if (value instanceof Date) {
		return Number.isNaN(value.getTime()) ? null : value;
	}
	if (typeof value === "number" && Number.isFinite(value)) {
		const d = new Date(value);
		return Number.isNaN(d.getTime()) ? null : d;
	}
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (dateOnly) {
		return new Date(
			Number(dateOnly[1]),
			Number(dateOnly[2]) - 1,
			Number(dateOnly[3]),
		);
	}
	const parsed = new Date(trimmed);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const SHORT_DATE_THIS_YEAR = new Intl.DateTimeFormat("en-GB", {
	day: "numeric",
	month: "short",
});

const SHORT_DATE_WITH_YEAR = new Intl.DateTimeFormat("en-GB", {
	day: "numeric",
	month: "short",
	year: "numeric",
});

const FULL_DATE = new Intl.DateTimeFormat("en-GB", {
	day: "numeric",
	month: "long",
	year: "numeric",
});

function relativeDateHint(diffDays: number, deadline: boolean): string | null {
	if (diffDays === 0) return "Today";
	if (diffDays === 1) return "Tomorrow";
	if (diffDays === -1) return "Yesterday";
	if (diffDays > 1 && diffDays <= 90) return `in ${diffDays}d`;
	if (diffDays < -1 && deadline) return `${Math.abs(diffDays)}d overdue`;
	if (diffDays < -1 && diffDays >= -90) return `${Math.abs(diffDays)}d ago`;
	return null;
}

/**
 * A date with a muted relative hint. Only a `deadline` date (due, expiry,
 * renewal) reads as overdue in the past; a created or sent date reads "3d ago".
 */
export function DateCell({
	value,
	deadline = false,
	suppressOverdue = false,
}: {
	value: unknown;
	deadline?: boolean;
	suppressOverdue?: boolean;
}) {
	const date = parseLocalDate(value);
	if (!date) return <EmptyCell />;
	const now = new Date();
	const todayStart = new Date(
		now.getFullYear(),
		now.getMonth(),
		now.getDate(),
	).getTime();
	const targetStart = new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate(),
	).getTime();
	const diffDays = Math.round((targetStart - todayStart) / 86_400_000);
	const isDeadline = deadline && !suppressOverdue;
	const isOverdue = isDeadline && diffDays < 0;
	const formatted =
		date.getFullYear() === now.getFullYear()
			? SHORT_DATE_THIS_YEAR.format(date)
			: SHORT_DATE_WITH_YEAR.format(date);
	const hint = relativeDateHint(diffDays, isDeadline);
	return (
		<span
			className={styles.dateCell}
			data-overdue={isOverdue ? "true" : undefined}
			title={FULL_DATE.format(date)}
		>
			<span>{formatted}</span>
			{hint && <span className={styles.dateHint}>{hint}</span>}
		</span>
	);
}

export function SelectPill({
	label,
	color,
}: {
	label: string;
	color?: StaffBadgeColor | string;
}) {
	return (
		<span
			className={styles.selectPill}
			style={{ background: tagTintForColor(color) }}
			title={label}
		>
			{label}
		</span>
	);
}

export function SelectCell({
	value,
	options,
}: {
	value: unknown;
	options?: readonly SelectOption[];
}) {
	if (value === null || value === undefined) return <EmptyCell />;
	const raw = String(value).trim();
	if (!raw) return <EmptyCell />;
	const option = options?.find((o) => o.value === raw);
	return <SelectPill label={option?.label ?? raw} color={option?.color} />;
}

export function MultiSelectCell({
	value,
	options,
	maxVisible = 3,
	wrap = false,
}: {
	value: unknown;
	options?: readonly SelectOption[];
	maxVisible?: number;
	wrap?: boolean;
}) {
	const items = Array.isArray(value)
		? value.map((v) => String(v).trim()).filter(Boolean)
		: typeof value === "string"
			? value
					.split(",")
					.map((v) => v.trim())
					.filter(Boolean)
			: [];
	if (items.length === 0) return <EmptyCell />;

	const shown = wrap ? items : items.slice(0, maxVisible);
	const overflowCount = wrap ? 0 : Math.max(0, items.length - shown.length);
	const overflowLabels =
		overflowCount > 0
			? items
					.slice(shown.length)
					.map((val) => options?.find((o) => o.value === val)?.label ?? val)
					.join(", ")
			: undefined;

	return (
		<span
			className={styles.multiSelectList}
			data-wrap={wrap ? "true" : undefined}
		>
			{shown.map((item) => {
				const option = options?.find((o) => o.value === item);
				return (
					<SelectPill
						key={item}
						label={option?.label ?? item}
						color={option?.color}
					/>
				);
			})}
			{overflowCount > 0 && (
				<span className={styles.overflowPill} title={overflowLabels}>
					+{overflowCount}
				</span>
			)}
		</span>
	);
}

export function BooleanCell({ value }: { value: unknown }) {
	if (value === null || value === undefined || value === "") {
		return <EmptyCell />;
	}
	const bool =
		typeof value === "boolean"
			? value
			: typeof value === "string"
				? ["true", "yes", "1"].includes(value.trim().toLowerCase())
				: Boolean(value);
	return (
		<span className={styles.boolCell} data-value={bool ? "true" : "false"}>
			{bool ? (
				<Check size={16} weight="light" aria-hidden="true" />
			) : (
				<Minus size={16} weight="light" aria-hidden="true" />
			)}
			<span>{bool ? "Yes" : "No"}</span>
		</span>
	);
}

function safeHref(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
	return `https://${trimmed}`;
}

export function UrlCell({ value }: { value: unknown }) {
	if (value === null || value === undefined) return <EmptyCell />;
	const raw = String(value).trim();
	if (!raw) return <EmptyCell />;
	const href = safeHref(raw);
	const display = raw.replace(/^https?:\/\//i, "").replace(/\/$/, "");
	if (!href) return <span>{raw}</span>;
	return (
		<a
			href={href}
			target="_blank"
			rel="noreferrer"
			className={styles.cellLink}
			title={raw}
		>
			{display}
		</a>
	);
}

export function EmailCell({ value }: { value: unknown }) {
	if (value === null || value === undefined) return <EmptyCell />;
	const email = String(value).trim();
	if (!email) return <EmptyCell />;
	return (
		<a href={`mailto:${email}`} className={styles.cellLink} title={email}>
			{email}
		</a>
	);
}

export function TextCell({ value }: { value: unknown }) {
	if (value === null || value === undefined) return <EmptyCell />;
	const text = String(value).trim();
	if (!text) return <EmptyCell />;
	return <span>{text}</span>;
}

export function TypedCell({
	kind,
	value,
	options,
	wrap = false,
	deadline = false,
}: {
	kind: FieldKind;
	value: unknown;
	options?: readonly SelectOption[];
	wrap?: boolean;
	deadline?: boolean;
}) {
	switch (kind) {
		case "currency":
		case "currency_eur":
			return <CurrencyCell value={value} />;
		case "number":
			return <NumberCell value={value} />;
		case "date":
			return <DateCell value={value} deadline={deadline} />;
		case "select":
			return <SelectCell value={value} options={options} />;
		case "multiselect":
		case "multi_select":
			return <MultiSelectCell value={value} options={options} wrap={wrap} />;
		case "boolean":
			return <BooleanCell value={value} />;
		case "url":
			return <UrlCell value={value} />;
		case "email":
			return <EmailCell value={value} />;
		default:
			return <TextCell value={value} />;
	}
}
