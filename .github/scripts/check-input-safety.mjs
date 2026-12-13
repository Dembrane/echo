// Run from the package being checked. Server and frontend jobs install independently.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(resolve("package.json"));
const { parse } = require("@babel/parser");
const { analyse } = require("scslre");
const {
  getFirstConsumedChar,
  getMatchingDirection,
  hasSomeDescendant,
} = require("regexp-ast-analysis");

function* nodes(root) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    yield node;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const item of value) if (item?.type) stack.push(item);
      } else if (value?.type) stack.push(value);
    }
  }
}

// Read constant strings without executing project code. Use a single character for
// escaped runtime text so we can still inspect the surrounding pattern.
function literal(node, constants = new Map()) {
  if (!node) return;
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "Identifier") return constants.get(node.name);
  if (node.type === "TemplateLiteral") {
    let value = node.quasis[0].value.cooked;
    for (const [i, expression] of node.expressions.entries()) {
      const part = literal(expression, constants);
      if (part == null) return;
      value += part + node.quasis[i + 1].value.cooked;
    }
    return value;
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const left = literal(node.left, constants);
    const right = literal(node.right, constants);
    if (left != null && right != null) return left + right;
  }
  if (
    node.type === "TaggedTemplateExpression" &&
    node.tag.object?.name === "String" &&
    node.tag.property.name === "raw" &&
    !node.quasi.expressions.length
  )
    return node.quasi.quasis[0].value.raw;
  if (node.type !== "CallExpression") return;
  if (node.callee.name === "escapeRegExp" && constants.has("escapeRegExp()")) return "x";
  if (node.callee.property?.name === "join" && literal(node.arguments[0]) === "|") {
    const list = node.callee.object;
    if (
      list.callee?.property?.name === "map" &&
      list.arguments[0]?.name === "escapeRegExp" &&
      constants.has("escapeRegExp()")
    )
      return "x";
    return constants.get(list.name + ".join");
  }
}

function isConstructor(node) {
  return (
    (node.type === "NewExpression" || node.type === "CallExpression") &&
    (node.callee.name === "RegExp" ||
      (node.callee.object?.name === "globalThis" && node.callee.property?.name === "RegExp"))
  );
}

function regex(node, constants) {
  if (node.type === "RegExpLiteral") return { source: node.pattern, flags: node.flags };
  if (!isConstructor(node)) return;
  const [pattern, options] = node.arguments;
  const source = literal(pattern, constants);
  const flags = options ? literal(options, constants) : "";
  if (typeof source === "string" && typeof flags === "string") return { source, flags };
}

// Only immutable module-level bindings can contribute regex fragments across functions.
function constantStrings(program, fragments) {
  const values = new Map();
  for (const item of program.body) {
    if (item.type === "ImportDeclaration") {
      if (
        ["@dembrane/core", "@/lib/text"].includes(item.source.value) &&
        item.specifiers.some(
          (s) => s.local.name === "escapeRegExp" && s.imported?.name === "escapeRegExp",
        )
      )
        values.set("escapeRegExp()", true);
      if (item.source.value === "@dembrane/core/patterns") {
        for (const { local, imported } of item.specifiers) {
          if (fragments.has(imported?.name)) values.set(local.name, fragments.get(imported.name));
        }
      }
      continue;
    }
    const declaration = item.declaration ?? item;
    if (declaration.kind !== "const") continue;
    for (const { id, init } of declaration.declarations) {
      if (!id.name || !init) continue;
      if (
        init.type === "ArrayExpression" &&
        init.elements.every((e) => e?.type === "StringLiteral")
      )
        values.set(id.name + ".join", init.elements.map((e) => e.value).join("|"));
      const value = literal(init, values);
      if (value != null) values.set(id.name, value);
    }
  }
  // A local binding can hide an imported escaper or an otherwise constant pattern.
  // Decline to infer the value when a name has more than one possible meaning.
  const globals = new Set(
    program.body.map((n) => n.declaration ?? n).flatMap((d) => d.declarations ?? []),
  );
  function shadow(id) {
    if (!id?.name) return;
    values.delete(id.name);
    values.delete(id.name + ".join");
    values.delete(id.name + "()");
  }
  if (values.size)
    for (const n of nodes(program)) {
      if (n.type === "VariableDeclarator" && !globals.has(n)) shadow(n.id);
      if (n.type === "CatchClause") shadow(n.param);
      if (n.params)
        for (const param of n.params)
          shadow(param.type === "AssignmentPattern" ? param.left : param);
    }
  return values;
}

