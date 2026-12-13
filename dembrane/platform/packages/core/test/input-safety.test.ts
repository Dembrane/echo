import { describe, expect, test } from "bun:test";
import { markdownHeader, markdownRow, markdownText } from "../src/markdown";
import { safePattern } from "../src/search";
import { ownPath, templateTags } from "../src/template";
import { asciiSlug, cleanGeneratedTitle, escapeRegExp, singleLine, trimEdges } from "../src/text";
import { withoutTrailingSlashes } from "../src/url";

describe("shared text boundaries", () => {
  test("trim runs only at the specified edge and keep complete Unicode code points", () => {
    const run = "/".repeat(100_000);
    expect(withoutTrailingSlashes("a" + run + "b" + run)).toBe("a" + run + "b");
    expect(trimEdges("𐐀abc𐐀", /\p{L}/u)).toBe("");
    expect(trimEdges("𐐀_𐐀", /\p{L}/u, "end")).toBe("𐐀_");
    expect(trimEdges("“𐐀”", "“”")).toBe("𐐀");
    expect(() => trimEdges("abc", /a/g)).toThrow(TypeError);
    expect(() => trimEdges("abc", /b/y)).toThrow(TypeError);
  });

  test("slugs keep word runs, line folding keeps spaces inside a line", () => {
    expect(asciiSlug("_".repeat(100_000) + "A_B   03_", "-")).toBe("a-b-03");
    expect(asciiSlug("...!? ", "_")).toBe("");
    expect(asciiSlug("  Booking / Date ", "_")).toBe("booking_date");
    expect(singleLine("  a  b \r\n\t c\u2028\u2029 d\t  ")).toBe("a  b c d");
    expect(cleanGeneratedTitle("Options:\n1. **“One title”**\n2. Two")).toBe("One title");
  });

  test("interpolated table data cannot add columns, links, tags or rows", () => {
    expect(markdownText("a\\|b")).toBe("a\\\\\\|b");
    expect(markdownText("[a](url) <br> *literal*")).toBe("\\[a\\](url) \\<br\\> \\*literal\\*");
    expect(markdownText("__name__ &amp; R&D")).toBe("\\_\\_name\\_\\_ \\&amp; R&D");
    expect(markdownHeader(["A|B", "x\r\ny"])).toEqual(["| A\\|B | x y |", "| --- | --- |"]);
    expect(markdownRow([{ bold: "one*" }, { lines: ["a | b", "c\n| d |"] }])).toBe(
      "| **one\\*** | a \\| b<br>c \\| d \\| |",
    );
  });

  test("templates read only supplied values, including at intermediate keys", () => {
    const person = Object.assign(Object.create({ role: "admin" }), { name: "Ada" });
    expect(ownPath({ person }, "person.name")).toBe("Ada");
    expect(ownPath({ person }, "person.role")).toBeUndefined();
    expect(ownPath({ person }, "person.constructor.name")).toBeUndefined();
    expect(ownPath({ person }, "person.__proto__.role")).toBeUndefined();
    expect(ownPath(JSON.parse('{"constructor":{"name":"provided"}}'), "constructor.name")).toBe(
      "provided",
    );
  });

  test("an unclosed tag does not hide a later tag with a different delimiter", () => {
    const prefix = "{{".repeat(10_000);
    const input = prefix + "{% end %}";
    expect([...templateTags(input)]).toEqual([
      { start: prefix.length, end: input.length, output: false, value: "end" },
    ]);
    expect([...templateTags("{{ user.name }}")][0]).toMatchObject({
      output: true,
      value: "user.name",
    });
  });

  test("runtime text is always a literal inside an authored expression", () => {
    for (const word of [
      "a+b?",
      "x|y",
      "foo.bar",
      "$100",
      "[test]",
      "3^2",
      "\\",
      "a-b",
      "A (2016)",
    ]) {
      const match = new RegExp(`^${escapeRegExp(word)}$`, "u");
      expect(match.test(word)).toBe(true);
      expect(match.test("other")).toBe(false);
    }
  });

  test("both document searches share a bounded matcher and a literal fallback", () => {
    expect(safePattern("^red\\s+fox$").test("Red Fox")).toBe(true);
    expect(safePattern("(?=abc)").test("abc")).toBe(false);
    expect(safePattern("(?=abc)").test("text (?=ABC)")).toBe(true);
    expect(safePattern("(a+)+").test("aaaa")).toBe(false);
    expect(safePattern("(a+)+").test("(a+)+")).toBe(true);
    expect(safePattern("[").test("[x]")).toBe(true);
    expect(safePattern("a".repeat(201)).test("a".repeat(200))).toBe(true);
    expect(safePattern("needle").test("x".repeat(2000) + "needle")).toBe(false);
  });
});
