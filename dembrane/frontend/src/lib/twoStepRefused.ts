import { readApiError } from "@/lib/errors/read";

const EVENT = "dembrane:two-step-required";

/** Any request can be the first to hear that an organisation now asks for two-step. */
export function noteTwoStepRefusal(error: unknown): void {
	const read = readApiError(error);
	if (read.code !== "two_step.required") return;
	window.dispatchEvent(new CustomEvent(EVENT, { detail: read.params?.org_id }));
}

export function onTwoStepRefusal(hear: (orgId: string) => void): () => void {
	const listen = (e: Event) => hear(String((e as CustomEvent).detail ?? ""));
	window.addEventListener(EVENT, listen);
	return () => window.removeEventListener(EVENT, listen);
}
