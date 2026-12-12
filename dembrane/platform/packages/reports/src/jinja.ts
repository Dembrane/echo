import { ownPath, templateTags } from "@dembrane/core";

/**
 * The small part of Jinja the report and summary prompts use, rendered the way Jinja 2
 * renders them with the Python API's settings (no autoescape for .jinja, no block
 * trimming, the file's final newline dropped): text, `{{ expr }}`, `{% if %}` with an
 * optional `{% else %}`, and `{% for x in y %}`. Expressions are names, dotted lookups,
 * `x|length == 0` and `x | replace("a", "b")`. Values print as Python's str() would, so a
 * missing participant name still reads "None" to the model, exactly as before.
 */

type Node =
  | { kind: "text"; text: string }
  | { kind: "out"; expr: string }
  | { kind: "if"; cond: string; yes: Node[]; no: Node[] }
  | { kind: "for"; name: string; iter: string; body: Node[] };

function parse(source: string): Node[] {
  const root: Node[] = [];
  const stack: { nodes: Node[]; node?: Node & { kind: "if" | "for" }; inElse?: boolean }[] = [
    { nodes: root },
  ];
  const top = () => stack[stack.length - 1] as (typeof stack)[number];
  const push = (n: Node) => {
    const t = top();
    if (t.node?.kind === "if") (t.inElse ? t.node.no : t.node.yes).push(n);
    else if (t.node?.kind === "for") t.node.body.push(n);
    else t.nodes.push(n);
  };
  let last = 0;
  for (const token of templateTags(source)) {
    if (token.start > last) push({ kind: "text", text: source.slice(last, token.start) });
    last = token.end;
    if (token.output) {
      push({ kind: "out", expr: token.value });
      continue;
    }
    const stmt = token.value;
    const ifm = /^if\s+(\S.*)$/.exec(stmt);
    const form = /^for\s+(\w+)\s+in\s+(\S.*)$/.exec(stmt);
    if (ifm) {
      const node: Node & { kind: "if" } = {
        kind: "if",
        cond: ifm[1] as string,
        yes: [],
        no: [],
      };
      push(node);
      stack.push({ nodes: [], node });
    } else if (form) {
      const node: Node & { kind: "for" } = {
        kind: "for",
        name: form[1] as string,
        iter: form[2] as string,
        body: [],
      };
      push(node);
      stack.push({ nodes: [], node });
    } else if (stmt === "else") top().inElse = true;
    else if (stmt === "endif" || stmt === "endfor") stack.pop();
    else throw new Error(`unsupported template statement: ${stmt}`);
  }
  if (last < source.length) push({ kind: "text", text: source.slice(last) });
  return root;
}

type Scope = Record<string, unknown>;

function literal(s: string): string {
  const m = /^"((?:[^"\\]|\\.)*)"$|^'((?:[^'\\]|\\.)*)'$/.exec(s.trim());
  if (!m) throw new Error(`unsupported literal: ${s}`);
  return (m[1] ?? m[2] ?? "").replace(/\\(.)/g, "$1");
}

function evaluate(expr: string, scope: Scope): unknown {
  const equals = expr.lastIndexOf("==");
  if (equals >= 0) {
    const right = expr.slice(equals + 2).trim();
    if (/^\d+$/.test(right))
      return evaluate(expr.slice(0, equals).trimEnd(), scope) === Number(right);
  }
  const [head, ...filters] = expr.split("|").map((s) => s.trim());
  let v = ownPath(scope, head as string);
  for (const f of filters) {
    if (f === "length") v = Array.isArray(v) || typeof v === "string" ? v.length : 0;
    else {
      const comma = f.indexOf(",");
      if (!f.startsWith("replace(") || !f.endsWith(")") || comma < 0)
        throw new Error(`unsupported filter: ${f}`);
      v = pyStr(v)
        .split(literal(f.slice(8, comma)))
        .join(literal(f.slice(comma + 1, -1)));
    }
  }
  return v;
}

function truthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return Boolean(v);
}

/** Python's repr() for the JSON-shaped values templates print. */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === "string") {
    const quote = v.includes("'") && !v.includes('"') ? '"' : "'";
    const body = v
      .replace(/\\/g, "\\\\")
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\t/g, "\\t");
    return quote + (quote === "'" ? body.replace(/'/g, "\\'") : body) + quote;
  }
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(", ")}]`;
  return `{${Object.entries(v as Record<string, unknown>)
    .map(([k, x]) => `${pyRepr(k)}: ${pyRepr(x)}`)
    .join(", ")}}`;
}

/** Python's str(): strings as they are, everything else as repr; Jinja prints undefined as "". */
export function pyStr(v: unknown): string {
  if (v === undefined) return "";
  if (typeof v === "string") return v;
  return pyRepr(v);
}

function run(nodes: Node[], scope: Scope): string {
  let out = "";
  for (const n of nodes) {
    if (n.kind === "text") out += n.text;
    else if (n.kind === "out") out += pyStr(evaluate(n.expr, scope));
    else if (n.kind === "if") out += run(truthy(evaluate(n.cond, scope)) ? n.yes : n.no, scope);
    else {
      const items = evaluate(n.iter, scope);
      for (const item of Array.isArray(items) ? items : [])
        out += run(n.body, { ...scope, [n.name]: item });
    }
  }
  return out;
}

const cache = new Map<string, Node[]>();

export function render(source: string, vars: Scope): string {
  let nodes = cache.get(source);
  if (!nodes) {
    // Jinja drops one trailing newline of the file (keep_trailing_newline=False).
    nodes = parse(source.endsWith("\n") ? source.slice(0, -1) : source);
    cache.set(source, nodes);
  }
  return run(nodes, vars);
}
