import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useSyncExternalStore } from "react";
import { say } from "@/lib/errors/present";

export interface SupportDraft {
	readonly subject: string;
	readonly error_code: string | null;
}
export type ContactSupport = (draft: SupportDraft) => void;

// null outside the dashboard shell.
let current: ContactSupport | null = null;
const listeners = new Set<() => void>();
const emit = () => {
	for (const l of listeners) l();
};

export function provideContactSupport(fn: ContactSupport): () => void {
	current = fn;
	emit();
	return () => {
		if (current !== fn) return;
		current = null;
		emit();
	};
}

export const contactSupportNow = (): ContactSupport | null => current;

const subscribe = (l: () => void) => {
	listeners.add(l);
	return () => {
		listeners.delete(l);
	};
};

export function useContactSupport(): ContactSupport | null {
	return useSyncExternalStore(subscribe, contactSupportNow);
}

const SUBJECT_MAX = 80;
const SUBJECT = msg({
	id: "error.support_subject",
	message: "Problem: {title}",
});

// First sentence of the message, else the code.
export function supportDraft(
	i18n: I18n,
	problem: string,
	errorCode: string | null,
): SupportDraft {
	const sentence = problem
		.split(/[.!?]\s/)[0]
		?.trim()
		.replace(/[.!]$/, "");
	const title = sentence || errorCode || "";
	return {
		error_code: errorCode,
		subject: say(i18n, SUBJECT, { title }).slice(0, SUBJECT_MAX).trimEnd(),
	};
}
