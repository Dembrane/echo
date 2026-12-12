import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { useDebouncedValue } from "@mantine/hooks";
import {
	ArrowsClockwiseIcon,
	BriefcaseIcon,
	BuildingsIcon,
	CertificateIcon,
	ChatCircleIcon,
	ChatsCircleIcon,
	FileTextIcon,
	FolderOpenIcon,
	FoldersIcon,
	GearIcon,
	GraduationCapIcon,
	HandshakeIcon,
	type Icon,
	KanbanIcon,
	LifebuoyIcon,
	ReceiptIcon,
	ShieldCheckIcon,
	ThumbsUpIcon,
	UsersIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useLocation } from "react-router";
import { API_BASE_URL } from "@/config";
import {
	canSearchStaffRecords,
	getStaffNavCommandItems,
} from "@/features/staff/shell/navConfig";
import { useV2Me } from "@/hooks/useV2Me";
import { stripLanguagePrefix } from "@/lib/language";
import { useRecents } from "./useRecents";

// Shared search-hit builder for the command palette (SearchBlock) and the
// organisations home page (WorkspaceSelectorRoute), which show the same results.

// Both WorkspaceLite (/v2/workspaces) and WorkspaceSummary satisfy this
// structurally, so either source can feed the hook.
export interface SearchWorkspace {
	id: string;
	name: string;
	org_id: string;
	org_name: string;
}

export interface SearchHit {
	id: string;
	icon: Icon;
	label: string;
	subtitle?: string;
	href: string;
}

// GET /api/home/search: deep search over projects, conversations,
// transcripts and chats, access-scoped server-side.
interface HomeSearchResponse {
	projects: {
		id: string;
		name: string | null;
		workspaceId: string | null;
	}[];
	conversations: {
		id: string;
		projectId: string | null;
		projectName: string | null;
		workspaceId: string | null;
		displayLabel: string;
	}[];
	transcripts: {
		id: string;
		conversationId: string | null;
		conversationLabel: string | null;
		projectId: string | null;
		workspaceId: string | null;
		excerpt: string | null;
	}[];
	chats: {
		id: string;
		projectId: string | null;
		projectName: string | null;
		workspaceId: string | null;
		name: string | null;
	}[];
}

type StaffRecordKind =
	| "organisation"
	| "partner"
	| "person"
	| "deal"
	| "quote"
	| "invoice"
	| "subscription"
	| "shared_workspace"
	| "certificate"
	| "training"
	| "ticket"
	| "feedback"
	| "compliance";

interface StaffSearchApiItem {
	readonly kind?: string | null;
	readonly id?: string | number;
	readonly title?: string | null;
	readonly name?: string | null;
	readonly label?: string | null;
	readonly subject?: string | null;
	readonly email?: string | null;
	readonly subtitle?: string | null;
	readonly status?: string | null;
	readonly href?: string | null;
	readonly to?: string | null;
	readonly url?: string | null;
}

interface StaffSearchApiResponse {
	readonly items?: readonly StaffSearchApiItem[];
	readonly results?: readonly StaffSearchApiItem[];
}

const EMPTY_SEARCH: HomeSearchResponse = {
	chats: [],
	conversations: [],
	projects: [],
	transcripts: [],
};

const MAX_HITS = 40;
const EXCERPT_LENGTH = 60;

// Settings shortcuts surfaced in search. Labels are translated at build time.
const SETTINGS_LINKS: { href: string; label: () => string }[] = [
	{ href: "/settings/account", label: () => t`Account & security` },
	{ href: "/settings/access", label: () => t`My access` },
	{ href: "/settings/appearance", label: () => t`Appearance` },
];

const STAFF_KIND_ICONS: Readonly<Record<StaffRecordKind, Icon>> = {
	certificate: CertificateIcon,
	compliance: ShieldCheckIcon,
	deal: KanbanIcon,
	feedback: ThumbsUpIcon,
	invoice: ReceiptIcon,
	organisation: BuildingsIcon,
	partner: HandshakeIcon,
	person: UsersIcon,
	quote: FileTextIcon,
	shared_workspace: BriefcaseIcon,
	subscription: ArrowsClockwiseIcon,
	ticket: LifebuoyIcon,
	training: GraduationCapIcon,
};

