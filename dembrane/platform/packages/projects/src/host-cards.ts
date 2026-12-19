import type { PortalCardSettings } from "./portal-cards";

/** Check a whole host card, including the legacy bulleted format. Never accept
 * participant-supplied free text as a question in the host's record. */
export function hostCards(description: string | null) {
  const text = description?.trim();
  if (!text) return [];
  const explicit = text.split(/\r?\n[ \t]*---[ \t]*(?=\r?\n|$)/);
  const cards: string[] = [];
  if (explicit.length > 1) cards.push(...explicit.map((s) => s.trim()).filter(Boolean));
  else {
    const prose: string[] = [];
    const flush = () => {
      if (prose.length) cards.push(prose.splice(0).join("\n\n"));
    };
    for (const raw of text.split(/\r?\n+/)) {
      const line = raw
        .trim()
        .replace(/^(?:[-*•]|\d+[.)])\s+/, "")
        .trim();
      if (line.length >= 8 && line.endsWith("?")) {
        flush();
        cards.push(line);
      } else if (line) {
        // Match parseTalkCards: only standalone questions lose the marker in
        // the saved card body. The browser fingerprints prose before rendering it.
        prose.push(raw.trim());
      }
    }
    flush();
  }
  return cards;
}

/** Preserve the public card order, including image-only slots. A label is
 * resolved on the server so a participant cannot supply another question. */
export function orderedHostCards(
  description: string | null,
  cards: Pick<PortalCardSettings, "hostImages" | "hosts"> | null,
) {
  const bodies = hostCards(description);
  for (const image of cards?.hostImages ?? []) {
    if (image.imageOnly) bodies.splice(image.index, 0, image.image.alt.trim() || "Image");
  }
  return bodies.map((text, index) => ({
    text,
    host: cards?.hosts?.find((h) => h.index === index),
  }));
}
