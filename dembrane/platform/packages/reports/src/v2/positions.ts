import type { ReportV2Spec, ThemePosition } from "./contract";
import type { Scope, SourcePopcorn } from "./types";

/** The model groups citations, never estimates how many people agreed. The
 * position and its counterexample are the confirmed phrases themselves. */
export function themePosition(
  spec: ReportV2Spec,
  themeId: string,
  scope: Scope,
  source: ReadonlyMap<string, SourcePopcorn>,
  answer: { support: string[]; oppose: string[] } | undefined,
  capped: boolean,
): ThemePosition | undefined {
  if (!answer?.support.length) return;
  const theme = spec.themes.find((t) => t.id === themeId);
  if (!theme) return;
  const members = new Set(theme.popcornIds);
  const available = new Set(scope.popcornIds);
  const byCode = new Map(
    spec.popcorns.filter((p) => members.has(p.id) && available.has(p.id)).map((p) => [p.code, p]),
  );
  const used = new Set<string>();
  const conversations = new Set<string>();
  const resolve = (codes: string[]) => {
    const ids: string[] = [];
    for (const code of new Set(codes)) {
      const node = byCode.get(code);
      if (!node || used.has(node.id)) return;
      const item = source.get(node.id);
      // A question or a report of current practice cannot be turned into support.
      if (!item?.verified || !["decision", "idea", "need", "objection", "todo"].includes(item.kind))
        return;
      used.add(node.id);
      conversations.add(node.conversationId);
      ids.push(node.id);
    }
    return ids;
  };
  const support = resolve(answer.support);
  const oppose = resolve(answer.oppose);
  if (!support || !oppose || conversations.size < 2) return;
  return {
    support,
    oppose,
    complete:
      !capped &&
      theme.popcornIds.every((id) => available.has(id) && source.get(id)?.verified === true),
  };
}

// Counts and majority labels are computed from the verified citations in the
// viewer. Drop common unsupported headcounts in writer prose, including the
// project's supported languages. "The most difficult part" is not a headcount.
const populationClaims = [
  /majority|minority of (?:people|participants|conversations)|unanimous(?:ly)?|consensus|everyone (?:wants?|agrees?|supports?|opposes?|thinks?)|all agreed|(?:more|less) than half/,
  /(?:most|all) (?:of (?:the |our )?)?(?:people|groups|tables|participants|conversations|respondents|speakers|residents)/,
  /meerderheid|(?:de meeste|alle) (?:mensen|groepen|gesprekken|deelnemers|bewoners)|iedereen (?:wil|vindt|is het eens)|meer dan de helft/,
  /mehrheit|(?:die meisten|alle) (?:leute|gruppen|gespräche|teilnehmenden|teilnehmer)|einstimmig|mehr als die hälfte/,
  /majorité|(?:la plupart des?|tous les) (?:participants|personnes|groupes|conversations)|tout le monde (?:veut|est d['’]accord)|plus de la moitié/,
  /mayoría|por unanimidad|más de la mitad|todos los participantes/,
  /maggioranza|maggior parte (?:dei|delle|degli)|più della metà|tutti i partecipanti/,
  /většin[ay]|více než polovina|jednomyslně|všichni účastníci/,
  /більшість|більшості|одностайно|більше половини|усі учасники/,
].map((pattern) => new RegExp(String.raw`(?:^|[^\p{L}])(?:${pattern.source})(?=$|[^\p{L}])`, "iu"));

const ratio =
  /\b\d+(?:[.,]\d+)?\s*(?:%|percent|procent|pour cent|(?:out of|of|\/|van de|von|sur|de|di|z|з)\s*\d+)/iu;
const voters =
  /agree|support|oppos|vot|peopl|particip|group|conversation|deelnem|gesprek|steun|teilnehm|person|groep|груп|учасн|розмов|účastn/iu;
const countedVotes =
  /\b\d+\s+(?:of the )?(?:people|participants|conversations|respondents|deelnemers|gesprekken)\s+(?:agree|support|oppose|vot|want|back|reject|steun|wille|zijn het eens)/iu;

export function withoutHeadcounts(text: string) {
  return text
    .split(/\n/)
    .map((line) =>
      line
        .split(/(?<=[.!?])\s+/u)
        .filter(
          (s) =>
            !populationClaims.some((pattern) => pattern.test(s)) &&
            !(ratio.test(s) && voters.test(s)) &&
            !countedVotes.test(s),
        )
        .join(" "),
    )
    .join("\n")
    .trim();
}
