import { t } from "@lingui/core/macro";
import type { ExploreBehavior } from "@/lib/talkCards";

// Only the editable instruction goes into the project. Examples stay in the preview.
export const promptSuggestions = () => [
	{
		key: "socratic" as const,
		label: t`Socratic question`,
		prompt: t`Ask what assumption underlies the group’s last point and how they could test it.`,
	},
	{
		key: "brainstorm" as const,
		label: t`Brainstorming`,
		prompt: t`Ask a “what if” question that opens up an unexpected way to tackle the problem.`,
	},
	{
		key: "democracy" as const,
		label: t`Deep democracy`,
		prompt: t`Invite a view that hasn’t been heard yet, without asking anyone to speak for others.`,
	},
];
export const defaultPrompt = () =>
	t`Ask one open question that helps the group go deeper on their last point.`;
export function promptOf(behavior: Pick<ExploreBehavior, "prompt" | "mode">) {
	if (behavior.mode === "custom") return behavior.prompt;
	return behavior.mode === "brainstorm"
		? promptSuggestions()[1].prompt
		: defaultPrompt();
}
export const asCustom = <T extends ExploreBehavior>(
	behavior: T,
): Omit<T, "mode" | "prompt"> & ExploreBehavior => ({
	...behavior,
	mode: "custom",
	prompt: promptOf(behavior),
});