function normalizeStaffRecordKind(
	rawKind: string | null | undefined,
): StaffRecordKind {
	switch (rawKind?.toLowerCase()) {
		case "account":
		case "org":
		case "organisation":
		case "organisations":
			return "organisation";
		case "partner":
		case "partners":
			return "partner";
		case "contact":
		case "member":
		case "people":
		case "person":
		case "user":
			return "person";
		case "deal":
		case "deals":
		case "opportunity":
			return "deal";
		case "offer":
		case "offers":
		case "quote":
		case "quotes":
			return "quote";
		case "invoice":
		case "invoices":
			return "invoice";
		case "billing":
		case "subscription":
		case "subscriptions":
			return "subscription";
		case "shared-workspace":
		case "shared_workspace":
		case "shared_workspaces":
			return "shared_workspace";
		case "certificate":
		case "certificates":
		case "license":
		case "licence":
			return "certificate";
		case "course":
		case "training":
		case "trainings":
			return "training";
		case "support":
		case "ticket":
		case "tickets":
			return "ticket";
		case "feedback":
		case "response-feedback":
		case "response_feedback":
			return "feedback";
		case "compliance":
			return "compliance";
		default:
			return "organisation";
	}
}

function getStaffRecordKindLabel(kind: StaffRecordKind): string {
	switch (kind) {
		case "organisation":
			return t`Organisation`;
		case "partner":
			return t`Partner`;
		case "person":
			return t`Person`;
		case "deal":
			return t`Deal`;
		case "quote":
			return t`Quote`;
		case "invoice":
			return t`Invoice`;
		case "subscription":
			return t`Subscription`;
		case "shared_workspace":
			return t`Shared workspace`;
		case "certificate":
			return t`Certificate`;
		case "training":
			return t`Training`;
		case "ticket":
			return t`Ticket`;
		case "feedback":
			return t`Response feedback`;
		case "compliance":
			return t`Compliance`;
	}
}

function defaultStaffRecordHref(kind: StaffRecordKind, id: string): string {
	const encoded = encodeURIComponent(id);
	switch (kind) {
		case "organisation":
			return `/staff/accounts/${encoded}`;
		case "partner":
			return `/staff/partners/${encoded}`;
		case "person":
			return `/staff/people/${encoded}`;
		case "deal":
			return `/staff/deals/${encoded}`;
		case "quote":
			return "/staff/quotes";
		case "invoice":
			return "/staff/invoices";
		case "subscription":
			return "/staff/subscriptions";
		case "shared_workspace":
			return "/staff/shared-workspaces";
		case "certificate":
		case "training":
			return "/staff/training";
		case "ticket":
			return `/staff/support/${encoded}`;
		case "feedback":
			return "/staff/response-feedback";
		case "compliance":
			return "/staff/compliance";
	}
}

