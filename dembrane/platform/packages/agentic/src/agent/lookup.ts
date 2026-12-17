/**
 * A lookup step that writes this much before it has called a tool is writing the answer, not
 * choosing a tool: it is stopped and the step runs again on the model that writes answers.
 * Narration ahead of a tool call is a sentence or two.
 */
export const LOOKUP_ANSWER_CHARS = 600;
/**
 * Lookup steps one question may take before the account's own model runs the rest. A cheaper
 * model that has not found what it needs in this many steps is going round in circles (it paged
 * a list that had no more pages, 50 times), and every step resends the whole question.
 */
export const LOOKUP_MAX_STEPS = 10;
/**
 * A step whose request is larger than this runs on the account's own model. By then the
 * question has read a lot and the next step usually writes the answer, which the lookup
 * model would only have started to write before it is run again: a wasted call that sends
 * the whole request, and the largest one of the question.
 */
export const LOOKUP_MAX_INPUT_TOKENS = 30_000;
/** The model of a lookup step as the setting names it; "off" or nothing runs every step on the main model. */
export const lookupModelId = (setting: string | undefined): string | null => {
  const id = (setting ?? "").trim();
  return id && id.toLowerCase() !== "off" ? id : null;
};
