import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	type ButtonVariant,
	CloseButton,
	FileButton,
	Group,
	Image,
	Text,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import { Paperclip } from "@phosphor-icons/react";
import {
	type ClipboardEvent,
	type DragEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "@/components/common/Toaster";

export const ALLOWED_TYPES = [
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
];
export const MAX_FILES = 4;
const MAX_FILE_MB = 10;

/** Images waiting to go with a message, added by button or by pasting a screenshot. */
export function useImageDrafts(
	initial: readonly File[] = [],
	/** Told of every change as it happens, even after the composer has gone. */
	onChange?: (files: readonly File[]) => void,
) {
	const [files, setFiles] = useState<File[]>(() => [...initial]);
	// Changes in one turn build on each other, as a state updater would.
	const latest = useRef(files);
	const changed = useRef(onChange);
	changed.current = onChange;
	const show = useCallback((next: File[]) => {
		latest.current = next;
		setFiles(next);
		changed.current?.(next);
	}, []);
	const resetRef = useRef<() => void>(null);
	const previews = useMemo(
		() => files.map((file) => URL.createObjectURL(file)),
		[files],
	);

	useEffect(
		() => () => {
			for (const url of previews) URL.revokeObjectURL(url);
		},
		[previews],
	);

	// Outside setState so toasts fire once.
	const add = useCallback(
		(incoming: File[]) => {
			const now = latest.current;
			const accepted: File[] = [];
			let error: string | undefined;
			for (const file of incoming) {
				if (!ALLOWED_TYPES.includes(file.type)) {
					error ??= t`Only images can be attached`;
					continue;
				}
				if (file.size > MAX_FILE_MB * 1024 * 1024) {
					error ??= t`Images must be under ${MAX_FILE_MB}MB`;
					continue;
				}
				if (now.length + accepted.length >= MAX_FILES) {
					error ??= t`Up to ${MAX_FILES} images`;
					break;
				}
				accepted.push(file);
			}
			if (error) toast.error(error);
			if (accepted.length > 0) show([...now, ...accepted]);
			// Without this the same file cannot be picked again after removing it.
			resetRef.current?.();
		},
		[show],
	);

	const onPaste = useCallback(
		(event: ClipboardEvent) => {
			const pasted = Array.from(event.clipboardData.files);
			if (pasted.length > 0) add(pasted);
		},
		[add],
	);

	return {
		add,
		clear: () => show([]),
		/** Takes out these images, e.g. once they were sent. */
		drop: (sent: readonly File[]) =>
			show(latest.current.filter((f) => !sent.includes(f))),
		files,
		onPaste,
		previews,
		remove: (index: number) =>
			show(latest.current.filter((_, i) => i !== index)),
		resetRef,
	};
}

export type ImageDrafts = ReturnType<typeof useImageDrafts>;

export function ImageDraftList({ drafts }: { drafts: ImageDrafts }) {
	if (drafts.files.length === 0) return null;
	return (
		<Group gap="xs">
			{drafts.files.map((file, index) => (
				<Group key={`${file.name}-${index}`} gap="xs">
					<Image
						src={drafts.previews[index]}
						w={56}
						h={56}
						fit="cover"
						radius={0}
						alt={file.name}
					/>
					<CloseButton
						data-testid="image-draft-list-remove-close-button"
						size="sm"
						aria-label={t`Remove ${file.name}`}
						onClick={() => drafts.remove(index)}
					/>
				</Group>
			))}
		</Group>
	);
}

/** "Add images", with the limit in its tooltip. */
export function AddImagesButton({
	drafts,
	variant,
}: {
	drafts: ImageDrafts;
	variant?: ButtonVariant;
}) {
	return (
		<FileButton
			onChange={drafts.add}
			resetRef={drafts.resetRef}
			accept={ALLOWED_TYPES.join(",")}
			multiple
		>
			{(props) => (
				<Tooltip
					label={`${t`Add images`} (${t`Up to ${MAX_FILES} images`})`}
					events={{ focus: true, hover: true, touch: true }}
				>
					<Button
						data-testid="add-images-button-add-images-button"
						{...props}
						variant={variant}
						leftSection={<Paperclip size={20} />}
					>
						<Trans>Add images</Trans>
					</Button>
				</Tooltip>
			)}
		</FileButton>
	);
}

/** The whole area picks images on click and takes them when dropped on it. */
export function ImageDropArea({
	drafts,
	className,
	hint,
}: {
	drafts: ImageDrafts;
	className?: string;
	/** A line after the limit, e.g. that pasting works too. */
	hint?: string;
}) {
	const [over, setOver] = useState(false);
	// A file dropped beside the area would open in place of the page.
	useEffect(() => {
		const guard = (e: globalThis.DragEvent) => {
			if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files"))
				return;
			e.preventDefault();
			e.dataTransfer.dropEffect = "none";
		};
		window.addEventListener("dragover", guard);
		window.addEventListener("drop", guard);
		return () => {
			window.removeEventListener("dragover", guard);
			window.removeEventListener("drop", guard);
		};
	}, []);
	const drop = (event: DragEvent) => {
		event.preventDefault();
		setOver(false);
		drafts.add(Array.from(event.dataTransfer.files));
	};
	return (
		<FileButton
			onChange={drafts.add}
			resetRef={drafts.resetRef}
			accept={ALLOWED_TYPES.join(",")}
			multiple
		>
			{(props) => (
				<UnstyledButton
					{...props}
					className={className}
					data-over={over || undefined}
					onDragOver={(e: DragEvent) => {
						e.preventDefault();
						setOver(true);
					}}
					onDragLeave={() => setOver(false)}
					onDrop={drop}
					data-testid="image-drop-area"
				>
					<Paperclip size={20} color="var(--app-action)" aria-hidden />
					<Text span size="sm" c="var(--app-action)">
						<Trans>Add images</Trans>
					</Text>
					<Text span size="xs" c="dimmed">
						{t`Up to ${MAX_FILES} images. Click, drop them here, or paste a screenshot.`}
						{hint ? ` ${hint}` : ""}
					</Text>
				</UnstyledButton>
			)}
		</FileButton>
	);
}
