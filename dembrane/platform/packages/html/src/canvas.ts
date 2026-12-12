import { TokenType, tokenize } from "@csstools/css-tokenizer";
import { serialize } from "parse5";
import {
  attribute,
  elements,
  HtmlDepthError,
  type HtmlParent,
  readFragment,
  readPage,
  referenceKind,
} from "./index";

export const MAX_CANVAS_HTML_BYTES = 240_000;
export class CanvasSanitizationError extends Error {}

export interface Sanitized {
  readonly html: string;
  readonly strippedReferences: number;
}

export function stripMarkdownFences(text: string): string {
  const trimmed = text.trim();
  const start = /^```(?:html)?/i.exec(trimmed)?.[0].length ?? 0;
  const end = trimmed.length - 3 >= start && trimmed.endsWith("```") ? -3 : undefined;
  return trimmed.slice(start, end).trim();
}

/** Documents supply their body. Keep top-level styles in fragments for the canvas kit. */
function canvasBody(source: string): HtmlParent {
  const doc = readPage(source, true);
  let wrapped = doc.childNodes.some((node) => node.nodeName === "#documentType");
  for (const element of elements(doc)) {
    if (["html", "head", "body"].includes(element.tagName) && element.sourceCodeLocation)
      wrapped = true;
    if (element.tagName === "body") return wrapped ? element : readFragment(source);
  }
  throw new CanvasSanitizationError("Canvas output has no renderable content");
}

export function extractBodyFragment(html: string): string {
  return serialize(canvasBody(html)).trim();
}

const CSS_ATTRIBUTES = new Set([
  "style",
  "clip-path",
  "cursor",
  "fill",
  "filter",
  "marker",
  "marker-start",
  "marker-mid",
  "marker-end",
  "mask",
  "stroke",
]);
const CSS_IMAGES = new Set(["image-set", "-webkit-image-set", "image", "src", "url"]);

// Resolve with a reserved origin so the URL parser handles leading controls and
// embedded tabs just as a browser does. Only relative references and inline assets
// used by the canvas kit are allowed. A link can never point to a data document.
const LOCAL_ORIGIN = "https://canvas.invalid";
function localReference(value: string, inline?: "image" | "css"): boolean {
  const address = value
    .trimStart()
    .replace(/[\n\r\t]/g, "")
    .replaceAll("\\", "/");
  if (address.charCodeAt(0) < 32 || address.startsWith("//")) return false;
  const url = URL.parse(address, LOCAL_ORIGIN);
  if (!url) return false;
  if (url.protocol === "data:") {
    if (!inline) return false;
    return /^image\//i.test(url.pathname) || (inline === "css" && /^font\//i.test(url.pathname));
  }
  return url.protocol === "https:" && url.origin === LOCAL_ORIGIN && !URL.canParse(address);
}

/** Canvas code still runs in the sandboxed iframe with its CSP. Only clean static references here. */
export function sanitizeCanvasHtml(html: unknown, maxBytes = MAX_CANVAS_HTML_BYTES): Sanitized {
  if (typeof html !== "string" || !html.trim())
    throw new CanvasSanitizationError("Empty canvas HTML");
  const checkSize = (value: string) => {
    const bytes = Buffer.byteLength(value, "utf8");
    if (bytes > maxBytes)
      throw new CanvasSanitizationError(`Canvas HTML is too large (${bytes} bytes)`);
  };
  const source = stripMarkdownFences(html);
  checkSize(source);
  let strippedReferences = 0;
  function cleanCss(css: string): string {
    let imported = false;
    const functions: boolean[] = [];
    const out: string[] = [];
    for (const token of tokenize({ css })) {
      const type = token[0];
      if (
        (type === TokenType.URL || (type === TokenType.String && (imported || functions.at(-1)))) &&
        !localReference(token[4].value, "css")
      ) {
        strippedReferences++;
        out.push(type === TokenType.URL ? "url('')" : "''");
      } else out.push(token[1]);
      if (type === TokenType.Whitespace || type === TokenType.Comment) continue;
      imported = type === TokenType.AtKeyword && token[4].value.toLowerCase() === "import";
      if (type === TokenType.Function) functions.push(CSS_IMAGES.has(token[4].value.toLowerCase()));
      else if (type === TokenType.OpenParen) functions.push(false);
      else if (type === TokenType.CloseParen) functions.pop();
    }
    return out.join("");
  }

  function clean(parent: HtmlParent) {
    parent.childNodes = parent.childNodes.filter((node) => {
      if (node.nodeName === "#comment") return false;
      if (!("tagName" in node)) return true;
      if (
        node.tagName === "base" ||
        (node.tagName === "meta" &&
          attribute(node, "http-equiv")?.trim().toLowerCase() === "refresh")
      ) {
        strippedReferences++;
        return false;
      }
      node.attrs = node.attrs.filter((attr) => {
        if (attr.name === "srcdoc") {
          strippedReferences++;
          return false;
        }
        if (CSS_ATTRIBUTES.has(attr.name)) attr.value = cleanCss(attr.value);
        const kind = referenceKind(attr.name);
        if (!kind) return true;
        const image =
          (node.tagName === "img" && (attr.name === "src" || attr.name === "srcset")) ||
          (node.tagName === "image" && attr.name === "href") ||
          attr.name === "poster" ||
          attr.name === "background" ||
          attr.name === "imagesrcset";
        const values = kind === "list" ? attr.value.split(/[\s,]+/) : [attr.value];
        if (values.some((value) => !localReference(value, image ? "image" : undefined))) {
          strippedReferences++;
          attr.value = "#";
        }
        return true;
      });
      if (node.tagName === "style") {
        for (const child of node.childNodes)
          if ("value" in child) child.value = cleanCss(child.value);
      }
      clean("content" in node ? node.content : node);
      return true;
    });
  }

  try {
    const body = canvasBody(source);
    clean(body);
    if (!body.childNodes.some((node) => "tagName" in node))
      throw new CanvasSanitizationError("Canvas output has no renderable content");
    const result = serialize(body).trim();
    checkSize(result);
    return { html: result, strippedReferences };
  } catch (error) {
    if (error instanceof HtmlDepthError) throw new CanvasSanitizationError(error.message);
    throw error;
  }
}
