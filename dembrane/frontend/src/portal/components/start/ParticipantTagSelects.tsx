import { t } from "@lingui/core/macro";
import { MultiSelect } from "@mantine/core";
import { groupTags } from "@/lib/tagCategories";
import { testId } from "@/lib/testUtils";

/**
 * The tags a participant picks: one list, or while the host groups them, one question per
 * category and the ungrouped tags last. The value stays one flat list of tag ids.
 */
export const ParticipantTagSelects = ({
	project,
	value,
	onChange,
}: {
	project: Project;
	value: string[];
	onChange: (tagIds: string[]) => void;
}) => {
	const categories =
		(project as ParticipantProject).tag_categories ??
		([] as ProjectTagCategory[]);
	const tags = (project.tags as unknown as ProjectTag[]).filter(
		(tag) => tag && tag.text != null && tag.id != null,
	);
	const groups = groupTags(tags, categories).filter(
		(group) => group.tags.length > 0,
	);

	return groups.map((group, index) => {
		const ids = new Set(group.tags.map((tag) => tag.id));
		return (
			<MultiSelect
				key={group.category?.id ?? "uncategorised"}
				label={group.category?.name ?? t`Tags`}
				// Said once: every question below works the same way.
				description={index === 0 ? t`Add all that apply` : undefined}
				size="md"
				// In the page's scroll container an above-the-field dropdown with flip off
				// was clipped by the container's top edge; the portal and default flip fit it.
				comboboxProps={{ withinPortal: true }}
				data={group.tags.map((tag) => ({
					label: tag.text ?? "",
					value: tag.id,
				}))}
				value={value.filter((id) => ids.has(id))}
				onChange={(chosen) =>
					onChange([...value.filter((id) => !ids.has(id)), ...chosen])
				}
				className="w-full"
				{...testId(
					group.category
						? "portal-initiate-tag-category-select"
						: "portal-initiate-tags-select",
				)}
			/>
		);
	});
};
