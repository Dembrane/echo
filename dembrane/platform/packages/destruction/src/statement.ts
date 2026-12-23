import { textPdf } from "@dembrane/accounts";
import { type MessageParams, translator } from "@dembrane/i18n";
import { isoOf, type RecordRow } from "./records";
import { mergeDerived } from "./rows/touched";

export type StatementLanguage = "en" | "nl";

export interface Statement {
  readonly batchId: string;
  readonly organisation: string | null;
  readonly records: readonly RecordRow[];
  /** Items of the batch that can still be restored or are being deleted. */
  readonly pending: number;
  readonly generatedAt: Date;
}

/** A table that holds ids: small enough that a whole id sits on one line of its column. */
const ID_TYPE_SIZE = 7;

const day = (iso: string) => iso.slice(0, 10);
const minute = (v: string | null) => {
  const iso = isoOf(v);
  return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : "";
};
/** One line of a table cell: a title cannot start a row, a column or a heading of its own. */
const flat = (v: unknown) =>
  String(v ?? "")
    .replace(/[\t\r\n]+/g, " ")
    .trim();
const unique = (values: readonly string[]) => [...new Set(values.filter(Boolean))].sort();

/** The statement of destruction for one batch, listing what was destroyed and when. */
export async function statementPdf(s: Statement, language: StatementLanguage): Promise<Uint8Array> {
  const say = translator(language);
  const tr = (id: string, params?: MessageParams) => say(`pdf.deletion_statement.${id}`, params);
  const counted = (id: string, count: number) =>
    tr(`${id}_${count === 1 ? "one" : "many"}`, { count });
  const done = s.records.filter((r) => r.status === "destroyed");
  const times = done.map((r) => isoOf(r.executed_at) as string).sort();
  const expires = done.map((r) => isoOf(r.backup_expires_at) as string).sort();
  const lastBackup = day(expires.at(-1) as string);
  const first = day(times[0] as string);
  const last = day(times.at(-1) as string);
  const person = (name: string | null, id: string | null) => flat(name || id);
  const facts: [string, string][] = [
    [tr("batch"), s.batchId],
    [tr("organisation"), flat(s.organisation)],
    [tr("workspace"), unique(done.map((r) => flat(r.workspace_name || r.workspace_id))).join(", ")],
    [tr("period"), first === last ? first : tr("range", { from: first, to: last })],
    [
      tr("requested_by"),
      unique(done.map((r) => person(r.requested_by_name, r.requested_by))).join(", "),
    ],
    [
      tr("executed_by"),
      unique(
        done.map((r) =>
          r.executor === "user" ? person(r.executed_by_name, r.executed_by) : tr("on_schedule"),
        ),
      ).join(", "),
    ],
    [tr("backup_expires"), lastBackup],
    [tr("made_on"), day(s.generatedAt.toISOString())],
  ];
  const kept = (r: RecordRow) =>
    Object.entries(r.metadata ?? {})
      .filter(([, v]) => v !== null && v !== "")
      .map(([k, v]) => {
        const value = k === "created_at" ? day(isoOf(String(v)) as string) : flat(v);
        return `${tr(`meta.${k}`)}: ${value}`;
      })
      .join("; ");
  const withDetails = done.some((r) => r.metadata);
  // A statement of deleted audio must not say the transcripts went with it.
  const audio = done.every((r) => r.object_type === "audio");
  const header = [
    tr("type_level"),
    tr("id"),
    tr("deleted_at"),
    ...(withDetails ? [tr("kept")] : []),
  ];
  const rows = done.map((r) => [
    `${tr(`type.${r.object_type}`)} (${tr(`level.${r.aggregation_level}`)})`,
    r.object_id,
    minute(r.executed_at),
    ...(withDetails ? [kept(r)] : []),
  ]);
  const table = (cells: readonly (readonly string[])[]) =>
    cells.map((c) => c.map((x) => x || " -").join("\t")).join("\n");
  // One line per derived item, however many records name it.
  const made = mergeDerived(...done.map((r) => r.derived ?? []));
  const derivedRows = made.map((d) => [
    tr(`derived_type.${d.type}`),
    d.id,
    tr(`effect.${d.effect}`),
  ]);
  const body = [
    // The list at the end is only promised when there is one.
    [
      counted(audio ? "intro_audio" : "intro", done.length),
      ...(made.length ? [counted("made", done.length)] : []),
    ].join(" "),
    tr(audio ? "backup_audio" : "backup", { date: lastBackup }),
    ...(s.pending ? [counted("pending", s.pending)] : []),
    table([[tr("detail"), tr("value")], ...facts]),
    `## ${tr("items")}`,
    table([header, ...rows]),
    ...(made.length
      ? [
          `## ${tr("derived")}`,
          table([[tr("derived_kind"), tr("id"), tr("effect_title")], ...derivedRows]),
        ]
      : []),
  ].join("\n");
  // The facts, the items and what was made from them, in that order.
  const tables = [
    {},
    { size: ID_TYPE_SIZE, columns: withDetails ? [80, 170, 66, 167] : [150, 190, 143] },
    { size: ID_TYPE_SIZE, columns: [120, 215, 148] },
  ];
  return (await textPdf(tr("title"), body, { signing: false, language, tables })).bytes;
}
