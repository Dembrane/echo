export interface TagGroup<T> {
	/** Null for the tags in no category. */
	category: ProjectTagCategory | null;
	tags: T[];
}

/**
 * The tags under each category, in the categories' order and keeping the tags' order, with
 * the ones in no category last. Empty groups are kept: the editor adds tags to them.
 */
export function groupTags<T extends { category_id?: string | null }>(
	tags: readonly T[],
	categories: readonly ProjectTagCategory[],
): TagGroup<T>[] {
	const known = new Set(categories.map((category) => category.id));
	return [
		...categories.map((category) => ({
			category,
			tags: tags.filter((tag) => tag.category_id === category.id),
		})),
		{
			category: null,
			tags: tags.filter((tag) => !known.has(tag.category_id ?? "")),
		},
	];
}

type TagOption = { label: string; value: string };

/**
 * Options for a tag picker: one flat list, or with categories one option group for each
 * that has tags.
 */
export function tagSelectData(
	tags: readonly {
		id: string;
		text: string | null;
		category_id?: string | null;
	}[],
	categories: readonly ProjectTagCategory[] | null,
	uncategorisedLabel: string,
): TagOption[] | { group: string; items: TagOption[] }[] {
	const usable = tags.filter((tag) => tag?.id != null && tag.text != null);
	const option = (tag: (typeof usable)[number]) => ({
		label: tag.text ?? "",
		value: tag.id,
	});
	if (!categories?.length) return usable.map(option);
	return groupTags(usable, categories)
		.filter((group) => group.tags.length > 0)
		.map((group) => ({
			group: group.category?.name ?? uncategorisedLabel,
			items: group.tags.map(option),
		}));
}