// Use the exact same character classes as the application, including Unicode word boundaries.
const shared = constantStrings(
  parse(
    readFileSync(
      new URL("../../dembrane/platform/packages/core/src/patterns.ts", import.meta.url),
      "utf8",
    ),
    { sourceType: "module", plugins: ["typescript"] },
  ).program,
  new Map(),
);

// scslre handles repeated characters. Also catch field splitting with two
// unrestricted spans around a variable-length separator, e.g. a trailing URL.
function* sequence(alternative) {
  for (const part of alternative.elements) {
    if ((part.type === "CapturingGroup" || part.type === "Group") && part.alternatives.length === 1)
      yield* sequence(part.alternatives[0]);
    else yield part;
  }
}

function ambiguousTail(alternative) {
  const parts = [...sequence(alternative)];
  if (parts.at(-1)?.kind !== "end") return false;
  const tail = parts.at(-2);
  if (
    tail?.type !== "Quantifier" ||
    tail.max !== Infinity ||
    ![".", "\\S"].includes(tail.element.raw)
  )
    return false;
  const prefix = parts.slice(0, -2);
  return prefix.some((p) => p.type === "Quantifier" && p.max === Infinity && p.element.raw === ".");
}

// Repeated alternatives that can start with the same character are harder to
// reason about. Require distinct starts, or factor the prefix out of the repeat.
function overlappingChoices({ pattern, flags }) {
  return hasSomeDescendant(pattern, (part) => {
    if (part.type !== "Quantifier" || part.max !== Infinity) return false;
    const branches = part.element.alternatives;
    if (!branches || branches.length < 2) return false;
    const first = branches.map((alt) =>
      getFirstConsumedChar(alt, getMatchingDirection(alt), flags),
    );
    return first.some(
      (a, i) => a.empty || first.slice(i + 1).some((b) => !a.char.isDisjointWith(b.char)),
    );
  });
}

const cache = new Map();
function inspect(re) {
  const key = JSON.stringify(re);
  if (!cache.has(key)) {
    const { parsed, reports } = analyse(re, { maxReports: 1 });
    const choices = parsed.pattern.alternatives;
    const tag = hasSomeDescendant(parsed.pattern, (alt) => {
      if (alt.type !== "Alternative") return false;
      const literals = [...sequence(alt)].filter((p) => p.type === "Character").map((p) => p.value);
      return literals.includes("<".codePointAt(0)) && literals.includes(">".codePointAt(0));
    });
    cache.set(key, {
      tag,
      slow: reports.length > 0 || choices.some(ambiguousTail) || overlappingChoices(parsed),
    });
  }
  return cache.get(key);
}

// In an open dictionary, even a single computed key can name a prototype property.
// Include object literals asserted as Record<string, ...> and aliases filled from rows.
function findKeyCopies(statements, writes) {
  const dictionaries = new Map();
  for (const statement of statements) {
    if (statement.type === "VariableDeclaration") {
      for (const { id, init } of statement.declarations) {
        const value = init?.type === "TSAsExpression" ? init.expression : init;
        if (value?.type !== "ObjectExpression" || !id.name) continue;
        const type = id.typeAnnotation?.typeAnnotation ?? init.typeAnnotation;
        const open =
          !type ||
          (type.typeName?.name === "Record" &&
            type.typeParameters?.params[0]?.type === "TSStringKeyword");
        if (!value.properties.length) dictionaries.set(id.name, open);
      }
    }
    if (!dictionaries.size) continue;
    const source = statement.right;
    const iterated = source?.type === "TSAsExpression" ? source.expression : source;
    const fixedKey =
      statement.type === "ForOfStatement" &&
      statement.left.kind === "const" &&
      iterated.type === "ArrayExpression" &&
      iterated.elements.every(
        (item) => item?.type === "StringLiteral" && !Object.hasOwn(Object.prototype, item.value),
      )
        ? statement.left.declarations[0].id.name
        : undefined;
    const copy =
      statement.type === "ForInStatement" ||
      (statement.type === "ForOfStatement" &&
        source.type === "CallExpression" &&
        source.callee.object?.name === "Object" &&
        ["keys", "entries"].includes(source.callee.property?.name));
    for (const node of nodes(statement)) {
      if (node.type !== "AssignmentExpression" || !node.left.computed) continue;
      const left = node.left;
      const open = dictionaries.get(left.object.name);
      if (open == null || (fixedKey && left.property.name === fixedKey)) continue;
      // Static prefixes such as CSS custom properties cannot be built-in names.
      if (
        left.property.type === "TemplateLiteral" &&
        left.property.quasis.some((q) => /\W/.test(q.value.cooked))
      )
        continue;
      if (
        open ||
        copy ||
        (statement.type === "ForOfStatement" && left.property.type === "MemberExpression")
      )
        writes.add(node);
    }
  }
}

