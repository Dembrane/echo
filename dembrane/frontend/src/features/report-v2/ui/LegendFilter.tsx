import { t } from "@lingui/core/macro";
import { Button, Popover, TextInput } from "@mantine/core";
import {
	MagnifyingGlassIcon,
	SlidersHorizontalIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { useReportV2Catalog } from "../i18n";
import { conversationTone, projectTone, toneCss } from "../model/colors";
import {
	availableFilterFacets,
	type FilterMatchResult,
} from "../model/filters";
import type {
	ColorBy,
	Filters,
	Measure,
	ReceiptKind,
	ReportIndex,
	Verification,
	ViewSpec,
} from "../types";
import classes from "./LegendFilter.module.css";
import {
	bucketTagVar,
	conversationTitle,
	groupLabel,
	KIND_ICON,
	kindLabel,
	kindTagVar,
	notVerifiedLabel,
	themeTagVar,
} from "./labels";
import bar from "./StageBar.module.css";

type CategoriesMeasure = Extract<Measure, { type: "categories" }>;

export interface LegendFilterProps {
	index: ReportIndex;
	filters: Filters;
	onUpdateFilters: (patch: Partial<Filters>) => void;
	onClearFilters: () => void;
	onSelectTheme: (themeId: string) => void;
	onSelectConversation: (conversationId: string) => void;
	/** A map of 2+ projects: opens a project in the rail. */
	onSelectProject?: (projectId: string) => void;
	matchResult: FilterMatchResult | null;
	colorBy: ColorBy;
	onColorByChange: (colorBy: ColorBy) => void;
	arranged: boolean;
	onArrangedChange: (arranged: boolean) => void;
	/** A theme under the pointer: its cards light on the map; null clears it. */
	onHoverTheme?: (themeId: string | null) => void;
}

function toggleValue<T extends string>(list: readonly T[], value: T): T[] {
	return list.includes(value)
		? list.filter((item) => item !== value)
		: [...list, value];
}

function toggleValueGroup<T extends string>(
	list: readonly T[],
	values: readonly T[],
): T[] {
	const allActive =
		values.length > 0 && values.every((value) => list.includes(value));
	if (allActive) {
		const remove = new Set(values);
		return list.filter((item) => !remove.has(item));
	}
	const next = [...list];
	for (const value of values) {
		if (!next.includes(value)) next.push(value);
	}
	return next;
}

function isBucketActive(
	buckets: readonly { measureId: string; bucketId: string }[],
	measureId: string,
	bucketId: string,
): boolean {
	return buckets.some(
		(b) => b.measureId === measureId && b.bucketId === bucketId,
	);
}

function toggleBucket(
	buckets: readonly { measureId: string; bucketId: string }[],
	measureId: string,
	bucketId: string,
): { measureId: string; bucketId: string }[] {
	if (isBucketActive(buckets, measureId, bucketId)) {
		return buckets.filter(
			(b) => !(b.measureId === measureId && b.bucketId === bucketId),
		);
	}
	return [...buckets, { bucketId, measureId }];
}

function toggleBucketGroup(
	buckets: readonly { measureId: string; bucketId: string }[],
	measureId: string,
	bucketIds: readonly string[],
): { measureId: string; bucketId: string }[] {
	const allActive =
		bucketIds.length > 0 &&
		bucketIds.every((id) => isBucketActive(buckets, measureId, id));
	if (allActive) {
		const remove = new Set(bucketIds);
		return buckets.filter(
			(b) => !(b.measureId === measureId && remove.has(b.bucketId)),
		);
	}
	const next = [...buckets];
	for (const bucketId of bucketIds) {
		if (!isBucketActive(next, measureId, bucketId)) {
			next.push({ bucketId, measureId });
		}
	}
	return next;
}

function collectMergedKeys(
	views: readonly ViewSpec[],
	by: "category" | "tag",
	measureId?: string,
): Set<string> {
	const merged = new Set<string>();
	for (const view of views) {
		if (view.type !== "grid") continue;
		for (const dim of [view.x, view.y]) {
			if (
				dim?.kind === "group" &&
				dim.by === by &&
				(by !== "category" || dim.measureId === measureId) &&
				dim.merged
			) {
				for (const key of dim.merged) merged.add(key);
			}
		}
	}
	return merged;
}

function hasUnplacedAssignment(measure: CategoriesMeasure): boolean {
	for (const val of Object.values(measure.assignments)) {
		if (val === null) return true;
	}
	return false;
}

export function LegendFilter({
	index,
	filters,
	onUpdateFilters,
	onClearFilters,
	onSelectTheme,
	onSelectConversation,
	onSelectProject,
	matchResult,
	colorBy,
	onColorByChange,
	arranged,
	onArrangedChange,
	onHoverTheme,
}: LegendFilterProps) {
	useReportV2Catalog();
	const [open, setOpen] = useState(false);
	// A row that closes under the pointer sends no leave: clear the hover with the popover.
	useEffect(() => {
		if (!open) onHoverTheme?.(null);
	}, [onHoverTheme, open]);
	const facets = useMemo(() => availableFilterFacets(index), [index]);

	const categoryMeasures = useMemo<CategoriesMeasure[]>(
		() =>
			index.artifact.measures.filter(
				(m): m is CategoriesMeasure => m.type === "categories",
			),
		[index.artifact.measures],
	);

	const mergedByMeasure = useMemo(() => {
		const map = new Map<string, Set<string>>();
		for (const measure of categoryMeasures) {
			map.set(
				measure.id,
				collectMergedKeys(index.views, "category", measure.id),
			);
		}
		return map;
	}, [categoryMeasures, index.views]);

	const mergedTags = useMemo(
		() => collectMergedKeys(index.views, "tag"),
		[index.views],
	);

	const activeCategoryMeasure = useMemo(() => {
		if (!colorBy.startsWith("category:")) return undefined;
		const id = colorBy.slice("category:".length);
		return categoryMeasures.find((m) => m.id === id);
	}, [categoryMeasures, colorBy]);

	const conversationSwatches = useMemo(() => {
		const map = new Map<string, string>();
		for (const conv of facets.conversations) {
			map.set(conv.id, toneCss(conversationTone(index, conv.id)));
		}
		return map;
	}, [facets.conversations, index]);

	const filtering = matchResult !== null;

	// Decision B: "by project" colours, filters and opens projects, like conversations.
	const renderProjectsSection = (asLegend: boolean) =>
		facets.projects.length > 1 ? (
			<div className={classes.section} data-testid="report-v2-project-legend">
				<p className={classes.sectionHeading}>{t`Projects`}</p>
				<div className={asLegend ? classes.themeList : classes.chipGroup}>
					{facets.projects.map((project) => {
						const active = filters.projectIds.includes(project.id);
						const toggle = () =>
							onUpdateFilters({
								projectIds: toggleValue(filters.projectIds, project.id),
							});
						const name = `${project.code} · ${project.name || project.code}`;
						if (!asLegend) {
							return (
								<button
									aria-pressed={active}
									className={classes.chip}
									data-active={active}
									key={project.id}
									onClick={toggle}
									type="button"
								>
									<span className={classes.chipText}>{name}</span>
								</button>
							);
						}
						return (
							<div className={classes.themeRow} key={project.id}>
								<button
									aria-pressed={active}
									className={classes.themeToggle}
									data-active={active}
									data-testid={`report-v2-project-legend-${project.code}`}
									onClick={toggle}
									type="button"
								>
									<span
										aria-hidden="true"
										className={classes.swatch}
										style={{
											backgroundColor: toneCss(projectTone(index, project.id)),
										}}
									/>
									<span className={classes.themeTitle}>{name}</span>
								</button>
								{onSelectProject ? (
									<Button
										onClick={() => {
											onSelectProject(project.id);
											setOpen(false);
										}}
										size="xs"
										variant="subtle"
									>
										{t`Open`}
									</Button>
								) : null}
							</div>
						);
					})}
				</div>
			</div>
		) : null;

	const renderThemesSection = () =>
		facets.themes.length > 0 ? (
			<div className={classes.section}>
				<p className={classes.sectionHeading}>{t`Themes`}</p>
				<div className={classes.themeList}>
					{facets.themes.map((theme) => {
						const active = filters.themeIds.includes(theme.id);
						return (
							<div className={classes.themeRow} key={theme.id}>
								<button
									aria-pressed={active}
									className={classes.themeToggle}
									data-active={active}
									onBlur={() => onHoverTheme?.(null)}
									onFocus={() => onHoverTheme?.(theme.id)}
									onMouseEnter={() => onHoverTheme?.(theme.id)}
									onMouseLeave={() => onHoverTheme?.(null)}
									onClick={() =>
										onUpdateFilters({
											themeIds: toggleValue(filters.themeIds, theme.id),
										})
									}
									type="button"
								>
									<span
										aria-hidden="true"
										className={classes.swatch}
										style={{
											backgroundColor: themeTagVar(theme.colorToken),
										}}
									/>
									<span className={classes.themeTitle}>{theme.title}</span>
								</button>
								<Button
									onClick={() => {
										onSelectTheme(theme.id);
										setOpen(false);
									}}
									size="xs"
									variant="subtle"
								>
									{t`Open`}
								</Button>
							</div>
						);
					})}
				</div>
			</div>
		) : null;

	const renderConversationsLegend = () =>
		facets.conversations.length > 0 ? (
			<div
				className={classes.section}
				data-testid="report-v2-conversation-legend"
			>
				<p className={classes.sectionHeading}>{t`Conversations`}</p>
				<div className={classes.themeList}>
					{facets.conversations.map((conversation) => {
						const active = filters.conversationIds.includes(conversation.id);
						const swatch = conversationSwatches.get(conversation.id);
						return (
							<div className={classes.themeRow} key={conversation.id}>
								<button
									aria-pressed={active}
									className={classes.themeToggle}
									data-active={active}
									data-testid={`report-v2-conversation-legend-${conversation.id}`}
									onClick={() =>
										onUpdateFilters({
											conversationIds: toggleValue(
												filters.conversationIds,
												conversation.id,
											),
										})
									}
									type="button"
								>
									<span
										aria-hidden="true"
										className={classes.swatch}
										data-testid={`report-v2-conversation-swatch-${conversation.id}`}
										style={swatch ? { backgroundColor: swatch } : undefined}
									/>
									<span className={classes.themeTitle}>
										{conversation.code} · {conversationTitle(conversation)}
									</span>
								</button>
								<Button
									data-testid={`report-v2-conversation-open-${conversation.id}`}
									onClick={() => {
										onSelectConversation(conversation.id);
										setOpen(false);
									}}
									size="xs"
									variant="subtle"
								>
									{t`Open`}
								</Button>
							</div>
						);
					})}
				</div>
			</div>
		) : null;

	const renderKindsLegend = () =>
		facets.kinds.length > 0 ? (
			<div className={classes.section} data-testid="report-v2-kind-legend">
				<p className={classes.sectionHeading}>{t`Popcorn kinds`}</p>
				<div className={classes.themeList}>
					{facets.kinds.map((kind: ReceiptKind) => {
						const Icon = KIND_ICON[kind];
						const active = filters.kinds.includes(kind);
						return (
							<button
								aria-pressed={active}
								className={classes.themeToggle}
								data-active={active}
								key={kind}
								onClick={() =>
									onUpdateFilters({
										kinds: toggleValue(filters.kinds, kind),
									})
								}
								type="button"
							>
								<span
									aria-hidden="true"
									className={classes.swatch}
									style={{ backgroundColor: kindTagVar(kind) }}
								/>
								<Icon size={16} />
								<span className={classes.themeTitle}>{kindLabel(kind)}</span>
							</button>
						);
					})}
				</div>
			</div>
		) : null;

	const renderVerificationSection = () =>
		facets.verification.length > 0 ? (
			<div
				className={classes.section}
				data-testid="report-v2-verification-legend"
			>
				<p className={classes.sectionHeading}>{t`Verification`}</p>
				<div className={classes.themeList}>
					{facets.verification.map((value: Verification) => {
						const active = filters.verification.includes(value);
						return (
							<button
								aria-pressed={active}
								className={classes.themeToggle}
								data-active={active}
								data-testid={`report-v2-verification-${value}`}
								key={value}
								onClick={() =>
									onUpdateFilters({
										verification: toggleValue(filters.verification, value),
									})
								}
								type="button"
							>
								<span
									aria-hidden="true"
									className={
										value === "verified"
											? classes.swatchRules
											: classes.swatchRulesDashed
									}
								/>
								<span className={classes.themeTitle}>
									{value === "verified" ? t`Verified` : notVerifiedLabel()}
								</span>
							</button>
						);
					})}
				</div>
			</div>
		) : null;

	const renderCategorySection = (
		measure: CategoriesMeasure,
		asLegend: boolean,
	) => {
		const merged = mergedByMeasure.get(measure.id) ?? new Set<string>();
		const visibleBuckets = measure.buckets
			.map((bucket, idx) => ({ bucket, idx }))
			.filter(({ bucket }) => !merged.has(bucket.id));
		const mergedBucketIds = measure.buckets
			.filter((bucket) => merged.has(bucket.id))
			.map((bucket) => bucket.id);
		const showUnplaced = hasUnplacedAssignment(measure);

		const mergedActive =
			mergedBucketIds.length > 0 &&
			mergedBucketIds.every((id) =>
				isBucketActive(filters.buckets, measure.id, id),
			);

		if (asLegend) {
			return (
				<div
					className={classes.section}
					data-testid={`report-v2-category-legend-${measure.id}`}
					key={`legend-${measure.id}`}
				>
					<p className={classes.sectionHeading}>{measure.title}</p>
					<div className={classes.themeList}>
						{visibleBuckets.map(({ bucket, idx }) => {
							const active = isBucketActive(
								filters.buckets,
								measure.id,
								bucket.id,
							);
							return (
								<button
									aria-pressed={active}
									className={classes.themeToggle}
									data-active={active}
									data-testid={`report-v2-bucket-filter-${measure.id}-${bucket.id}`}
									key={bucket.id}
									onClick={() =>
										onUpdateFilters({
											buckets: toggleBucket(
												filters.buckets,
												measure.id,
												bucket.id,
											),
										})
									}
									type="button"
								>
									<span
										aria-hidden="true"
										className={classes.swatch}
										style={{ backgroundColor: bucketTagVar(idx) }}
									/>
									<span className={classes.themeTitle}>{bucket.label}</span>
								</button>
							);
						})}
						{mergedBucketIds.length > 0 ? (
							<button
								aria-pressed={mergedActive}
								className={classes.themeToggle}
								data-active={mergedActive}
								data-testid={`report-v2-bucket-small-${measure.id}`}
								onClick={() =>
									onUpdateFilters({
										buckets: toggleBucketGroup(
											filters.buckets,
											measure.id,
											mergedBucketIds,
										),
									})
								}
								type="button"
							>
								<span aria-hidden="true" className={classes.swatchNeutral} />
								<span className={classes.themeTitle}>
									{groupLabel("_small")}
								</span>
							</button>
						) : null}
						{showUnplaced ? (
							<div
								className={classes.legendRow}
								data-testid={`report-v2-bucket-none-${measure.id}`}
							>
								<span aria-hidden="true" className={classes.swatchNeutral} />
								<span>{groupLabel("_none")}</span>
							</div>
						) : null}
					</div>
				</div>
			);
		}

		return (
			<div
				className={classes.section}
				data-testid={`report-v2-category-filter-${measure.id}`}
				key={`filter-${measure.id}`}
			>
				<p className={classes.sectionHeading}>{measure.title}</p>
				<div className={classes.chipGroup}>
					{visibleBuckets.map(({ bucket }) => {
						const active = isBucketActive(
							filters.buckets,
							measure.id,
							bucket.id,
						);
						return (
							<button
								aria-pressed={active}
								className={classes.chip}
								data-active={active}
								data-testid={`report-v2-bucket-filter-${measure.id}-${bucket.id}`}
								key={bucket.id}
								onClick={() =>
									onUpdateFilters({
										buckets: toggleBucket(
											filters.buckets,
											measure.id,
											bucket.id,
										),
									})
								}
								type="button"
							>
								<span className={classes.chipText}>{bucket.label}</span>
							</button>
						);
					})}
					{mergedBucketIds.length > 0 ? (
						<button
							aria-pressed={mergedActive}
							className={classes.chip}
							data-active={mergedActive}
							data-testid={`report-v2-bucket-small-${measure.id}`}
							onClick={() =>
								onUpdateFilters({
									buckets: toggleBucketGroup(
										filters.buckets,
										measure.id,
										mergedBucketIds,
									),
								})
							}
							type="button"
						>
							<span className={classes.chipText}>{groupLabel("_small")}</span>
						</button>
					) : null}
				</div>
				{showUnplaced ? (
					<div className={classes.legendRow}>
						<span aria-hidden="true" className={classes.swatchNeutral} />
						<span>{groupLabel("_none")}</span>
					</div>
				) : null}
			</div>
		);
	};

	const visibleTags = useMemo(
		() => facets.tags.filter((tag) => !mergedTags.has(tag)),
		[facets.tags, mergedTags],
	);
	const mergedTagList = useMemo(
		() => facets.tags.filter((tag) => mergedTags.has(tag)),
		[facets.tags, mergedTags],
	);
	const mergedTagsActive =
		mergedTagList.length > 0 &&
		mergedTagList.every((tag) => filters.tags.includes(tag));

	return (
		<div className={classes.bar}>
			<Popover onChange={setOpen} opened={open} position="top-start">
				<Popover.Target>
					<div className={bar.group}>
						<button
							aria-expanded={open}
							className={bar.btn}
							data-active={open}
							data-testid="report-v2-legend-filter"
							onClick={() => setOpen((o) => !o)}
							type="button"
						>
							<SlidersHorizontalIcon size={16} />
							<span>{t`Legend and filter`}</span>
						</button>
					</div>
				</Popover.Target>
				<Popover.Dropdown>
					<div className={classes.panel}>
						<TextInput
							aria-label={t`Search Popcorns and conversations`}
							data-testid="report-v2-filter-search"
							leftSection={<MagnifyingGlassIcon size={16} />}
							onChange={(event) =>
								onUpdateFilters({ query: event.currentTarget.value })
							}
							placeholder={t`Search Popcorns and conversations`}
							size="xs"
							value={filters.query}
						/>

						<div className={classes.section}>
							<p className={classes.sectionHeading}>{t`Colour by`}</p>
							<div
								aria-label={t`Colour by`}
								className={classes.segmentGroup}
								role="toolbar"
							>
								<button
									aria-pressed={colorBy === "theme"}
									className={classes.segmentButton}
									data-active={colorBy === "theme"}
									data-testid="report-v2-color-by-theme"
									onClick={() => onColorByChange("theme")}
									type="button"
								>
									{t`Theme`}
								</button>
								<button
									aria-pressed={colorBy === "conversation"}
									className={classes.segmentButton}
									data-active={colorBy === "conversation"}
									data-testid="report-v2-color-by-conversation"
									onClick={() => onColorByChange("conversation")}
									type="button"
								>
									{t`Conversation`}
								</button>
								<button
									aria-pressed={colorBy === "kind"}
									className={classes.segmentButton}
									data-active={colorBy === "kind"}
									data-testid="report-v2-color-by-kind"
									onClick={() => onColorByChange("kind")}
									type="button"
								>
									{t`Kind`}
								</button>
								{facets.projects.length > 1 ? (
									<button
										aria-pressed={colorBy === "project"}
										className={classes.segmentButton}
										data-active={colorBy === "project"}
										data-testid="report-v2-color-by-project"
										onClick={() => onColorByChange("project")}
										type="button"
									>
										{t`Project`}
									</button>
								) : null}
							</div>
							{categoryMeasures.length > 0 ? (
								<div className={classes.chipGroup}>
									{categoryMeasures.map((measure) => {
										const mode = `category:${measure.id}` as ColorBy;
										const active = colorBy === mode;
										return (
											<button
												aria-pressed={active}
												className={classes.chip}
												data-active={active}
												data-testid={`report-v2-color-by-category-${measure.id}`}
												key={measure.id}
												onClick={() => onColorByChange(mode)}
												type="button"
											>
												<span className={classes.chipText}>
													{measure.title}
												</span>
											</button>
										);
									})}
								</div>
							) : null}
						</div>

						{colorBy === "project"
							? renderProjectsSection(true)
							: colorBy === "conversation"
								? renderConversationsLegend()
								: colorBy === "kind"
									? renderKindsLegend()
									: activeCategoryMeasure
										? renderCategorySection(activeCategoryMeasure, true)
										: renderThemesSection()}

						{colorBy !== "project" ? renderProjectsSection(false) : null}

						{colorBy !== "theme" && colorBy !== "none"
							? renderThemesSection()
							: null}

						{colorBy !== "kind" && facets.kinds.length > 0 ? (
							<div className={classes.section}>
								<p className={classes.sectionHeading}>{t`Popcorn kinds`}</p>
								<div className={classes.chipGroup}>
									{facets.kinds.map((kind: ReceiptKind) => {
										const Icon = KIND_ICON[kind];
										const active = filters.kinds.includes(kind);
										return (
											<button
												aria-pressed={active}
												className={classes.chip}
												data-active={active}
												key={kind}
												onClick={() =>
													onUpdateFilters({
														kinds: toggleValue(filters.kinds, kind),
													})
												}
												type="button"
											>
												<Icon size={16} />
												<span>{kindLabel(kind)}</span>
											</button>
										);
									})}
								</div>
							</div>
						) : null}

						{renderVerificationSection()}

						{categoryMeasures
							.filter((m) => m.id !== activeCategoryMeasure?.id)
							.map((measure) => renderCategorySection(measure, false))}

						{colorBy !== "conversation" && facets.conversations.length > 0 ? (
							<div className={classes.section}>
								<p className={classes.sectionHeading}>{t`Conversations`}</p>
								<div className={classes.chipGroup}>
									{facets.conversations.map((conversation) => {
										const active = filters.conversationIds.includes(
											conversation.id,
										);
										return (
											<button
												aria-pressed={active}
												className={classes.chip}
												data-active={active}
												key={conversation.id}
												onClick={() =>
													onUpdateFilters({
														conversationIds: toggleValue(
															filters.conversationIds,
															conversation.id,
														),
													})
												}
												type="button"
											>
												<span className={classes.chipText}>
													{conversation.code} ·{" "}
													{conversationTitle(conversation)}
												</span>
											</button>
										);
									})}
								</div>
							</div>
						) : null}

						{facets.tags.length > 0 ? (
							<div className={classes.section}>
								<p className={classes.sectionHeading}>{t`Tags`}</p>
								<div className={classes.chipGroup}>
									{visibleTags.map((tag) => {
										const active = filters.tags.includes(tag);
										return (
											<button
												aria-pressed={active}
												className={classes.chip}
												data-active={active}
												key={tag}
												onClick={() =>
													onUpdateFilters({
														tags: toggleValue(filters.tags, tag),
													})
												}
												type="button"
											>
												<span>{tag}</span>
											</button>
										);
									})}
									{mergedTagList.length > 0 ? (
										<button
											aria-pressed={mergedTagsActive}
											className={classes.chip}
											data-active={mergedTagsActive}
											data-testid="report-v2-tag-small"
											onClick={() =>
												onUpdateFilters({
													tags: toggleValueGroup(filters.tags, mergedTagList),
												})
											}
											type="button"
										>
											<span>{groupLabel("_small")}</span>
										</button>
									) : null}
								</div>
							</div>
						) : null}

						{filtering ? (
							<div className={classes.footer}>
								<Button onClick={onClearFilters} size="xs" variant="subtle">
									{t`Show all`}
								</Button>
							</div>
						) : null}
					</div>
				</Popover.Dropdown>
			</Popover>

			{filtering ? (
				<>
					<div className={bar.group} data-testid="report-v2-active-filter">
						<button
							aria-pressed={arranged}
							className={bar.btn}
							data-active={arranged}
							data-testid="report-v2-arrange-toggle"
							onClick={() => onArrangedChange(!arranged)}
							type="button"
						>
							{arranged ? t`Original positions` : t`Arrange matches`}
						</button>
						<button
							className={bar.btn}
							data-testid="report-v2-show-all"
							onClick={onClearFilters}
							type="button"
						>
							{t`Show all`}
						</button>
					</div>
				</>
			) : null}
		</div>
	);
}
