import { describe, expect, test } from "bun:test";
import { CanvasSanitizationError, extractBodyFragment, sanitizeCanvasHtml } from "../src/canvas";
import {
  decodeEntities,
  HtmlDepthError,
  markdownWithoutHtml,
  readFragment,
  readPage,
  textOf,
} from "../src/index";

describe("HTML input", () => {
  test("reader handles quoted delimiters, hidden content and character references once", () => {
    const source =
      '<p title="a > b">a&amp;lt; &#x1F680;</p><style>hidden</style><!--text--><template>hidden</template><script>hidden</script>';
    expect(textOf(readFragment(source))).toBe("a&lt; 🚀");
    expect(decodeEntities("&#x1F680;&nbsp;&amp;lt;")).toBe("🚀 &lt;");
    expect(
      textOf(readFragment("<table><tr><th>A</th> <th>B</th></tr></table>"), "prose").trim(),
    ).toBe("A\tB");
  });

  test("email keeps literal Markdown text and entities while dropping markup and raw text blocks", () => {
    expect(markdownWithoutHtml('A <b title="a > b">B</b>&amp;<!--x--> D')).toBe("A B&amp; D");
    expect(markdownWithoutHtml('a<script>const tag = "</p>"</script>b<style>hidden</style>c')).toBe(
      "abc",
    );
    expect(markdownWithoutHtml("value < 3 and <draft")).toBe("value < 3 and <draft");
    expect(markdownWithoutHtml("visible<script>hidden")).toBe("visible");
  });

  test("bound deeply nested input for both parsing modes", () => {
    const nested = "<section>".repeat(300);
    expect(() => readPage(nested)).toThrow(HtmlDepthError);
    expect(() => readFragment(nested)).toThrow(HtmlDepthError);
    expect(() => sanitizeCanvasHtml(nested)).toThrow(CanvasSanitizationError);
  });
});

describe("canvas fragments", () => {
  test("keep inline code and local media, skip the document head and strip actual external attributes", () => {
    const script = "<script>const text = 'src=\"https://docs.example/\"';</script>";
    const html =
      "<!doctype html><html><head><title>head</title></head><body><!--x-->" +
      '<img src="h&#116;tps://cdn.example/a.png"><img src=/local.png><a href="#ok">link</a>' +
      '<svg><use xlink:href="//cdn.example/s.svg"></use></svg>' +
      script +
      "</body></html>";
    const out = sanitizeCanvasHtml(html);
    expect(out.strippedReferences).toBe(2);
    expect(out.html).not.toContain("cdn.example");
    expect(out.html).not.toContain("head");
    expect(out.html).not.toContain("<!--");
    expect(out.html).toContain('src="/local.png"');
    expect(out.html).toContain('href="#ok"');
    expect(out.html).toContain(script);
  });

  test("canvas references stay local after URL and HTML decoding", () => {
    for (const address of [
      "custom:target",
      "file:///example",
      "blob:https://canvas.invalid/example",
      "https://canvas.invalid/a",
      "//canvas.invalid/a",
      "\\\\cdn.example/path",
      "&#1;https://cdn.example/",
      "java&#9;script:example",
      "vbscript:example",
      "data:text/html,test",
      "data:image/svg+xml,test",
      "https://[",
    ]) {
      const out = sanitizeCanvasHtml(`<a href="${address}">link</a>`);
      expect(out).toEqual({ html: '<a href="#">link</a>', strippedReferences: 1 });
    }
    const local = '<a href="#chart">Chart</a><img src="../chart.png"><a href="?page=2">More</a>';
    expect(sanitizeCanvasHtml(local)).toEqual({ html: local, strippedReferences: 0 });
  });

  test("inline assets are limited to image references and CSS images or fonts", () => {
    const source =
      '<img src="data:image/png;base64,AA=="><svg><image href="data:image/svg+xml,ok"></image></svg>' +
      "<style>@font-face{src:url(data:font/woff2;base64,AA==)}p{background:url(data:image/png;base64,AA==)}</style>" +
      '<img src="data:text/html,bad"><img src="data:font/woff2,bad"><object data="data:image/svg+xml,bad"></object>' +
      "<style>p{background:url(custom:bad)}</style>";
    const out = sanitizeCanvasHtml(source);
    expect(out.strippedReferences).toBe(4);
    expect(out.html).not.toContain("bad");
    expect(out.html).toContain("data:font/woff2;base64,AA==");
    expect(out.html).toContain("data:image/svg+xml,ok");
    expect(out.html).toContain("data:image/png;base64,AA==");
    expect(sanitizeCanvasHtml(out.html)).toEqual({ html: out.html, strippedReferences: 0 });
  });

  test("styles in fragments are kept and CSS tokens are checked after decoding", () => {
    const input =
      '<style>@import /*theme*/ "//cdn.example/a"; p{background:url(https://cdn.example/img)}</style>' +
      '<p style="background:u\\72l(&quot;h\\74tps://cdn.example/q&quot;)">ok</p>';
    const out = sanitizeCanvasHtml(input);
    expect(out.strippedReferences).toBe(3);
    expect(out.html).not.toContain("cdn.example");
    expect(out.html).toContain("<style>");
    expect(out.html).toContain(">ok</p>");
    expect(sanitizeCanvasHtml(out.html)).toEqual({ html: out.html, strippedReferences: 0 });
  });

  test("SVG styling and CSS image sets keep local references and ordinary text", () => {
    const input =
      '<svg><rect fill="url(https://cdn.example/a)" filter="url(#shadow)"></rect></svg>' +
      '<style>p{background:image-set("//cdn.example/b" 1x, "https://cdn.example/c" 2x);content:"https://docs.example"}</style>';
    const out = sanitizeCanvasHtml(input);
    expect(out.strippedReferences).toBe(3);
    expect(out.html).not.toContain("cdn.example");
    expect(out.html).toContain("url(#shadow)");
    expect(out.html).toContain('"https://docs.example"');
    expect(sanitizeCanvasHtml(out.html)).toEqual({ html: out.html, strippedReferences: 0 });
  });

  test("filter attribute lists, embedded documents and template content", () => {
    const out = sanitizeCanvasHtml(
      '<template><img src="//cdn.example/i"></template>' +
        '<img srcset="/small 1x, //cdn.example/large 2x"><iframe srcdoc="nested"></iframe>' +
        '<meta http-equiv=refresh content="1;url=//cdn.example"><base href="//cdn.example/">',
    );
    expect(out.strippedReferences).toBe(5);
    expect(out.html).not.toContain("cdn.example");
    expect(out.html).not.toContain("nested");
    expect(out.html).not.toContain("srcdoc");
    expect(sanitizeCanvasHtml(out.html)).toEqual({ html: out.html, strippedReferences: 0 });
  });

  test("byte limits apply before parsing and after serialisation", () => {
    expect(() => sanitizeCanvasHtml("<p>é</p>", 8)).toThrow(/too large/);
    expect(() => sanitizeCanvasHtml("<p>&</p>", 8)).toThrow(/too large/);
    expect(extractBodyFragment("<body><p>one</p></body>")).toBe("<p>one</p>");
    expect(sanitizeCanvasHtml("<p>é</p>", 9).html).toBe("<p>é</p>");
  });
});