// Reading a dotted path must check each segment, including intermediate objects.
function inheritedWalk(loop) {
  const split = loop.right;
  if (split.callee?.property?.name !== "split" || literal(split.arguments[0]) !== ".") return false;
  const key = loop.left.declarations?.[0]?.id?.name;
  if (!key) return false;
  let read = false;
  for (const n of nodes(loop.body)) {
    if (n.type === "MemberExpression" && n.computed && n.property.name === key) read = true;
    if (
      n.type === "CallExpression" &&
      (n.callee.name === "hasOwn" ||
        (n.callee.object?.name === "Object" && n.callee.property.name === "hasOwn")) &&
      n.arguments[1]?.name === key
    )
      return false;
  }
  return read;
}

// A dangerous scheme is a useful test input. Flag code that tries to filter
// URLs by blocking script schemes, including helpers inside tests.
function schemeBlocklist(node, constants, patterns) {
  const script = (value) => /^(?:java|vb)script:/i.test(literal(value, constants) ?? "");
  if (node.type === "BinaryExpression" && ["==", "===", "!=", "!=="].includes(node.operator)) {
    return (
      (node.left.property?.name === "protocol" && script(node.right)) ||
      (node.right.property?.name === "protocol" && script(node.left))
    );
  }
  if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return false;
  const method = node.callee.property?.name;
  if (method === "startsWith" || method === "indexOf") return script(node.arguments[0]);
  const pattern =
    method === "test"
      ? node.callee.object
      : ["search", "match"].includes(method)
        ? node.arguments[0]
        : null;
  if (!pattern) return false;
  const re = regex(pattern, constants) ?? patterns.get(pattern.name);
  return /(?:java|vb)script:/i.test(re?.source ?? "");
}

