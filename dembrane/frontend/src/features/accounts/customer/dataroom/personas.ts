import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import {
	CheckCircleIcon,
	CheckSquareIcon,
	ClipboardTextIcon,
	CopyIcon,
	FileTextIcon,
	type Icon,
	LockKeyIcon,
	RocketLaunchIcon,
	ScalesIcon,
	ShieldCheckIcon,
	SquaresFourIcon,
	UsersIcon,
} from "@phosphor-icons/react";
import { tagTints } from "@/colors";
import type { DataRoomResource, Persona, ResourceType } from "./api";

/** All resources followed by the six buyer-committee lenses, in the order the lens bar shows them. */
export const PERSONAS: ReadonlyArray<{
	id: Persona;
	label: () => string;
	Icon: Icon;
}> = [
	{ Icon: SquaresFourIcon, id: "all", label: () => t`All resources` },
	{
		Icon: ShieldCheckIcon,
		id: "privacy_ai",
		label: () => t`Privacy & AI (DPO)`,
	},
	{
		Icon: LockKeyIcon,
		id: "it_security",
		label: () => t`IT & Security (CISO)`,
	},
	{
		Icon: ScalesIcon,
		id: "contract_purchasing",
		label: () => t`Contract & Purchasing`,
	},
	{ Icon: CheckCircleIcon, id: "go_ahead", label: () => t`Decision Maker` },
	{ Icon: RocketLaunchIcon, id: "rollout", label: () => t`Project & Rollout` },
	{
		Icon: UsersIcon,
		id: "staff_stakeholders",
		label: () => t`Team & Stakeholders`,
	},
];

export const isPersona = (value: string | null | undefined): value is Persona =>
	PERSONAS.some((p) => p.id === value);

export const personaLabel = (id: string): string =>
	PERSONAS.find((p) => p.id === id)?.label() ?? id;

/** Short persona names for the "Tailored for" line and people's role tags. */
export const personaShortLabel = (id: string): string => {
	switch (id) {
		case "privacy_ai":
			return t`Privacy & AI`;
		case "it_security":
			return t`IT & Security`;
		case "contract_purchasing":
			return t`Contract & Purchasing`;
		case "go_ahead":
			return t`Decision Maker`;
		case "rollout":
			return t`Project & Rollout`;
		case "staff_stakeholders":
			return t`Team & Stakeholders`;
		case "all":
			return t`All resources`;
		default:
			return humanise(id);
	}
};

/** Each resource type's categorical tint (never a status colour) and icon. */
export const RESOURCE_TYPES: Record<
	ResourceType,
	{ label: () => string; badgeColor: string; tint: string; Icon: Icon }
> = {
	assessment: {
		badgeColor: "yellow",
		Icon: ClipboardTextIcon,
		label: () => t`Assessment`,
		tint: tagTints.amber,
	},
	checklist: {
		badgeColor: "limeYellow",
		Icon: CheckSquareIcon,
		label: () => t`Checklist`,
		tint: tagTints.lime,
	},
	commercial: {
		badgeColor: "blue",
		Icon: FileTextIcon,
		label: () => t`Commercial`,
		tint: tagTints.blue,
	},
	legal: {
		badgeColor: "mauve",
		Icon: ScalesIcon,
		label: () => t`Legal`,
		tint: tagTints.mauve,
	},
	security: {
		badgeColor: "cyan",
		Icon: ShieldCheckIcon,
		label: () => t`Security`,
		tint: tagTints.cyan,
	},
	template: {
		badgeColor: "gray",
		Icon: CopyIcon,
		label: () => t`Template`,
		tint: tagTints.neutral,
	},
};

export const RESOURCE_TYPE_ORDER: ResourceType[] = [
	"legal",
	"security",
	"assessment",
	"checklist",
	"commercial",
	"template",
];

