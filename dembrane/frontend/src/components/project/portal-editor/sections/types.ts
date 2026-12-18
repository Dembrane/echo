import type { ReactNode } from "react";
import type { VerificationTopicsResponse } from "@/lib/api";
import type { PreviewHighlight } from "@/lib/portalPreview/protocol";
import type { StepperOption } from "../OptionStepper/OptionStepper";
import type { OptionFlags } from "../sections";
import type { TryResponse } from "../try-it/tryIt";
import type { PortalPageForm } from "../usePortalPageForm";

export interface CardSelection {
	id: string;
	step: number;
	screen?: "verify-deck" | "receipt" | "finish" | "map";
	highlight?: PreviewHighlight;
	round?: number;
	mode?: string;
}
export interface CardPreview {
	select: (selection: CardSelection) => void;
	openFirst: boolean;
	startTry: () => void;
	finishTry: (id: string, result: TryResponse) => void;
	images: Record<string, string | null | undefined>;
}

export interface SectionProps {
	cardPreview?: CardPreview;
	verifyTry?: ReactNode;
	project: Project;
	page: PortalPageForm;
	readOnly: boolean;
	flags: OptionFlags;
	verificationTopics?: VerificationTopicsResponse;
	isVerificationTopicsLoading?: boolean;
}

/** An option as its page writes it: the stepper's row without its key. */
export type OptionContent = Omit<StepperOption, "key">;

/** A page's options by key, and anything it keeps mounted beside them (its modals). */
export interface SectionContent {
	options: Record<string, OptionContent>;
	extra?: ReactNode;
}

/** A switch or box's value in a summary line. */
export const onOff = (on: boolean, onText: string, offText: string) =>
	on ? onText : offText;

/** Markdown in one line: its words without marks. */
export const plainLine = (markdown: string) =>
	markdown
		.replace(/[#*_>`~[\]()!-]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
