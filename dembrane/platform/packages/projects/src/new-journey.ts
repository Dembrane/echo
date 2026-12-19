import { newId } from "@dembrane/core";
import type { PortalCardSettings } from "./portal-cards";
import type { PresetOverrides } from "./project-templates";
import { DEFAULT_RECEIPT_TEMPLATE } from "./receipt-template";

const opening: Record<string, string> = {
  en: "What matters most to you here, and why?",
  nl: "Wat vind je hierin het belangrijkst, en waarom?",
  de: "Was ist dir hier besonders wichtig und warum?",
  es: "¿Qué es lo que más te importa de este tema y por qué?",
  fr: "Qu’est-ce qui compte le plus pour vous ici et pourquoi ?",
  it: "Che cosa ti sta più a cuore in questo caso e perché?",
  uk: "Що для вас тут найважливіше і чому?",
  cs: "Co je pro vás na tomto tématu nejdůležitější a proč?",
};

/** Only for workspace creation. Existing projects and copies retain their own setup. */
export function newProjectJourney(language: string, preset: PresetOverrides = {}) {
  const explore = preset.is_get_reply_enabled ?? true;
  const verify = preset.is_verify_enabled ?? true;
  const peers = preset.is_get_reply_cross_pollination_enabled ?? false;
  const cards: PortalCardSettings = {
    hostImages: [],
    hosts: [{ id: newId(), index: 0, kind: "question", verify: null }],
    explore: explore
      ? [
          {
            id: newId(),
            rounds: 3,
            endsAt: null,
            mode: preset.get_reply_mode ?? "summarize",
            prompt: preset.get_reply_prompt ?? "",
            crossPollination: peers,
          },
        ]
      : [],
    journey: { receipt: true, map: false, order: [] },
  };
  return {
    anonymize_transcripts: true,
    default_conversation_description:
      opening[language.toLowerCase().split("-")[0] ?? "en"] ?? opening.en,
    is_get_reply_enabled: explore,
    is_get_reply_cross_pollination_enabled: peers,
    explore_card_positions: explore ? [1] : null,
    is_verify_enabled: verify,
    is_verify_on_finish_enabled: verify && (preset.is_verify_on_finish_enabled ?? true),
    is_receipt_map_shared: false,
    is_project_invite_enabled: false,
    portal_card_settings: cards,
    receipt_template: {
      ...DEFAULT_RECEIPT_TEMPLATE,
      popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
    },
  };
}