/** Status chips use the semantic roles: green done, blue to act on, yellow open. */
export const statusChip = (
	status: string,
): { label: string; color: string } => {
	switch (status) {
		case "verified":
			return { color: "green", label: t`Verified` };
		case "signed":
			return { color: "green", label: t`Signed` };
		case "ready_to_sign":
			return { color: "blue", label: t`Ready to sign` };
		case "in_review":
			return { color: "yellow", label: t`In review` };
		default:
			return { color: "gray", label: t`Reference` };
	}
};

/** A resource speaks to a persona when its audiences name that persona or everyone. */
export const matchesPersona = (r: DataRoomResource, persona: Persona) =>
	persona === "all" ||
	r.audiences.includes(persona) ||
	r.audiences.includes("all");

/**
 * Whether a resource appears in the prioritised section for a persona (or in All resources).
 * Matches partitionResourcesForPersona so persona pill counts equal the cards shown.
 */
export const isPrioritisedForPersona = (
	r: DataRoomResource,
	persona: Persona,
) => persona === "all" || r.pinned || matchesPersona(r, persona);

const byPinnedThenPosition = (a: DataRoomResource, b: DataRoomResource) =>
	Number(b.pinned) - Number(a.pinned) || a.position - b.position;

export function filterResourcesByTypeAndSearch(
	resources: DataRoomResource[],
	typeFilter: ResourceType | "all",
	searchQuery: string,
): DataRoomResource[] {
	const needle = searchQuery.trim().toLowerCase();
	return resources
		.filter((r) => typeFilter === "all" || r.resource_type === typeFilter)
		.filter(
			(r) =>
				!needle ||
				r.title.toLowerCase().includes(needle) ||
				r.summary.toLowerCase().includes(needle),
		)
		.sort(byPinnedThenPosition);
}

/**
 * Two-tier grouping, never hiding: under a persona lens, what that persona needs (or what
 * staff pinned) comes first and everything else stays underneath. Under All there is one
 * list, pinned first.
 */
export function partitionResourcesForPersona(
	resources: DataRoomResource[],
	activePersona: Persona,
	typeFilter: ResourceType | "all",
	searchQuery: string,
): { prioritised: DataRoomResource[]; other: DataRoomResource[] } {
	const visible = filterResourcesByTypeAndSearch(
		resources,
		typeFilter,
		searchQuery,
	);
	if (activePersona === "all") return { other: visible, prioritised: [] };
	const prioritised = visible.filter((r) =>
		isPrioritisedForPersona(r, activePersona),
	);
	return {
		other: visible.filter((r) => !prioritised.includes(r)),
		prioritised,
	};
}

/** Human-readable labels for raw compliance framework keys in the data room rail. */
export function complianceFrameworkLabel(framework: string): string {
	switch (framework.trim().toLowerCase()) {
		case "ai_act":
			return t`EU AI Act`;
		case "bio_iso27001":
			return t`BIO / ISO 27001`;
		case "gibit":
			return "GIBIT";
		case "dpia":
			return "DPIA";
		case "dpa":
			return "DPA";
		case "data_residency":
			return t`EU data residency`;
		case "subprocessor_notice":
			return t`Subprocessor Notice`;
		default:
			return humanise(framework);
	}
}

/** A small set of statuses that count as finished for MAP steps and compliance. */
export const isDone = (status: string) =>
	["done", "completed", "complete", "verified", "active", "signed"].includes(
		status,
	);

export const formatDate = (iso: string | null | undefined): string => {
	if (!iso) return "";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return date.toLocaleDateString(i18n.locale || "en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
};

export const initials = (
	name: string | null | undefined,
	email = "",
): string => {
	const source = (name || email.split("@")[0] || "?").trim();
	const parts = source.split(/[\s._-]+/).filter(Boolean);
	return (
		parts.length > 1
			? `${parts[0][0]}${parts[parts.length - 1][0]}`
			: source.slice(0, 2)
	).toUpperCase();
};

/** "offer_sent" reads as "Offer sent". */
export const humanise = (value: string) =>
	value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
