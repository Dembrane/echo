import { TokenType, tokenize } from "@csstools/css-tokenizer";
import { serialize } from "parse5";
import {
  attribute,
  elements,
  HtmlDepthError,
  type HtmlParent,
  readFragment,
  readPage,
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

const URL_ATTRIBUTES = new Set([
  "src",
  "href",
  "poster",
  "action",
  "formaction",
  "background",
  "data",
  "cite",
]);
const LIST_ATTRIBUTES = new Set(["srcset", "imagesrcset", "ping"]);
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

function remote(value: string): boolean {
  const address = value
    .trim()
    .replace(/[\n\r\t]/g, "")
    .replaceAll("\\", "/");
  return /^(?:\/\/|https?:|ftp:|javascript:|vbscript:)/i.test(address);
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
        remote(token[4].value)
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
        else if (
          (URL_ATTRIBUTES.has(attr.name) && remote(attr.value)) ||
          (LIST_ATTRIBUTES.has(attr.name) && attr.value.split(/[\s,]+/).some(remote))
        ) {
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
