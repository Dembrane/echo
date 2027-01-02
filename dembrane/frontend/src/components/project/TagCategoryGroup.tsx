import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	Group,
	Menu,
	Paper,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { DotsThreeIcon } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { InputModal } from "@/components/common/InputModal";
import { testId } from "@/lib/testUtils";

/** A field and button that add one thing, on Enter or click, and clear once it saved. */
export const AddField = ({
	label,
	placeholder,
	button,
	onAdd,
	testIds,
}: {
	label: string;
	placeholder: string;
	button: (value: string) => ReactNode;
	onAdd: (value: string) => Promise<unknown>;
	testIds: { input: string; button: string };
}) => {
	const [value, setValue] = useState("");
	const [saving, setSaving] = useState(false);

	const submit = async () => {
		if (!value.trim() || saving) return;
		setSaving(true);
		try {
			await onAdd(value.trim());
			setValue("");
		} catch {
			// The mutation shows why; the text stays to try again.
		} finally {
			setSaving(false);
		}
	};

	return (
		<Group gap="sm">
			<TextInput
				aria-label={label}
				placeholder={placeholder}
				value={value}
				onChange={(e) => setValue(e.currentTarget.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						void submit();
					}
				}}
				{...testId(testIds.input)}
			/>
			<Button
				variant="default"
				loading={saving}
				disabled={!value.trim()}
				onClick={() => void submit()}
				{...testId(testIds.button)}
			>
				{button(value)}
			</Button>
		</Group>
	);
};

/** One category in the tags editor: its name and menu, then its tags and add field. */
export const TagCategoryGroup = ({
	category,
	isFirst,
	isLast,
	onRename,
	onMove,
	onDelete,
	children,
}: {
	/** Null for the tags in no category, which has nothing to rename or delete. */
	category: ProjectTagCategory | null;
	isFirst?: boolean;
	isLast?: boolean;
	onRename?: (name: string) => void;
	onMove?: (step: -1 | 1) => void;
	onDelete?: () => void;
	children: ReactNode;
}) => {
	const [renaming, rename] = useDisclosure(false);
	const [deleting, confirmDelete] = useDisclosure(false);
	const name = category?.name ?? t`Uncategorised`;

	return (
		<Paper withBorder py="sm" {...testId("portal-editor-tag-category")}>
			<Stack gap="sm">
				<Group justify="space-between" wrap="nowrap">
					<Text fw={500} className="break-words">
						{name}
					</Text>
					{category && (
						<Menu position="bottom-end">
							<Menu.Target>
								<ActionIcon
									variant="subtle"
									color="gray"
									aria-label={t`Options for ${name}`}
									{...testId("portal-editor-tag-category-menu")}
								>
									<DotsThreeIcon size={20} weight="bold" />
								</ActionIcon>
							</Menu.Target>
							<Menu.Dropdown>
								<Menu.Item onClick={rename.open}>
									<Trans>Rename</Trans>
								</Menu.Item>
								<Menu.Item disabled={isFirst} onClick={() => onMove?.(-1)}>
									<Trans>Move up</Trans>
								</Menu.Item>
								<Menu.Item disabled={isLast} onClick={() => onMove?.(1)}>
									<Trans>Move down</Trans>
								</Menu.Item>
								<Menu.Item color="red" onClick={confirmDelete.open}>
									<Trans>Delete</Trans>
								</Menu.Item>
							</Menu.Dropdown>
						</Menu>
					)}
				</Group>
				{children}
			</Stack>
			{category && (
				<>
					<InputModal
						opened={renaming}
						onClose={rename.close}
						title={t`Rename category`}
						label={t`Category name`}
						initialValue={category.name}
						onConfirm={(value) => {
							onRename?.(value);
							rename.close();
						}}
						data-testid="tag-category-rename-modal"
					/>
					<ConfirmModal
						opened={deleting}
						onClose={confirmDelete.close}
						title={t`Delete category`}
						message={t`Its tags are kept and move to Uncategorised. Conversations keep their tags.`}
						confirmLabel={<Trans>Delete</Trans>}
						confirmColor="red"
						onConfirm={() => {
							onDelete?.();
							confirmDelete.close();
						}}
						data-testid="tag-category-delete-modal"
					/>
				</>
			)}
		</Paper>
	);
};