// Only executable syntax counts. Comments, documentation and example strings are inert.
export function checkSource(code, file, { tests = false } = {}) {
  const tree = parse(code, {
    sourceFilename: file,
    sourceType: "unambiguous",
    plugins: ["typescript", ...(/x$/.test(file) ? ["jsx"] : [])],
  });
  const errors = [];
  const report = (node, rule, message) =>
    errors.push({ file, line: node.loc.start.line, rule, message });
  const constants = constantStrings(tree.program, shared);
  const patterns = new Map();
  const writes = new WeakSet();
  let checked = 0;
  for (const n of nodes(tree.program)) {
    if (!tests && (n.type === "BlockStatement" || n.type === "Program"))
      findKeyCopies(n.body, writes);
    if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init) {
      const pattern = regex(n.init, constants);
      if (pattern) patterns.set(n.id.name, pattern);
    }
  }
  for (const n of nodes(tree.program)) {
    if (schemeBlocklist(n, constants, patterns))
      report(
        n,
        "url-scheme",
        "Parse the URL and allow only the protocols supported by this destination.",
      );
    if (tests) continue;
    const re = regex(n, constants);
    if (re) {
      checked++;
      if (inspect(re).slow)
        report(
          n,
          "superlinear-regexp",
          "Use a bounded expression, delimiter split or single pass over the input.",
        );
    }
    if (isConstructor(n) && !re && n.arguments[0]?.type !== "RegExpLiteral")
      report(
        n,
        "dynamic-regexp",
        "Use a literal, escapeRegExp for literal text, or safePattern for runtime searches.",
      );
    if (n.type === "ForOfStatement" && inheritedWalk(n))
      report(n, "inherited-path", "Use ownPath or check each path segment with Object.hasOwn.");
    if (n.type === "BinaryExpression" && ["==", "===", "!=", "!=="].includes(n.operator)) {
      for (const [call, offset] of [
        [n.left, n.right],
        [n.right, n.left],
      ]) {
        if (
          call.callee?.property?.name === "lastIndexOf" &&
          offset.operator === "-" &&
          offset.left?.property?.name === "length"
        )
          report(
            n,
            "suffix-check",
            "Use endsWith so a missing suffix cannot match a negative offset.",
          );
      }
    }
    if (n.type === "CallExpression" || n.type === "OptionalCallExpression") {
      const method = n.callee.property?.name;
      if (
        method === "assign" &&
        n.callee.object?.name === "Object" &&
        n.arguments[0]?.type === "ObjectExpression" &&
        !n.arguments[0].properties.length
      )
        report(
          n,
          "dynamic-object-path",
          "Copy own data properties with object spread or Object.fromEntries.",
        );
      if (!["replace", "replaceAll", "split"].includes(method)) continue;
      const [match, replacement] = n.arguments;
      if (!match) continue;
      const pattern = regex(match, constants) ?? patterns.get(match.name);
      const replaceWith = literal(
        replacement?.type === "ArrowFunctionExpression" ? replacement.body : replacement,
        constants,
      );
      if (
        pattern &&
        inspect(pattern).tag &&
        (method === "split" || (typeof replaceWith === "string" && /^[ \t]*$/.test(replaceWith)))
      )
        report(
          n,
          "html-removal",
          "Parse HTML structurally and escape text at the output boundary.",
        );
      if (
        (pattern?.source === "\\|" || pattern?.source === "[|]" || literal(match) === "|") &&
        replaceWith?.includes("\\")
      )
        report(
          n,
          "partial-markdown-escape",
          "Use the Markdown writer so backslashes and delimiters are escaped together.",
        );
    }
    if (
      n.type === "TemplateLiteral" &&
      n.quasis[0].value.raw.trimStart().startsWith("|") &&
      n.quasis.at(-1).value.raw.trimEnd().endsWith("|") &&
      n.expressions.length > 1
    )
      report(n, "markdown-row", "Build Markdown tables with markdownRow and markdownHeader.");
    if (
      n.type === "AssignmentExpression" &&
      n.left.type === "MemberExpression" &&
      n.left.computed &&
      n.left.property.type !== "StringLiteral" &&
      n.left.property.type !== "NumericLiteral"
    ) {
      const nested = n.left.object.type === "MemberExpression" && n.left.object.computed;
      const bucket = n.right.type === "ObjectExpression" && !n.right.properties.length;
      if (nested || bucket || writes.has(n))
        report(
          n,
          "dynamic-object-path",
          "Build nested dictionaries with Map or a null prototype and check own keys before traversal.",
        );
    }
  }
  return { checked, errors };
}

function* sources(directory) {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) yield* sources(path);
    else if (/\.[cm]?[jt]sx?$/.test(item.name) && !/\.d\.[cm]?ts$/.test(item.name)) yield path;
  }
}

function run(side) {
  const roots =
    side === "server"
      ? ["apps", "packages"].flatMap((base) =>
          readdirSync(base, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .flatMap((d) => ["src", "test"].map((name) => join(base, d.name, name))),
        )
      : ["src", "e2e"];
  let files = 0;
  let tests = 0;
  let checked = 0;
  let failures = 0;
  for (const root of roots) {
    const testRoot = root === "e2e" || basename(root) === "test";
    if (testRoot && !existsSync(root)) continue;
    for (const file of sources(root)) {
      const isTest = testRoot || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
      const result = checkSource(readFileSync(file, "utf8"), file, { tests: isTest });
      if (isTest) tests++;
      else files++;
      checked += result.checked;
      for (const { line, rule, message } of result.errors) {
        console.error(`${file}:${line} [${rule}] ${message}`);
        failures++;
      }
    }
  }
  console.log(
    `Checked ${files} source files and ${checked} regular expressions, plus URL checks in ${tests} test files. Found ${failures} input safety problems.`,
  );
  if (!files || !tests || !checked || failures) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const side = process.argv[2];
  if (!["server", "frontend"].includes(side)) throw new Error("expected server or frontend");
  run(side);
}
