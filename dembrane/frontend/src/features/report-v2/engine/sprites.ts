import { RECEIPT_KINDS, type ReceiptKind } from "../contract/contract.gen";

const VALID_KINDS = new Set<string>(RECEIPT_KINDS);

export type Sprite = HTMLImageElement | HTMLCanvasElement;

const SPRITE_PX = 64;

/** Draws the SVG once into a bitmap so later draws are plain blits; the image where canvas is missing. */
function toBitmap(img: HTMLImageElement): Sprite {
	try {
		const canvas = document.createElement("canvas");
		canvas.width = SPRITE_PX;
		canvas.height = SPRITE_PX;
		const ctx = canvas.getContext("2d");
		if (!ctx) return img;
		ctx.drawImage(img, 0, 0, SPRITE_PX, SPRITE_PX);
		return canvas;
	} catch {
		return img;
	}
}

/**
 * Rasterises the Phosphor kind icons ([data-kind]) and named icons ([data-sprite])
 * mounted once in iconHost into 64px bitmap sprites coloured with the active ink token.
 * Rebuilt when the colour scheme changes.
 */
export class KindSpriteCache {
	private sprites = new Map<ReceiptKind, Sprite>();
	private named = new Map<string, Sprite>();
	private generation = 0;

	get(kind: ReceiptKind): Sprite | undefined {
		return this.sprites.get(kind);
	}

	getNamed(name: string): Sprite | undefined {
		return this.named.get(name);
	}

	private rasterise(
		serializer: XMLSerializer,
		svg: SVGSVGElement,
		color: string,
		gen: number,
		store: (sprite: Sprite) => void,
		onReady: () => void,
	): void {
		try {
			const clone = svg.cloneNode(true) as SVGSVGElement;
			clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
			clone.setAttribute("width", "32");
			clone.setAttribute("height", "32");
			clone.setAttribute("fill", color);
			clone.setAttribute("color", color);

			let markup = serializer.serializeToString(clone);
			markup = markup.replace(/currentColor/g, color);

			const img = new Image();
			img.onload = () => {
				if (this.generation !== gen) return;
				if (img.naturalWidth === 0) return;
				store(toBitmap(img));
				onReady();
			};
			img.onerror = () => {
				// Ignore broken image in headless/jsdom environments.
			};
			img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
		} catch {
			// Ignore serialization failures in non-browser test runners.
		}
	}

	rebuild(
		iconHost: HTMLElement | null,
		color: string,
		onReady: () => void,
	): void {
		this.generation++;
		const gen = this.generation;
		this.sprites.clear();
		this.named.clear();

		if (
			!iconHost ||
			typeof XMLSerializer === "undefined" ||
			typeof Image === "undefined"
		) {
			return;
		}

		const serializer = new XMLSerializer();

		const kindSlots = iconHost.querySelectorAll<HTMLElement>("[data-kind]");
		for (const slot of kindSlots) {
			const kind = slot.dataset.kind;
			if (!kind || !VALID_KINDS.has(kind)) continue;
			const svg = slot.querySelector("svg");
			if (!svg) continue;
			this.rasterise(
				serializer,
				svg,
				color,
				gen,
				(sprite) => this.sprites.set(kind as ReceiptKind, sprite),
				onReady,
			);
		}

		const namedSlots = iconHost.querySelectorAll<HTMLElement>("[data-sprite]");
		for (const slot of namedSlots) {
			const name = slot.dataset.sprite;
			if (!name) continue;
			const svg = slot.querySelector("svg");
			if (!svg) continue;
			this.rasterise(
				serializer,
				svg,
				color,
				gen,
				(sprite) => this.named.set(name, sprite),
				onReady,
			);
		}
	}

	clear(): void {
		this.generation++;
		this.sprites.clear();
		this.named.clear();
	}
}
