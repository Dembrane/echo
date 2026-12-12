import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSource } from "./check-input-safety.mjs";

// These examples are parsed as source. Never execute a rejected expression.
const rules = (source) => checkSource(source, "example.ts").errors.map((e) => e.rule);

test("reject repeated suffix scans, overlapping fields and unbounded runtime patterns", () => {
  for (const source of [
    String.raw`url.replace(/\/+$/, "");`,
    String.raw`name.replace(/^_+|_+$/g, "");`,
    String.raw`cell.replace(/\s*\r?\n\s*/g, " ");`,
    String.raw`const addresses = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;`,
    String.raw`const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;`,
    String.raw`const heading = /^(#{1,3})\s+(.*)$/;`,
    String.raw`const clause = /^(\d+\.\d+\.?)\s+(.*)$/;`,
    String.raw`const urlField = /^(.*\S)(https?:\/\/\S+)$/;`,
    'const tail = new RegExp("x+" + "$");',
  ])
    assert.ok(rules(source).includes("superlinear-regexp"), source);
  for (const source of [
    "new RegExp(userInput, 'i')",
    "RegExp(request.pattern)",
    "const pattern = /ok/; function run(pattern) { new RegExp(pattern); }",
    "function escapeRegExp(s){return s;} new RegExp(escapeRegExp(text))",
    "new RegExp('^' + input.text + '$')",
    "new RegExp(`^${userInput}`)",
    'new RegExp(`${values.join("|")}`)',
    "new globalThis.RegExp(getPattern())",
    'import { USER_INPUT } from "./config"; new RegExp(USER_INPUT)',
  ])
    assert.deepEqual(rules(source), ["dynamic-regexp"], source);
  for (const source of [
    'const tail = "a+$"; new RegExp(tail)',
    'const chars = "a"; new RegExp(`${chars}+$`)',
    "new RegExp(String.raw`a+$`)",
    'import { W } from "@dembrane/core/patterns"; new RegExp(`${W}+$`, "u")',
  ])
    assert.ok(rules(source).includes("superlinear-regexp"), source);
});

test("only trust module constants and escapers that have no local shadow", () => {
  for (const source of [
    "const query = 'static'; function regex(query: string) { return new RegExp(query); }",
    "const query = 'static'; { const query = getInput(); new RegExp(query); }",
    'import { escapeRegExp } from "@dembrane/core"; function regex(escapeRegExp){ new RegExp(escapeRegExp(input)); }',
  ])
    assert.deepEqual(rules(source), ["dynamic-regexp"]);
});

test("dotted lookups check every segment", () => {
  assert.deepEqual(
    rules('for (const part of field.split(".")) value = (value as Record<string, unknown>)[part];'),
    ["inherited-path"],
  );
  for (const source of [
    'for (const part of field.split(".")) { if (!Object.hasOwn(value, part)) break; value = value[part]; }',
    "const field = ownPath(row, key);",
    'for (const part of ip.split(".")) checkNumber(part);',
  ])
    assert.deepEqual(rules(source), []);
});

test("distinguish overlapping alternatives from disjoint ones inside a repeat", () => {
  for (const source of [
    "const re = /^(?:a|aa)+b$/;",
    "const re = /^(?:one|ONE WAY)*end$/i;",
    "const re = /^(?:[ab]|bc)+end$/;",
  ])
    assert.ok(rules(source).includes("superlinear-regexp"), source);
  assert.deepEqual(rules("const re = /^(?:one|two|four)+$/;"), []);
  assert.deepEqual(rules("const re = /^(?:a|aa){1,2}b$/;"), []);
});

test("reject hand-written HTML removal and partial Markdown escaping", () => {
  for (const source of [
    'html.replace(/<[^>]*>/g, "")',
    'html.replace(/(<b>|<p>|<i>)/g, "")',
    'const replacement = ""; html.replace(/<[^>]*>/g, replacement);',
    'html.replace(/<[^>]*>/g, () => "")',
    'const comment = /<!--.*?-->/gs; html.replace(comment, "")',
    'text.split(/<[a-zA-Z/!?][^<>]*>/).join("")',
  ])
    assert.ok(rules(source).includes("html-removal"), source);
  assert.ok(rules('text.replace(/\\|/g, "\\\\|")').includes("partial-markdown-escape"));
  assert.ok(rules('text.replaceAll("|", "\\\\|")').includes("partial-markdown-escape"));
  assert.ok(rules("const row = `| ${name} | ${other} |`").includes("markdown-row"));
});

test("check URL allowlists in application code and test helpers without rejecting sample URLs", () => {
  for (const tests of [false, true]) {
    const check = (code) => checkSource(code, "example.ts", { tests }).errors.map((e) => e.rule);
    for (const source of [
      'value.trim().toLowerCase().startsWith("javascript:")',
      'const scheme = "VBScript:"; const blocked = address.indexOf(scheme) === 0;',
      'if (url.protocol !== "javascript:") openLink(url)',
      "const blocked = /^(javascript:|vbscript:)/i; blocked.test(link);",
      "const unsafe = link.match(/^javascript:/i);",
    ])
      assert.deepEqual(check(source), ["url-scheme"], source);
    for (const source of [
      'URL.parse(value, base)?.protocol === "https:"',
      'expect(parseLink("javascript:example")).toBeNull()',
      'const js = html.includes("<script");',
    ])
      assert.deepEqual(check(source), [], source);
  }
});

test("reject suffix arithmetic that treats a missing string as a match", () => {
  assert.deepEqual(rules('if (name.lastIndexOf("_posthog") !== name.length - 8) returnValue();'), [
    "suffix-check",
  ]);
  assert.deepEqual(rules('const matched = name.endsWith("_posthog");'), []);
});

test("reject prototype-bearing dictionaries and dynamic path writes", () => {
  for (const source of [
    "cur[key] ??= {};",
    "const record: Record<string, number> = {}; const key = row.field ?? row.id; record[key] = 1;",
    "const target = {} as Record<string, number>; function set(k, v) { target[k] = v; }",
    'const target = {}; for(const k of ["constructor","__proto__"] as const) target[k] = 1;',
    "const target = {}; for (const [k,v] of Object.entries(data)) { const id = k.trim(); target[id] = v; }",
    "const input = {}; for (const field of fields) input[field.name] = field.value;",
    "const target = {}; for (const k in source) target[k] = source[k];",
    "Object.assign({}, untrusted);",
    "rows[id][key] = value;",
    "const target = {}; for (const [k,v] of Object.entries(data)) target[k] = v;",
    "const target = {}; for (const k of Object.keys(data)) target[k] = data[k];",
  ])
    assert.deepEqual(rules(source), ["dynamic-object-path"]);
});

test("allow structural parsing, bounded tokens, ordinary text filters and safe maps", () => {
  const source = [
    'import { escapeRegExp } from "@dembrane/core";',
    "const target: Record<string, unknown> = Object.create(null);",
    "for (const [k,v] of Object.entries(data)) target[k] = v;",
    'const clean = line.replace(/[<>]/g, "");',
    "const words = text.match(/[a-z0-9]+/g);",
    "const html = readFragment(text);",
    'const fields: Record<string,number> = {}; for(const k of ["height","width"] as const) fields[k] = 1;',
    "const row = markdownRow([name, other]);",
    'const pattern = new RegExp("a{1,32}$");',
    "new RegExp(`^${escapeRegExp(text)}$`);",
    'new RegExp(`^(?:${words.map(escapeRegExp).join("|")})$`);',
    '// examples: cur[key] ??= {}; html.replace(/<[^>]*>/g, "");',
  ].join("\n");
  assert.deepEqual(rules(source), []);
});
