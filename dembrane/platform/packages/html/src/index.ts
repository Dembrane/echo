import { decodeHTMLStrict } from "entities";
import {
  defaultTreeAdapter,
  parse,
  parseFragment,
  type Token,
  Tokenizer,
  TokenizerMode,
  type DefaultTreeAdapterTypes as Tree,
} from "parse5";

export type HtmlParent = Tree.ParentNode;
export type HtmlElement = Tree.Element;

export class HtmlDepthError extends Error {}

/** Bound both tree construction and later walks, including the HTML serializer. */
function options(locations = false) {
  let depth = 0;
  return {
    sourceCodeLocationInfo: locations,
    treeAdapter: {
      ...defaultTreeAdapter,
      onItemPush() {
        if (++depth > 256) throw new HtmlDepthError("HTML nesting is too deep");
      },
      onItemPop() {
        depth--;
      },
    },
  };
}

export const readPage = (source: string, locations = false): Tree.Document =>
  parse(source, options(locations));
export const readFragment = (source: string): Tree.DocumentFragment =>
  parseFragment(source, options());

// parse5 exposes the local attribute name for namespaced references such as xlink:href.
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

export function referenceKind(name: string) {
  if (URL_ATTRIBUTES.has(name)) return "url";
  if (LIST_ATTRIBUTES.has(name)) return "list";
  return undefined;
}

/** Decode a plain text capture once. HTML parsed above is already decoded. */
export const decodeEntities = (text: string) => decodeHTMLStrict(text).replaceAll("\u00a0", " ");

export function* elements(root: HtmlParent): Generator<HtmlElement> {
  for (const child of root.childNodes) {
    if (!("tagName" in child)) continue;
    yield child;
    yield* elements(child);
  }
}

export const attribute = (element: HtmlElement, name: string) =>
  element.attrs.find((a) => a.name === name)?.value;

const HIDDEN = new Set(["script", "style", "noscript", "template", "iframe", "head"]);
const CHROME = new Set(["nav", "footer", "header", "form", "svg", "object"]);
const BLOCK = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "ul",
  "ol",
  "tr",
  "table",
  "thead",
  "tbody",
  "div",
  "section",
  "blockquote",
  "br",
  "article",
]);

/** Plain text for reading only. Callers must still escape at an HTML output boundary. */
export function textOf(
  root: HtmlParent,
  mode: "inline" | "page" | "prose" | "canvas" = "inline",
): string {
  const out: string[] = [];
  const space = mode === "page" || mode === "canvas" ? " " : "";
  function visit(parent: HtmlParent) {
    let cell = false;
    for (const child of parent.childNodes) {
      if ("value" in child) {
        if (!cell || child.value.trim()) out.push(child.value);
        continue;
      }
      if (!("tagName" in child)) continue;
      const tag = child.tagName;
      if (HIDDEN.has(tag) || (mode === "page" && CHROME.has(tag))) {
        out.push(space);
        continue;
      }
      const block = BLOCK.has(tag);
      if (mode === "prose" && (tag === "td" || tag === "th")) {
        if (cell) out.push("\t");
        cell = true;
      }
      out.push(mode === "prose" && block ? "\n" : space);
      visit(child);
      out.push((mode === "prose" || mode === "page") && block ? "\n" : space);
    }
  }
  visit(root);
  return out.join("").replaceAll("\u00a0", " ");
}

/**
 * Remove HTML tokens from Markdown while leaving its entities and incomplete angle
 * brackets literal. Only an HTML encoder at the final sink makes the result safe.
 */
export function markdownWithoutHtml(source: string): string {
  if (!source.includes("<")) return source;
  const output: string[] = [];
  let from = 0;
  let hidden = false;
  function skip({ location }: Token.Token) {
    if (!location) return;
    if (!hidden) output.push(source.slice(from, location.startOffset));
    from = location.endOffset;
  }
  const tokenizer = new Tokenizer(
    { sourceCodeLocationInfo: true },
    {
      onComment: skip,
      onDoctype: skip,
      onStartTag(token) {
        skip(token);
        if (token.tagName === "script" || token.tagName === "style") {
          hidden = true;
          tokenizer.state =
            token.tagName === "script" ? TokenizerMode.SCRIPT_DATA : TokenizerMode.RAWTEXT;
        }
      },
      onEndTag(token) {
        skip(token);
        hidden = false;
      },
      onEof() {},
      onNullCharacter() {},
      onCharacter() {},
      onWhitespaceCharacter() {},
    },
  );
  tokenizer.write(source, true);
  if (!hidden) output.push(source.slice(from));
  return output.join("");
}
