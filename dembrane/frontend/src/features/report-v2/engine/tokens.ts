import type { ThemeColorToken } from "../contract/contract.gen";

export type TagTokenName = ThemeColorToken | "neutral";

export interface RgbColor {
	r: number;
	g: number;
	b: number;
}

function clampByte(v: number): number {
	return Math.max(0, Math.min(255, Math.round(v)));
}

/**
 * Parses CSS colour strings returned by getComputedStyle: #rgb, #rgba, #rrggbb,
 * #rrggbbaa, rgb(...) and rgba(...) (comma or space separated). Returns null for
 * unsupported formats or system colour keywords (such as jsdom "Canvas").
 */
export function parseColor(input: string): RgbColor | null {
	const s = input.trim();
	if (s.startsWith("#")) {
		const hex = s.slice(1);
		if (hex.length === 3 || hex.length === 4) {
			const r = Number.parseInt(hex[0] + hex[0], 16);
			const g = Number.parseInt(hex[1] + hex[1], 16);
			const b = Number.parseInt(hex[2] + hex[2], 16);
			if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
			return { b, g, r };
		}
		if (hex.length === 6 || hex.length === 8) {
			const r = Number.parseInt(hex.slice(0, 2), 16);
			const g = Number.parseInt(hex.slice(2, 4), 16);
			const b = Number.parseInt(hex.slice(4, 6), 16);
			if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
			return { b, g, r };
		}
		return null;
	}

	const match = s.match(/^rgba?\(\s*([^)]+)\s*\)$/i);
	if (!match) return null;

	const main = match[1].split("/")[0].trim();
	const parts = main.includes(",") ? main.split(",") : main.split(/\s+/);
	if (parts.length < 3) return null;

	const parseChannel = (token: string): number => {
		const t = token.trim();
		if (t.endsWith("%")) {
			return (Number.parseFloat(t) / 100) * 255;
		}
		return Number.parseFloat(t);
	};

	const r = parseChannel(parts[0]);
	const g = parseChannel(parts[1]);
	const b = parseChannel(parts[2]);
	if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
		return null;
	}
	return { b: clampByte(b), g: clampByte(g), r: clampByte(r) };
}

/**
 * Computes the opaque colour obtained by blending `fg` over `bg` with foreground weight
 * `fgWeight` in [0, 1] (1 returns fg, 0 returns bg, 0.5 is an even mix). Falls back to
 * `fg` when either colour cannot be parsed.
 */
export function mixColor(fg: string, bg: string, fgWeight: number): string {
	const a = parseColor(fg);
	const b = parseColor(bg);
	if (!a || !b) return fg;
	const w = Math.max(0, Math.min(1, fgWeight));
	const inv = 1 - w;
	const r = clampByte(a.r * w + b.r * inv);
	const g = clampByte(a.g * w + b.g * inv);
	const bl = clampByte(a.b * w + b.b * inv);
	return `rgb(${r}, ${g}, ${bl})`;
}

export interface CanvasTokens {
	background: string;
	surface: string;
	text: string;
	muted: string;
	quiet: string;
	controlRule: string;
	action: string;
	actionTint: string;
	fontFamily: string;
	tags: Record<TagTokenName, string>;
}

const TAG_NAMES: readonly TagTokenName[] = [
	"blue",
	"green",
	"mauve",
	"amber",
	"cyan",
	"coral",
	"lime",
	"neutral",
];

function cssVar(
	style: CSSStyleDeclaration | null,
	name: string,
	fallback: string,
): string {
	const value = style?.getPropertyValue(name).trim();
	return value && value.length > 0 ? value : fallback;
}

/**
 * Reads all canvas colour and font tokens from CSS custom properties on the host element
 * (or document root). Uses CSS system colour fallbacks when stylesheets are absent (jsdom).
 */
export function readTokens(element?: Element | null): CanvasTokens {
	let style: CSSStyleDeclaration | null = null;
	if (
		typeof window !== "undefined" &&
		typeof window.getComputedStyle === "function"
	) {
		const target =
			element ??
			(typeof document !== "undefined" ? document.documentElement : null);
		if (target) {
			try {
				style = window.getComputedStyle(target);
			} catch {
				style = null;
			}
		}
	}

	const surface = cssVar(style, "--app-surface", "Canvas");
	const tags = {} as Record<TagTokenName, string>;
	for (const name of TAG_NAMES) {
		tags[name] = cssVar(style, `--app-tag-${name}`, surface);
	}

	return {
		action: cssVar(style, "--app-action", "Highlight"),
		actionTint: cssVar(style, "--app-action-tint", surface),
		background: cssVar(style, "--app-background", "Canvas"),
		controlRule: cssVar(style, "--app-control-rule", "GrayText"),
		fontFamily: cssVar(style, "--app-font-family", "sans-serif"),
		muted: cssVar(style, "--app-muted", "GrayText"),
		quiet: cssVar(style, "--app-quiet", "ButtonFace"),
		surface,
		tags,
		text: cssVar(style, "--app-text", "CanvasText"),
	};
}

/**
 * Watches prefers-color-scheme and document root scheme attribute changes so the canvas
 * can re-read CSS tokens and rebuild icon sprites when the colour scheme switches.
 */
export function watchColorScheme(onChange: () => void): () => void {
	const cleanups: Array<() => void> = [];

	if (
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function"
	) {
		const media = window.matchMedia("(prefers-color-scheme: dark)");
		const listener = () => onChange();
		if (typeof media.addEventListener === "function") {
			media.addEventListener("change", listener);
			cleanups.push(() => media.removeEventListener("change", listener));
		}
	}

	if (
		typeof MutationObserver !== "undefined" &&
		typeof document !== "undefined" &&
		document.documentElement
	) {
		const observer = new MutationObserver(() => onChange());
		observer.observe(document.documentElement, {
			attributeFilter: ["data-mantine-color-scheme", "class", "style"],
			attributes: true,
		});
		cleanups.push(() => observer.disconnect());
	}

	return () => {
		for (const fn of cleanups) fn();
	};
}
