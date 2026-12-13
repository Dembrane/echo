import {
  CanvasSanitizationError,
  MAX_CANVAS_HTML_BYTES,
  type Sanitized,
  sanitizeCanvasHtml as sanitize,
} from "@dembrane/html/canvas";
import { CanvasValueError } from "./ledgers";

export {
  extractBodyFragment,
  MAX_CANVAS_HTML_BYTES,
  type Sanitized,
  stripMarkdownFences,
} from "@dembrane/html/canvas";

/** The assistant's API translates canvas validation failures to a bad request. */
export function sanitizeCanvasHtml(html: string, maxBytes = MAX_CANVAS_HTML_BYTES): Sanitized {
  try {
    return sanitize(html, maxBytes);
  } catch (error) {
    if (error instanceof CanvasSanitizationError) throw new CanvasValueError(error.message);
    throw error;
  }
}
