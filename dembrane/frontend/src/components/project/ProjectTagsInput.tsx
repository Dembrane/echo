import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	arrayMove,
	horizontalListSortingStrategy,
	SortableContext,
	useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Box,
	Button,
	Group,
	LoadingOverlay,
	Menu,
	Skeleton,
	Stack,
	Switch,
	Text,
	TextInput,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { DotsThreeIcon, XIcon } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { useProjectById } from "@/components/project/hooks";
import { groupTags } from "@/lib/tagCategories";
import { testId } from "@/lib/testUtils";
import { FormLabel } from "../form/FormLabel";
import {
	useCreateProjectTagMutation,
	useDeleteTagByIdMutation,
	useReorderProjectTagsMutation,
	useTagCategoriesQuery,
	useTagCategoryMutation,
	useUpdateProjectByIdMutation,
} from "./hooks";
import { AddField, TagCategoryGroup } from "./TagCategoryGroup";

export const ProjectTagPill = ({
	tag,
	projectId,
	move,
}: {
	tag: ProjectTag;
	projectId: string;
	/** Offered while tags are grouped: the categories this tag can go to. */
	move?: {
		targets: { id: string | null; name: string }[];
		onMove: (categoryId: string | null) => void;
	};
}) => {
	const deleteTagMutation = useDeleteTagByIdMutation();
	const [confirmOpened, { open: openConfirm, close: closeConfirm }] =
		useDisclosure(false);
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({
		// @ts-expect-error prevent accidental drag
		activationConstraint: {
			distance: 8,
		},
		id: tag.id,
	});

	if (!tag || !tag.text) {
		return null;
	}

	const style = {
		cursor: "grab",
		transform: CSS.Transform.toString(transform),
		transition,
	};

	const handleDelete = (e: React.MouseEvent<HTMLButtonElement>) => {
		e.stopPropagation();
		if (!isDragging) {
			openConfirm();
		}
	};

	return (
		<>
			<Badge
				ref={setNodeRef}
				style={{
					...style,
					textTransform: "none",
				}}
				variant="light"
				c="var(--app-text)"
				size="lg"
				rightSection={
					<Group gap={2} wrap="nowrap">
						{move && move.targets.length > 0 && (
							<Menu position="bottom-start">
								<Menu.Target>
									<ActionIcon
										size="xs"
										variant="transparent"
										aria-label={t`Move ${tag.text} to another category`}
										// The pill is a drag handle: keep its keys and presses.
										onPointerDown={(e) => e.stopPropagation()}
										onKeyDown={(e) => e.stopPropagation()}
										{...testId("project-tag-pill-move-button")}
									>
										<DotsThreeIcon size={16} weight="bold" />
									</ActionIcon>
								</Menu.Target>
								{/* Portalled, but React still bubbles its events to the pill. */}
								<Menu.Dropdown
									onPointerDown={(e) => e.stopPropagation()}
									onKeyDown={(e) => e.stopPropagation()}
								>
									<Menu.Label>
										<Trans>Move to</Trans>
									</Menu.Label>
									{move.targets.map((target) => (
										<Menu.Item
											key={target.id ?? "uncategorised"}
											onClick={() => move.onMove(target.id)}
										>
											{target.name}
										</Menu.Item>
									))}
								</Menu.Dropdown>
							</Menu>
						)}
						<ActionIcon
							data-testid="project-tag-pill-delete-button"
							onClick={(e) => handleDelete(e)}
							size="xs"
							variant="transparent"
							aria-label={t`Delete tag ${tag.text}`}
							onPointerDown={(e) => e.stopPropagation()}
							onKeyDown={(e) => e.stopPropagation()}
						>
							<XIcon size={16} />
						</ActionIcon>
					</Group>
				}
				{...attributes}
				{...listeners}
			>
				<span>{tag.text}</span>
			</Badge>
			<ConfirmModal
				opened={confirmOpened}
				onClose={closeConfirm}
				title={t`Delete tag`}
				data-testid="tag-delete-modal"
				message={t`Are you sure you want to delete this tag? This will remove the tag from existing conversations that contain it.`}
				confirmLabel={<Trans>Delete</Trans>}
				confirmColor="red"
				onConfirm={() => {
					deleteTagMutation.mutate({ projectId, tagId: tag.id });
					closeConfirm();
				}}
			/>
		</>
	);
};

