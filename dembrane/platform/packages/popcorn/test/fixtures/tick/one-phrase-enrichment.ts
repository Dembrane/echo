// The second pass as it was before the phrases of a conversation were asked together: two calls
// for each phrase at once (evidence, kind), a statement-form question rewritten and checked again.
// Kept as the reference the batched pass is held to: given the same judgement for each phrase, both
// must leave the same record (tick.enrich-batch.test.ts).
import { type Json, orStr } from "../../../src/py";
import { pyStrip } from "../../../src/text";
import { evidenceFrom, kindFrom, questionOk } from "../../../src/tick/enrichment";
import { nameHits } from "../../../src/tick/flags";
import { errText, settle } from "../../../src/tick/util";

export type PhraseCall = (o: {
  transcriptId: string;
  transcript: string;
  phrase: string;
}) => Promise<Json>;

/** errText cut the way the Python cut it: str(exc)[:200]. */
const cut = (exc: unknown) => [...errText(exc)].slice(0, 200).join("");

/**
 * Both calls for one phrase at once, each failure kept on its own so the other still
 * lands. Returns a result record; nothing is applied here.
 */
export async function enrichItem(
  item: Json,
  o: {
    transcriptId: string;
    transcript: string;
    names: ReadonlySet<string>;
    validate: PhraseCall;
    classify: PhraseCall;
    rewrite: PhraseCall;
  },
): Promise<Json> {
  const phrase = orStr(item.phrase);
  const errors: string[] = [];
  const result: Json = { id: item.id ?? null, phrase, errors };
  const evidenceFor = async (text: string) =>
    evidenceFrom(
      await o.validate({ transcriptId: o.transcriptId, transcript: o.transcript, phrase: text }),
      text,
      o.transcript,
    );
  const kindFor = async (): Promise<[Json, string | null]> => {
    const raw = await o.classify({
      transcriptId: o.transcriptId,
      transcript: o.transcript,
      phrase,
    });
    const kind = kindFrom(raw, o.names);
    let rewritten: string | null = null;
    if (kind.kind === "question" && !kind.question) {
      try {
        const out = await o.rewrite({
          transcriptId: o.transcriptId,
          transcript: o.transcript,
          phrase,
        });
        const candidate = pyStrip(orStr(out.phrase));
        if (questionOk(candidate) && !nameHits(candidate, o.names).length) {
          rewritten = candidate.slice(0, -1).trimEnd();
          kind.question = true;
        }
      } catch (exc) {
        errors.push(`question: ${cut(exc)}`);
      }
    }
    return [kind, rewritten];
  };
  let [evidence, kindOut] = await settle<unknown>([evidenceFor(phrase), kindFor()]);
  if (kindOut instanceof Error) errors.push(`kind: ${cut(kindOut)}`);
  else {
    const [kind, rewritten] = kindOut as [Json, string | null];
    result.kind = kind;
    if (rewritten) {
      result.rewritten = rewritten;
      // The words changed under the evidence: check the words the room reads.
      try {
        evidence = await evidenceFor(rewritten);
      } catch (exc) {
        evidence = exc instanceof Error ? exc : new Error(String(exc));
      }
    }
  }
  // One dead call must not cost the phrase its kind.
  if (evidence instanceof Error) errors.push(`evidence: ${cut(evidence)}`);
  else result.evidence = evidence;
  return result;
}
