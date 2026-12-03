/**
 * The global topics as the Python stack seeded them, before ECHO-1052. The seed moves a
 * topic that still holds exactly this prompt to the new prompt, sort and icon, and
 * leaves a topic someone edited alone. The prompt comparison pack reads it too.
 */
export const PREVIOUS_TOPICS: readonly {
  readonly key: string;
  readonly icon: string;
  readonly sort: number;
  readonly prompt: string;
  readonly labelEn: string;
}[] = [
  {
    key: "agreements",
    icon: ":white_check_mark:",
    sort: 1,
    prompt:
      "Extract the concrete agreements and shared understandings from this conversation. Focus on points where multiple participants explicitly or implicitly aligned. Include both major decisions and small points of consensus. Present these as clear, unambiguous statements that all participants would recognize as accurate. Distinguish between firm agreements and tentative consensus. If participants used different words to express the same idea, synthesize into shared language. Format as a living document of mutual understanding. Output character should be diplomatic but precise, like meeting minutes with soul.",
    labelEn: "What we actually agreed on",
  },
  {
    key: "gems",
    icon: ":mag:",
    sort: 2,
    prompt:
      "Identify the valuable insights that emerged unexpectedly or were mentioned briefly but contain significant potential. Look for: throwaway comments that solve problems, questions that reframe the entire discussion, metaphors that clarify complex ideas, connections between seemingly unrelated points, and wisdom hiding in personal anecdotes. Present these as discoveries worth preserving, explaining why each gem matters. These are the insights people might forget but shouldn't. Output character should be excited and precise.",
    labelEn: "Hidden gems",
  },
  {
    key: "truths",
    icon: ":eyes:",
    sort: 3,
    prompt:
      "Surface the uncomfortable realities acknowledged in this conversation - the elephants in the room that got named, the difficult facts accepted, the challenging feedback given or received. Include systemic problems identified, personal blind spots revealed, and market realities confronted. Present these with compassion but without sugar-coating. Frame them as shared recognitions that took courage to voice. These truths are painful but necessary for genuine progress. Output character should be gentle but unflinching.",
    labelEn: "Painful truths",
  },
  {
    key: "moments",
    icon: ":rocket:",
    sort: 4,
    prompt:
      "Capture the moments when thinking shifted, new possibilities emerged, or collective understanding jumped to a new level. Identify: sudden realizations, creative solutions, perspective shifts, moments when complexity became simple, and ideas that energized the group. Show both the breakthrough itself and what made it possible. These are the moments when the conversation transcended its starting point. Output character should be energetic and forward-looking.",
    labelEn: "Breakthrough moments",
  },
  {
    key: "actions",
    icon: ":arrow_upper_right:",
    sort: 5,
    prompt:
      "Synthesize the group's emerging sense of direction and next steps. Include: explicit recommendations made, implicit preferences expressed, priorities that emerged through discussion, and logical next actions even if not explicitly stated. Distinguish between unanimous direction and majority leanings. Present as provisional navigation rather than fixed commands. This is the group's best current thinking about the path forward. Output character should be pragmatic but inspirational.",
    labelEn: "What we think should happen",
  },
  {
    key: "disagreements",
    icon: ":warning:",
    sort: 6,
    prompt:
      "Document the points of productive tension where different perspectives remained distinct but respected. Include: fundamental differences in approach, varying priorities, different risk tolerances, and contrasting interpretations of data. Frame these not as failures to agree but as valuable diversity of thought. Show how each perspective has merit. These disagreements are features, not bugs - they prevent premature convergence and keep important tensions alive. Output character should be respectful and balanced.",
    labelEn: "Moments we agreed to disagree",
  },
];

/**
 * English prompts a global topic shipped with after PREVIOUS_TOPICS and before the current
 * text (ECHO-1052 to portal receipt v2). The seed moves a topic still holding one of these
 * to the current prompt, and defaultTopicPrompt reads them as not edited.
 */
export const SUPERSEDED_PROMPTS: Readonly<Record<string, readonly string[]>> = {
  agreements: [
    "List 3 to 5 points this group mostly agreed on, one sentence each, at most 20 words. Then 'Also heard:' 1 or 2 views that differed. If none, write 'Nobody clearly disagreed. Is that right?'",
  ],
  disagreements: [
    "List up to 3 points where views stayed different. For each, give each side in one neutral sentence, without saying who is right.",
  ],
  actions: [
    "List up to 5 actions or proposals that were said out loud, with who or what was named, if anyone. Mark each 'agreed' or 'suggested by some'. Do not add actions nobody said.",
  ],
  truths: [
    "List up to 3 difficult points the group named itself: problems, risks or doubts. Use their wording. Do not judge people.",
  ],
  heard: [
    "Give back what this person or group told us in up to 5 short points, in their own words where possible, in the order they said it. No interpretation.",
  ],
  moments: ["Name up to 2 moments where the group's view changed, saying what changed it."],
};
