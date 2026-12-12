import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Badge, CloseButton, Modal, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import {
	Buildings,
	GraduationCap,
	Handshake,
	type Icon,
	Kanban,
	Keyboard,
	Lifebuoy,
	MagnifyingGlass,
	Receipt,
	Users,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { apiJson } from "@/lib/apiJson";
import {
	openStaffCommandPalette,
	STAFF_COMMAND_PALETTE_OPEN_EVENT,
} from "./commandPaletteEvents";
import {
	KeyboardShortcutsModal,
	openKeyboardShortcutsModal,
	STAFF_SHORTCUTS_MODAL_OPEN_EVENT,
} from "./KeyboardShortcutsModal";
import {
	canSearchStaffRecords,
	getStaffNavCommandItems,
	resolveStaffPolicySet,
	type StaffAccessSubject,
	type StaffCommandItem,
	type StaffCommandKind,
} from "./navConfig";

type SearchEntityKind = Exclude<StaffCommandKind, "page"> | "quote";

export interface StaffSearchCommandItem extends Omit<StaffCommandItem, "kind"> {
	readonly kind: StaffCommandKind | "quote";
}

type PaletteCommandEntry = StaffSearchCommandItem & {
	readonly onSelect?: () => void;
};

export { openStaffCommandPalette, STAFF_COMMAND_PALETTE_OPEN_EVENT };

interface RawSearchRecord {
	readonly email?: string | null;
	readonly href?: string | null;
	readonly id?: string | number;
	readonly kind?: string | null;
	readonly label?: string | null;
	readonly name?: string | null;
	readonly slug?: string | null;
	readonly status?: string | null;
	readonly subject?: string | null;
	readonly subtitle?: string | null;
	readonly title?: string | null;
	readonly to?: string | null;
	readonly type?: string | null;
	readonly url?: string | null;
}

const KIND_ICONS: Readonly<Record<SearchEntityKind, Icon>> = {
	deal: Kanban,
	organisation: Buildings,
	partner: Handshake,
	person: Users,
	quote: Receipt,
	ticket: Lifebuoy,
	training: GraduationCap,
};

function getCommandKindSectionLabel(kind: SearchEntityKind): string {
	switch (kind) {
		case "deal":
			return t`Deals`;
		case "organisation":
			return t`Organisations`;
		case "partner":
			return t`Partners`;
		case "person":
			return t`People`;
		case "quote":
			return t`Quotes`;
		case "ticket":
			return t`Tickets`;
		case "training":
			return t`Trainings`;
	}
}

function normalizeKind(rawKind: string | null | undefined): SearchEntityKind {
	switch (rawKind?.toLowerCase()) {
		case "account":
		case "org":
		case "organisation":
		case "organisations":
			return "organisation";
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
		case "support":
		case "ticket":
		case "tickets":
			return "ticket";
		case "partner":
		case "partners":
			return "partner";
		case "course":
		case "training":
		case "trainings":
			return "training";
		default:
			return "organisation";
	}
}

function normalizeStaffHref(path: string): string {
	return path.replace(/^\/admin(?=\/|$|\?|#)/, "/staff");
}

function defaultEntityHref(kind: SearchEntityKind, id: string): string {
	const encoded = encodeURIComponent(id);
	switch (kind) {
		case "organisation":
			return `/staff/accounts/${encoded}`;
		case "person":
			return `/staff/people/${encoded}`;
		case "deal":
			return `/staff/deals/${encoded}`;
		case "quote":
			return "/staff/quotes";
		case "ticket":
			return `/staff/support/${encoded}`;
		case "partner":
			return `/staff/partners/${encoded}`;
		case "training":
			return "/staff/training";
	}
}

function defaultEntityCollectionHref(kind: SearchEntityKind): string {
	switch (kind) {
		case "organisation":
			return "/staff/organisations";
		case "person":
			return "/staff/people";
		case "deal":
			return "/staff/deals";
		case "quote":
			return "/staff/quotes";
		case "ticket":
			return "/staff/support";
		case "partner":
			return "/staff/partners";
		case "training":
			return "/staff/training";
	}
}

function toCommandItem(
	raw: RawSearchRecord,
	fallbackKind?: SearchEntityKind,
	index = 0,
): StaffSearchCommandItem | null {
	const kind = fallbackKind ?? normalizeKind(raw.kind ?? raw.type);
	const rawId = raw.id !== undefined && raw.id !== null ? String(raw.id) : "";
	const label =
		raw.label ?? raw.title ?? raw.name ?? raw.subject ?? raw.email ?? rawId;
	if (!label) return null;

	const id = rawId || `${kind}-${index}-${label}`;
	const rawTo =
		raw.to ??
		raw.href ??
		raw.url ??
		(rawId
			? defaultEntityHref(kind, rawId)
			: defaultEntityCollectionHref(kind));
	const to = normalizeStaffHref(rawTo);
	const subtitle =
		raw.subtitle ??
		(raw.email && raw.email !== label ? raw.email : undefined) ??
		raw.slug ??
		raw.status ??
		undefined;

	return {
		icon: KIND_ICONS[kind],
		id: `entity:${kind}:${id}`,
		kind,
		label,
		sectionLabel: getCommandKindSectionLabel(kind),
		subtitle: subtitle ?? undefined,
		to,
	};
}

export function normalizeStaffSearchResponse(
	payload: unknown,
): StaffSearchCommandItem[] {
	if (!payload) return [];
	if (Array.isArray(payload)) {
		return payload
			.map((entry, idx) =>
				entry && typeof entry === "object"
					? toCommandItem(entry as RawSearchRecord, undefined, idx)
					: null,
			)
			.filter((item): item is StaffSearchCommandItem => item !== null);
	}

	if (typeof payload !== "object") return [];
	const record = payload as Record<string, unknown>;
	const out: StaffSearchCommandItem[] = [];

	const flatList = Array.isArray(record.results)
		? record.results
		: Array.isArray(record.items)
			? record.items
			: null;

	if (flatList) {
		for (let i = 0; i < flatList.length; i++) {
			const entry = flatList[i];
			if (entry && typeof entry === "object") {
				const mapped = toCommandItem(entry as RawSearchRecord, undefined, i);
				if (mapped) out.push(mapped);
			}
		}
	}

	const buckets: ReadonlyArray<readonly [string, SearchEntityKind]> = [
		["organisations", "organisation"],
		["accounts", "organisation"],
		["people", "person"],
		["users", "person"],
		["deals", "deal"],
		["quotes", "quote"],
		["offers", "quote"],
		["tickets", "ticket"],
		["partners", "partner"],
		["trainings", "training"],
	];

	for (const [key, bucketKind] of buckets) {
		const list = record[key];
		if (!Array.isArray(list)) continue;
		for (let i = 0; i < list.length; i++) {
			const entry = list[i];
			if (entry && typeof entry === "object") {
				const mapped = toCommandItem(entry as RawSearchRecord, bucketKind, i);
				if (mapped) out.push(mapped);
			}
		}
	}

	const seen = new Set<string>();
	return out.filter((item) => {
		if (seen.has(item.id)) return false;
		seen.add(item.id);
		return true;
	});
}

function matchesPageQuery(
	item: StaffSearchCommandItem,
	query: string,
): boolean {
	const needle = query.trim().toLowerCase();
	if (!needle) return true;
	const haystacks = [
		item.label,
		item.subtitle ?? "",
		item.sectionLabel,
		...(item.keywords ?? []),
	];
	return haystacks.some((part) => part.toLowerCase().includes(needle));
}

export interface StaffCommandPaletteProps {
	readonly defaultOpened?: boolean;
	readonly enableGlobalShortcut?: boolean;
	readonly onClose?: () => void;
	readonly onOpenedChange?: (opened: boolean) => void;
	readonly opened?: boolean;
	readonly subject?: StaffAccessSubject | null;
}

export const StaffCommandPalette = ({
	defaultOpened = false,
	enableGlobalShortcut = true,
	onClose,
	onOpenedChange,
	opened: controlledOpened,
	subject,
}: StaffCommandPaletteProps) => {
	const [internalOpened, setInternalOpened] = useState(defaultOpened);
	const [query, setQuery] = useState("");
	const [debouncedQuery] = useDebouncedValue(query.trim(), 150);
	const [activeIndex, setActiveIndex] = useState(0);
	const inputRef = useRef<HTMLInputElement>(null);

	const location = useLocation();
	const navigate = useI18nNavigate();
	const { data: me, isError } = useV2Me({ enabled: subject === undefined });

	const opened = controlledOpened ?? internalOpened;

	const setOpened = useCallback(
		(next: boolean) => {
			if (controlledOpened === undefined) {
				setInternalOpened(next);
			}
			onOpenedChange?.(next);
			if (!next) {
				onClose?.();
			}
		},
		[controlledOpened, onClose, onOpenedChange],
	);

	// Cmd+K / Ctrl+K and STAFF_COMMAND_PALETTE_OPEN_EVENT are handled globally by
	// SearchBlock (which merges staff records, staff pages, and workspace hits).
	// Keep closing if this palette was explicitly opened and shortcuts (?) open.
	useEffect(() => {
		const handleShortcutsOpen = () => {
			setOpened(false);
		};
		window.addEventListener(
			STAFF_SHORTCUTS_MODAL_OPEN_EVENT,
			handleShortcutsOpen,
		);
		return () => {
			window.removeEventListener(
				STAFF_SHORTCUTS_MODAL_OPEN_EVENT,
				handleShortcutsOpen,
			);
		};
	}, [setOpened]);

	const effectiveSubject =
		subject !== undefined ? subject : isError ? null : me;

	const navItems = useMemo(
		() => getStaffNavCommandItems(effectiveSubject),
		[effectiveSubject],
	);

	const actionItems = useMemo<readonly PaletteCommandEntry[]>(() => {
		if (effectiveSubject !== undefined && navItems.length === 0) {
			return [];
		}
		return [
			{
				icon: Keyboard,
				id: "action:keyboard-shortcuts",
				keywords: ["shortcuts", "hotkeys", "keys", "help", "?"],
				kind: "page",
				label: t`Keyboard shortcuts (?)`,
				onSelect: () => {
					openKeyboardShortcutsModal();
				},
				sectionLabel: t`Actions`,
				subtitle: t`Global, data table, and triage hotkeys`,
				to: location.pathname,
			},
		];
	}, [effectiveSubject, location.pathname, navItems.length]);

	const filteredPages = useMemo(
		() => navItems.filter((item) => matchesPageQuery(item, query)),
		[navItems, query],
	);

	const filteredActions = useMemo(
		() => actionItems.filter((item) => matchesPageQuery(item, query)),
		[actionItems, query],
	);

	const shouldFetchRemote =
		opened &&
		debouncedQuery.length >= 2 &&
		canSearchStaffRecords(effectiveSubject);

	const { data: remoteResults = [], isFetching } = useQuery({
		enabled: shouldFetchRemote,
		gcTime: 0,
		queryFn: async ({ signal }) => {
			try {
				const data = await apiJson<unknown>(
					`/v2/admin/search?q=${encodeURIComponent(debouncedQuery)}`,
					{ signal },
				);
				return normalizeStaffSearchResponse(data);
			} catch {
				// Graceful fallback to client-side navigation items when endpoint is unavailable.
				return [];
			}
		},
		queryKey: [
			"v2",
			"admin",
			"search",
			"palette",
			effectiveSubject?.directus_user_id,
			[...resolveStaffPolicySet(effectiveSubject)].sort(),
			debouncedQuery,
		],
		retry: false,
		staleTime: 15_000,
	});

	const combinedItems = useMemo<readonly PaletteCommandEntry[]>(() => {
		if (!query.trim()) return [...filteredPages, ...filteredActions];
		return [
			...(shouldFetchRemote ? remoteResults : []),
			...filteredPages,
			...filteredActions,
		];
	}, [filteredActions, filteredPages, query, remoteResults, shouldFetchRemote]);

	const clampedActiveIndex =
		combinedItems.length === 0
			? -1
			: Math.min(Math.max(activeIndex, 0), combinedItems.length - 1);

	const handleSelect = (item: PaletteCommandEntry) => {
		setOpened(false);
		setQuery("");
		setActiveIndex(0);
		if (item.onSelect) {
			item.onSelect();
			return;
		}
		navigate(item.to);
	};

	const handleClear = () => {
		setQuery("");
		setActiveIndex(0);
		inputRef.current?.focus();
	};

	const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			if (combinedItems.length > 0) {
				setActiveIndex((prev) => (prev + 1) % combinedItems.length);
			}
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			if (combinedItems.length > 0) {
				setActiveIndex(
					(prev) => (prev - 1 + combinedItems.length) % combinedItems.length,
				);
			}
		} else if (event.key === "Enter") {
			event.preventDefault();
			const selected = combinedItems[clampedActiveIndex];
			if (selected) {
				handleSelect(selected);
			}
		} else if (event.key === "Escape") {
			event.preventDefault();
			setOpened(false);
		}
	};

	return (
		<>
			<Modal
				opened={opened}
				onClose={() => setOpened(false)}
				size="lg"
				withCloseButton={false}
				padding={0}
				centered
				styles={{ body: { padding: 0 } }}
				transitionProps={{
					duration: 0,
					onExited: () => {
						setQuery("");
						setActiveIndex(0);
					},
				}}
			>
				<div className="flex flex-col" data-testid="staff-command-palette">
					<div
						className="p-2"
						style={{
							borderBottom: "1px solid var(--mantine-color-default-border)",
						}}
					>
						<TextInput
							ref={inputRef}
							autoFocus
							value={query}
							onChange={(event) => {
								setQuery(event.currentTarget.value);
								setActiveIndex(0);
							}}
							onKeyDown={handleInputKeyDown}
							leftSection={<MagnifyingGlass size={16} weight="light" />}
							placeholder={t`Jump to staff pages, organisations, people, deals, or tickets…`}
							aria-label={t`Filter staff pages and records`}
							variant="unstyled"
							size="sm"
							rightSectionPointerEvents="auto"
							rightSection={
								query ? (
									<CloseButton
										size="sm"
										aria-label={t`Clear search`}
										onClick={handleClear}
									/>
								) : undefined
							}
						/>
					</div>

					<div
						role="listbox"
						aria-label={t`Staff command results`}
						className="max-h-96 overflow-y-auto p-1"
					>
						{combinedItems.length === 0 ? (
							<Text size="sm" c="dimmed" px="sm" py="md">
								{isFetching ? (
									<Trans>Searching…</Trans>
								) : (
									<Trans>No matching pages or records</Trans>
								)}
							</Text>
						) : (
							combinedItems.map((item, index) => {
								const ItemIcon = item.icon;
								const isActive = index === clampedActiveIndex;
								return (
									<button
										key={item.id}
										type="button"
										role="option"
										aria-selected={isActive}
										onMouseEnter={() => setActiveIndex(index)}
										onClick={() => handleSelect(item)}
										className="flex w-full items-center gap-2 px-2 py-2 text-left text-sm transition-colors"
										style={{
											backgroundColor: isActive
												? "var(--app-action-tint, var(--app-quiet))"
												: "transparent",
											color: isActive
												? "var(--mantine-color-primary-filled)"
												: "var(--mantine-color-text)",
										}}
									>
										<ItemIcon size={16} weight="light" className="shrink-0" />
										<span className="min-w-0 flex-1 truncate">
											{item.label}
										</span>
										{item.subtitle && (
											<span
												className="max-w-64 truncate text-xs"
												style={{ color: "var(--mantine-color-dimmed)" }}
											>
												{item.subtitle}
											</span>
										)}
										<Badge size="xs" color="gray" variant="outline">
											{item.sectionLabel}
										</Badge>
									</button>
								);
							})
						)}
					</div>
				</div>
			</Modal>
			<KeyboardShortcutsModal enableGlobalShortcut={enableGlobalShortcut} />
		</>
	);
};
