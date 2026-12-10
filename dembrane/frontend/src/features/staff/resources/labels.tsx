import { t } from "@lingui/core/macro";
import { Badge } from "@mantine/core";
import { roles, tagTints } from "@/colors";
import type { ResourceType, ResourceVisibility } from "./api";

export function resourceTypeLabel(type: ResourceType): string {
	switch (type) {
		case "legal":
			return t`Legal`;
		case "assessment":
			return t`Assessment`;
		case "checklist":
			return t`Checklist`;
		case "security":
			return t`Security`;
		case "commercial":
			return t`Commercial`;
		case "template":
			return t`Template`;
	}
}

const TYPE_TINT: Record<ResourceType, string> = {
	assessment: tagTints.mauve,
	checklist: tagTints.lime,
	commercial: tagTints.amber,
	legal: tagTints.blue,
	security: tagTints.cyan,
	template: tagTints.neutral,
};

export function ResourceTypeBadge({ type }: { type: ResourceType }) {
	return (
		<Badge
			size="sm"
			variant="filled"
			style={{ background: TYPE_TINT[type], color: roles.text }}
		>
			{resourceTypeLabel(type)}
		</Badge>
	);
}

export function visibilityLabel(visibility: ResourceVisibility): string {
	switch (visibility) {
		case "public":
			return t`Public`;
		case "room_member":
			return t`Room members`;
		case "org_specific":
			return t`One organisation`;
		case "staff_only":
			return t`Staff only`;
	}
}

const VISIBILITY_COLOR: Record<ResourceVisibility, string> = {
	org_specific: "limeYellow",
	public: "green",
	room_member: "primary",
	staff_only: "gray",
};

export function VisibilityBadge({
	visibility,
	orgName,
}: {
	visibility: ResourceVisibility;
	orgName?: string | null;
}) {
	return (
		<Badge size="sm" variant="outline" color={VISIBILITY_COLOR[visibility]}>
			{visibility === "org_specific" && orgName
				? `${visibilityLabel(visibility)}: ${orgName}`
				: visibilityLabel(visibility)}
		</Badge>
	);
}

export function personaLabel(label: string): string {
	switch (label) {
		case "go_ahead":
			return t`Gives the go-ahead`;
		case "rollout":
			return t`Runs the rollout`;
		case "it_security":
			return t`Checks IT and security`;
		case "privacy_ai":
			return t`Checks privacy and AI rules`;
		case "contract_purchasing":
			return t`Handles the contract and purchasing`;
		case "staff_stakeholders":
			return t`Represents staff or stakeholders`;
		case "all":
			return t`Everyone`;
		default:
			return label;
	}
}

export function personaShortLabel(label: string): string {
	switch (label) {
		case "go_ahead":
			return t`Decision Maker`;
		case "rollout":
			return t`Rollout`;
		case "it_security":
			return t`IT & Security`;
		case "privacy_ai":
			return t`Privacy & AI`;
		case "contract_purchasing":
			return t`Purchasing`;
		case "staff_stakeholders":
			return t`Team`;
		case "all":
			return t`Everyone`;
		default:
			return label;
	}
}

export function formatDate(iso: string | null | undefined): string {
	if (!iso) return "";
	const d = new Date(iso);
	return Number.isNaN(d.getTime())
		? iso
		: new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(d);
}

export function formatDwell(seconds: number): string {
	if (seconds <= 0) return "0s";
	const m = Math.floor(seconds / 60);
	const s = Math.round(seconds % 60);
	return m === 0 ? `${s}s` : s === 0 ? `${m}m` : `${m}m ${s}s`;
}