function normalizeStaffRecordHref(path: string): string {
	return path.replace(/^\/admin(?=\/|$|\?|#)/, "/staff");
}

function toStaffRecordHit(
	item: StaffSearchApiItem,
	index: number,
): SearchHit | null {
	const kind = normalizeStaffRecordKind(item.kind);
	const rawId = item.id !== undefined ? String(item.id) : `${kind}-${index}`;
	const label =
		item.title?.trim() ||
		item.label?.trim() ||
		item.name?.trim() ||
		item.subject?.trim() ||
		item.email?.trim() ||
		rawId;
	if (!label) return null;

	const rawHref = item.href ?? item.to ?? item.url;
	const href =
		rawHref && typeof rawHref === "string"
			? normalizeStaffRecordHref(rawHref)
			: defaultStaffRecordHref(kind, rawId);

	const categoryLabel = getStaffRecordKindLabel(kind);
	const rawSubtitle = item.subtitle?.trim() || item.status?.trim() || null;
	const subtitle =
		rawSubtitle && rawSubtitle.toLowerCase() !== categoryLabel.toLowerCase()
			? `${categoryLabel} · ${rawSubtitle}`
			: categoryLabel;

	return {
		href,
		icon: STAFF_KIND_ICONS[kind],
		id: `staff-record-${kind}-${rawId}`,
		label,
		subtitle,
	};
}

export function useSearchHits(
	query: string,
	workspaces: SearchWorkspace[],
	options: { enabled?: boolean } = {},
): { hits: SearchHit[]; isFetching: boolean } {
	const { enabled = true } = options;
	const { i18n } = useLingui();
	const { items: recents } = useRecents();
	const { data: me, isError } = useV2Me();
	const location = useLocation();

	const cleanPath = stripLanguagePrefix(location.pathname);
	const isStaffSurface =
		!isError &&
		me?.is_staff === true &&
		(cleanPath === "/staff" ||
			cleanPath.startsWith("/staff/") ||
			cleanPath === "/admin" ||
			cleanPath.startsWith("/admin/"));

	const [debouncedQ] = useDebouncedValue(query.trim(), 250);
	const deepSearch = useQuery({
		enabled: enabled && debouncedQ.length >= 2,
		// The signal aborts the request when the text changes, so a slow search for
		// an earlier prefix no longer holds a connection open.
		queryFn: async ({ signal }): Promise<HomeSearchResponse> => {
			const res = await fetch(
				`${API_BASE_URL}/home/search?query=${encodeURIComponent(debouncedQ)}&limit=5`,
				{ credentials: "include", signal },
			);
			if (!res.ok) return EMPTY_SEARCH;
			return res.json();
		},
		queryKey: ["home-search", debouncedQ],
		staleTime: 30_000,
	});

	const canSearch =
		enabled &&
		isStaffSurface &&
		canSearchStaffRecords(me) &&
		debouncedQ.length >= 2;
	const staffSearch = useQuery({
		enabled: canSearch,
		gcTime: 0,
		queryFn: async ({ signal }): Promise<readonly StaffSearchApiItem[]> => {
			const res = await fetch(
				`${API_BASE_URL}/v2/admin/search?q=${encodeURIComponent(debouncedQ)}&limit=20`,
				{ credentials: "include", signal },
			);
			if (!res.ok) return [];
			const data = (await res.json()) as StaffSearchApiResponse;
			if (Array.isArray(data.items)) return data.items;
			if (Array.isArray(data.results)) return data.results;
			return [];
		},
		queryKey: [
			"v2",
			"admin",
			"search",
			"sidebar",
			me?.directus_user_id,
			me?.staff_policies,
			debouncedQ,
		],
		retry: false,
		staleTime: 15_000,
	});

	// biome-ignore lint/correctness/useExhaustiveDependencies: `t` macro reads the active locale, so labels must recompute on language switch.
	const hits = useMemo<SearchHit[]>(() => {
		const needle = query.trim().toLowerCase();
		// O(1) workspace lookups for the deep-result loops below.
		const wsById = new Map(workspaces.map((w) => [w.id, w]));

		const staffNavItems = isStaffSurface ? getStaffNavCommandItems(me) : [];
		const toStaffNavHit = (
			item: (typeof staffNavItems)[number],
		): SearchHit => ({
			href: item.to,
			icon: item.icon,
			id: `staff-${item.id}`,
			label: item.label,
			subtitle: item.subtitle
				? `${item.sectionLabel} · ${item.subtitle}`
				: item.sectionLabel,
		});

		const orgs = new Map<string, { name: string }>();
		for (const ws of workspaces) {
			if (ws.org_id && !orgs.has(ws.org_id)) {
				orgs.set(ws.org_id, { name: ws.org_name || "" });
			}
		}

		const all: SearchHit[] = [];
		for (const [id, o] of orgs) {
			all.push({
				href: `/o/${id}/overview`,
				icon: BuildingsIcon,
				id: `org-${id}`,
				label: o.name,
				subtitle: `${t`Organisation`} / ${o.name}`,
			});
		}
		for (const ws of workspaces) {
			all.push({
				href: `/w/${ws.id}/home`,
				icon: FoldersIcon,
				id: `ws-${ws.id}`,
				label: ws.name,
				subtitle: `${ws.org_name} / ${ws.name}`,
			});
		}
		const userName = me?.display_name || t`Account`;
		for (const s of SETTINGS_LINKS) {
			const label = s.label();
			all.push({
				href: s.href,
				icon: GearIcon,
				id: `setting-${s.href}`,
				label,
				subtitle: `${userName} / ${label}`,
			});
		}

		if (!needle) {
			// No query: show staff pages (when on staff surface), recents, then everything.
			const recentHits: SearchHit[] = recents.map((r) => {
				const match = r.href.match(/\/w\/([^/]+)/);
				const ws = match ? wsById.get(match[1]) : undefined;
				let subtitle =
					r.parent ?? (r.kind === "project" ? t`Project` : t`Workspace`);
				if (ws) {
					subtitle =
						r.kind === "project"
							? `${ws.org_name} / ${ws.name} / ${r.label}`
							: `${ws.org_name} / ${ws.name}`;
				}
				return {
					href: r.href,
					icon: r.kind === "project" ? FolderOpenIcon : FoldersIcon,
					id: `recent-${r.kind}-${r.id}`,
					label: r.label,
					subtitle,
				};
			});
			const staffPageHits = staffNavItems.map(toStaffNavHit);
			const seen = new Set(recentHits.map((h) => h.label.toLowerCase()));
			const rest = all.filter((h) => !seen.has(h.label.toLowerCase()));
			return [...staffPageHits, ...recentHits, ...rest].slice(0, MAX_HITS);
		}

		// Split on whitespace so "Marketing Acme" matches "Acme Marketing".
		const tokens = needle.split(/\s+/).filter(Boolean);

		const staffRecordHits: SearchHit[] = [];
		if (canSearch) {
			const seenStaffRecordIds = new Set<string>();
			const rawStaffItems = staffSearch.data ?? [];
			for (let i = 0; i < rawStaffItems.length; i++) {
				const hit = toStaffRecordHit(rawStaffItems[i], i);
				if (!hit || seenStaffRecordIds.has(hit.id)) continue;
				seenStaffRecordIds.add(hit.id);
				staffRecordHits.push(hit);
			}
		}

		const matchingStaffNavHits: SearchHit[] = staffNavItems
			.filter((item) => {
				const hay = [
					item.label,
					item.subtitle ?? "",
					item.sectionLabel,
					...(item.keywords ?? []),
				]
					.join(" ")
					.toLowerCase();
				return tokens.every((tok) => hay.includes(tok));
			})
			.map(toStaffNavHit);

		const clientHits = all.filter((h) => {
			const hay = `${h.label} ${h.subtitle ?? ""}`.toLowerCase();
			return tokens.every((tok) => hay.includes(tok));
		});

		// Deep results from /home/search, deduped by destination so the same
		// page never shows twice (e.g. a recents row + a project hit, or a
		// conversation hit + its own transcript hit). Staff record hits and staff
		// pages sit above workspace/project/conversation/transcript hits.
		const merged: SearchHit[] = [
			...staffRecordHits,
			...matchingStaffNavHits,
			...clientHits,
		];
		const seenWorkspaceHrefs = new Set(clientHits.map((h) => h.href));
		const push = (hit: SearchHit) => {
			if (seenWorkspaceHrefs.has(hit.href)) return;
			seenWorkspaceHrefs.add(hit.href);
			merged.push(hit);
		};

		const deep = deepSearch.data ?? EMPTY_SEARCH;
		for (const p of deep.projects) {
			if (!p.workspaceId) continue;
			const ws = wsById.get(p.workspaceId);
			const subtitle = ws
				? `${ws.org_name} / ${ws.name} / ${p.name ?? t`Project`}`
				: t`Project`;
			push({
				href: `/w/${p.workspaceId}/projects/${p.id}/home`,
				icon: FolderOpenIcon,
				id: `proj-${p.id}`,
				label: p.name ?? t`Project`,
				subtitle,
			});
		}
		for (const c of deep.conversations) {
			if (!c.workspaceId || !c.projectId) continue;
			const ws = wsById.get(c.workspaceId);
			const subtitle = ws
				? `${ws.org_name} / ${ws.name} / ${c.projectName || t`Project`} / ${c.displayLabel}`
				: c.projectName
					? `${c.projectName} / ${c.displayLabel}`
					: t`Conversation`;
			push({
				href: `/w/${c.workspaceId}/projects/${c.projectId}/conversations/${c.id}`,
				icon: ChatCircleIcon,
				id: `conv-${c.id}`,
				label: c.displayLabel,
				subtitle,
			});
		}
		for (const tr of deep.transcripts) {
			if (!tr.workspaceId || !tr.projectId || !tr.conversationId) continue;
			const ws = wsById.get(tr.workspaceId);
			const path = ws
				? `${ws.org_name} / ${ws.name} / ${tr.conversationLabel ?? t`Transcript`}`
				: t`Transcript`;
			const subtitle = tr.excerpt
				? `${path}: "${tr.excerpt.slice(0, EXCERPT_LENGTH)}..."`
				: path;
			push({
				href: `/w/${tr.workspaceId}/projects/${tr.projectId}/conversations/${tr.conversationId}`,
				icon: FileTextIcon,
				id: `chunk-${tr.id}`,
				label: tr.conversationLabel ?? t`Transcript`,
				subtitle,
			});
		}
		for (const ch of deep.chats) {
			if (!ch.workspaceId || !ch.projectId) continue;
			const ws = wsById.get(ch.workspaceId);
			const subtitle = ws
				? `${ws.org_name} / ${ws.name} / ${ch.projectName || t`Project`} / ${ch.name ?? t`Chat`}`
				: ch.projectName
					? `${ch.projectName} / ${ch.name ?? t`Chat`}`
					: t`Chat`;
			push({
				href: `/w/${ch.workspaceId}/projects/${ch.projectId}/chats/${ch.id}`,
				icon: ChatsCircleIcon,
				id: `chat-${ch.id}`,
				label: ch.name ?? t`Chat`,
				subtitle,
			});
		}

		return merged.slice(0, MAX_HITS);
	}, [
		query,
		debouncedQ,
		workspaces,
		recents,
		deepSearch.data,
		canSearch,
		staffSearch.data,
		isStaffSurface,
		me,
		i18n.locale,
	]);

	return {
		hits,
		isFetching: deepSearch.isFetching || (canSearch && staffSearch.isFetching),
	};
}
