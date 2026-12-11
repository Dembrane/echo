import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The texts the token estimate is measured on: excerpts of echo's own public text in every
 * interface language, and generated text that tokenizers handle worst (digits, emoji, CJK,
 * runs of one character). Deterministic, so the counts in measured.json stay true for it.
 */
export interface Sample {
  readonly id: string;
  readonly text: string;
}

const TEXTS = join(import.meta.dir, "texts");

/** A small seeded generator, so generated samples are the same on every machine. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

function repeatTo(chars: number, piece: () => string): string {
  let out = "";
  while (out.length < chars) out += piece();
  return out.slice(0, chars);
}

const GENERATED: Record<string, (r: () => number) => string> = {
  digits: (r) => repeatTo(6000, () => `${int(r, 0, 9_999_999)} `),
  numbers_table: (r) =>
    repeatTo(
      6000,
      () =>
        `2026-${String(int(r, 1, 12)).padStart(2, "0")}-${String(int(r, 1, 28)).padStart(2, "0")}, ${int(r, 0, 23)}:${String(int(r, 0, 59)).padStart(2, "0")}, €${int(r, 1, 99_999)}.${String(int(r, 0, 99)).padStart(2, "0")}, ${(r() * 100).toFixed(1)}%, +31 6 ${int(r, 1000_0000, 9999_9999)}\n`,
    ),
  emoji: (r) =>
    repeatTo(
      4000,
      () =>
        `${pick(r, ["😀", "👍🏽", "🎉", "❤️", "🤔", "🇳🇱", "🙏", "🔥", "✅", "📈"])}${r() < 0.3 ? " " : ""}`,
    ),
  chinese: (r) =>
    repeatTo(4000, () =>
      pick(r, [
        ..."的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处府让",
      ]),
    ),
  japanese: (r) =>
    repeatTo(4000, () =>
      pick(r, [
        "これは",
        "テスト",
        "です。",
        "会議で",
        "話し合い",
        "ました",
        "参加者",
        "の意見",
        "を聞く",
        "東京",
        "大阪",
        "ありがとう",
        "、",
      ]),
    ),
  arabic: (r) =>
    repeatTo(
      5000,
      () =>
        `${pick(r, ["المشاركون", "الاجتماع", "المدينة", "السكان", "الحوار", "المستقبل", "التعليم", "الصحة", "قال", "نحن", "هذا", "في", "من", "على"])} `,
    ),
  whitespace: (r) => repeatTo(6000, () => pick(r, [" ", "  ", "\n", "\n\n", "\t", "    ", " \n"])),
  punctuation: (r) =>
    repeatTo(6000, () =>
      pick(r, ["!", "?", ".", ",", "...", "—", "-", "*", "#", "(", ")", '"', "'", ":", ";", "/"]),
    ),
  random_alnum: (r) =>
    repeatTo(6000, () =>
      pick(r, [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"]),
    ),
  one_char_run: () => "a".repeat(6000),
  urls: (r) =>
    repeatTo(
      6000,
      () =>
        `https://${pick(r, ["dembrane.com", "example.org", "gemeente.nl", "docs.dembrane.com"])}/${pick(r, ["projects", "p", "api/v2"])}/${int(r, 1, 999999)}?ref=${int(r, 1, 99)} `,
    ),
};

/** Excerpts of echo's own public text (interface catalogs, chat prompts, docs), one per file. */
function excerpts(): Sample[] {
  const out: Sample[] = [];
  for (const name of [
    "ui.cs.txt",
    "ui.de.txt",
    "ui.en.txt",
    "ui.es.txt",
    "ui.fr.txt",
    "ui.it.txt",
    "ui.nl.txt",
    "ui.uk.txt",
    "prompt.cs.txt",
    "prompt.de.txt",
    "prompt.en.txt",
    "prompt.es.txt",
    "prompt.fr.txt",
    "prompt.it.txt",
    "prompt.nl.txt",
    "prompt.uk.txt",
    "docs.en.txt",
    "docs.nl.txt",
  ])
    out.push({ id: name.replace(/\.txt$/, ""), text: readFileSync(join(TEXTS, name), "utf8") });
  return out;
}

export function corpus(): Sample[] {
  const generated = Object.entries(GENERATED).map(([id, make], i) => ({
    id: `gen.${id}`,
    text: make(rng(1000 + i)),
  }));
  return [...excerpts(), ...generated];
}