export const ProjectTagsInput = (props: { project: Project }) => {
	const projectQuery = useProjectById({
		projectId: props.project.id,
		query: {
			deep: {
				tags: {
					_sort: "sort",
				},
			},
			fields: [
				"id",
				{
					tags: ["id", "created_at", "text", "sort", "category_id"],
				},
				"tag_categories_enabled",
			],
		},
	});
	const updateProjectMutation = useUpdateProjectByIdMutation();
	// The switch shows what was just asked for until the project says the same.
	const grouped = updateProjectMutation.isPending
		? !!updateProjectMutation.variables?.payload.tag_categories_enabled
		: !!projectQuery.data?.tag_categories_enabled;
	const categoriesQuery = useTagCategoriesQuery(props.project.id, grouped);
	const categoryMutation = useTagCategoryMutation(props.project.id);
	const createTagMutation = useCreateProjectTagMutation();
	const reorderTagsMutation = useReorderProjectTagsMutation();

	const queryClient = useQueryClient();

	const [tagInput, setTagInput] = useState("");
	const [localOrder, setLocalOrder] = useState<string[] | null>(null);
	// Only the latest drop hands the screen back to the server's order.
	const dropGeneration = useRef(0);
	const saveQueue = useRef<Promise<void>>(Promise.resolve());
	const lastSaveError = useRef<unknown>(null);

	const sensors = useSensors(
		useSensor(PointerSensor),
		useSensor(KeyboardSensor),
	);

	// Sort tags by sort field before rendering
	const sortedTags = [
		...((projectQuery.data?.tags as unknown as ProjectTag[]) ?? []),
	].sort(
		(a, b) =>
			((a as ProjectTag).sort ?? Number.POSITIVE_INFINITY) -
			((b as ProjectTag).sort ?? Number.POSITIVE_INFINITY),
	);
	const displayedTags = localOrder
		? [
				...localOrder.flatMap((id) =>
					sortedTags.filter((tag) => tag.id === id),
				),
				...sortedTags.filter((tag) => !localOrder.includes(tag.id)),
			]
		: sortedTags;

	const addTags = async (input: string, categoryId?: string) => {
		const tags = input
			.split(",")
			.map((tag) => tag.trim())
			.filter((tag) => tag !== "");

		const currentMaxSort = Math.max(
			0,
			...(projectQuery.data?.tags?.map((t) => (t as ProjectTag).sort ?? 0) ??
				[]),
		);

		// Wait for all tag creation mutations to complete
		await Promise.all(
			tags.map((tag, index) =>
				createTagMutation.mutateAsync({
					categoryId,
					// @ts-expect-error directus user id is not required
					project_id: {
						id: props.project.id,
					},
					sort: currentMaxSort + index + 1,
					text: tag,
				}),
			),
		);
	};

	const handleSubmit = async () => {
		if (!tagInput.trim()) return;
		await addTags(tagInput);
		setTagInput("");
	};

	const handleDragEnd = (event: DragEndEvent) => {
		const { active, over } = event;

		if (!active || !over || active.id === over.id) return;

		const oldIndex = displayedTags.findIndex((tag) => tag.id === active.id);
		const newIndex = displayedTags.findIndex((tag) => tag.id === over.id);

		if (oldIndex === -1 || newIndex === -1) return;

		const order = arrayMove(displayedTags, oldIndex, newIndex).map(
			(tag) => tag.id,
		);

		// Keep the dropped order on screen until its save is done.
		setLocalOrder(order);
		dropGeneration.current += 1;
		const generation = dropGeneration.current;

		// One drop saves at a time, so the last drop is the last write.
		saveQueue.current = saveQueue.current
			.then(() =>
				reorderTagsMutation.mutateAsync({
					project_id: props.project.id,
					tag_ids: order,
				}),
			)
			.then(
				() => {
					lastSaveError.current = null;
				},
				(error) => {
					lastSaveError.current = error;
				},
			)
			.then(async () => {
				if (generation !== dropGeneration.current) return;
				await queryClient.invalidateQueries({
					queryKey: ["projects", props.project.id],
				});
				if (generation !== dropGeneration.current) return;
				// A failed save changed nothing, so the server's order is the old one.
				setLocalOrder(null);
				if (lastSaveError.current) void notifyError(lastSaveError.current);
			});
	};

	if (projectQuery.isLoading) {
		return (
			<Stack>
				<Skeleton height={30} />
			</Stack>
		);
	}

	const categories = categoriesQuery.data ?? [];
	const groups = groupTags(displayedTags, categories);

	const moveCategory = (index: number, step: -1 | 1) => {
		const ids = categories.map((category) => category.id);
		categoryMutation.mutate({
			categoryIds: arrayMove(ids, index, index + step),
			type: "reorder",
		});
	};

	const pills = (tags: ProjectTag[], categoryId: string | null) => (
		<DndContext
			sensors={sensors}
			collisionDetection={closestCenter}
			onDragEnd={handleDragEnd}
		>
			<SortableContext
				items={tags.map((tag) => tag.id)}
				strategy={horizontalListSortingStrategy}
			>
				{tags.map((tag) => (
					<ProjectTagPill
						key={tag.id}
						tag={tag}
						projectId={props.project.id}
						move={
							grouped
								? {
										onMove: (to) =>
											categoryMutation.mutate({
												categoryId: to,
												tagId: tag.id,
												type: "moveTag",
											}),
										targets: [
											...categories,
											{ id: null, name: t`Uncategorised` },
										].filter((target) => target.id !== categoryId),
									}
								: undefined
						}
					/>
				))}
			</SortableContext>
		</DndContext>
	);

	const flatEditor = (
		<Stack gap="sm">
			<Group align="end">
				<TextInput
					label={
						<FormLabel label={t`Tags`} isDirty={tagInput.trim().length > 0} />
					}
					description={t`Participants will be able to select tags when creating conversations`}
					value={tagInput}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							handleSubmit();
						}
					}}
					onChange={(e) => setTagInput(e.currentTarget.value)}
					{...testId("portal-editor-tags-input")}
				/>
				<Button
					loading={createTagMutation.isPending}
					onClick={handleSubmit}
					disabled={!tagInput.trim() || createTagMutation.isPending}
					{...testId("portal-editor-add-tag-button")}
				>
					{tagInput.includes(",") ? t`Add tags` : t`Add tag`}
				</Button>
			</Group>
			<Group gap="sm">
				{displayedTags.length === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>
							No tags have been added to this project yet. Add a tag using the
							text input above to get started.
						</Trans>
					</Text>
				) : (
					pills(displayedTags, null)
				)}
			</Group>
		</Stack>
	);

	const addCategory = (
		<AddField
			label={t`New category`}
			placeholder={t`New category`}
			button={() => <Trans>Add category</Trans>}
			onAdd={(name) => categoryMutation.mutateAsync({ name, type: "create" })}
			testIds={{
				button: "portal-editor-add-category-button",
				input: "portal-editor-new-category-input",
			}}
		/>
	);

	const groupedEditor = categoriesQuery.isLoading ? (
		<Skeleton height={30} />
	) : (
		<Stack gap="md">
			{categoriesQuery.isError && <ErrorNotice error={categoriesQuery.error} />}
			{groups.map((group, index) => {
				const { category } = group;
				const name = category?.name ?? t`Uncategorised`;
				return (
					<Stack gap="md" key={category?.id ?? "uncategorised"}>
						{/* Where a new category appears: after the last one. */}
						{!category && addCategory}
						<TagCategoryGroup
							category={category}
							isFirst={index === 0}
							isLast={index === categories.length - 1}
							onRename={(value) =>
								category &&
								categoryMutation.mutate({
									categoryId: category.id,
									name: value,
									type: "rename",
								})
							}
							onMove={(step) => moveCategory(index, step)}
							onDelete={() =>
								category &&
								categoryMutation.mutate({
									categoryId: category.id,
									type: "delete",
								})
							}
						>
							{group.tags.length > 0 && (
								<Group gap="sm">
									{pills(group.tags, category?.id ?? null)}
								</Group>
							)}
							<AddField
								label={t`New tag in ${name}`}
								placeholder={t`New tag`}
								button={(value) =>
									value.includes(",") ? t`Add tags` : t`Add tag`
								}
								onAdd={(value) => addTags(value, category?.id)}
								testIds={{
									button: "portal-editor-category-add-tag-button",
									input: "portal-editor-category-tag-input",
								}}
							/>
						</TagCategoryGroup>
					</Stack>
				);
			})}
		</Stack>
	);

	return (
		<Stack className="relative">
			<LoadingOverlay visible={projectQuery.isLoading} />
			<Switch
				label={t`Group tags into categories`}
				checked={grouped}
				onChange={(e) =>
					updateProjectMutation.mutate({
						id: props.project.id,
						payload: { tag_categories_enabled: e.currentTarget.checked },
					})
				}
				{...testId("portal-editor-tag-categories-switch")}
			/>
			<Box>
				{createTagMutation.isError && (
					<ErrorNotice error={createTagMutation.error} />
				)}
				{grouped ? groupedEditor : flatEditor}
			</Box>
		</Stack>
	);
};
