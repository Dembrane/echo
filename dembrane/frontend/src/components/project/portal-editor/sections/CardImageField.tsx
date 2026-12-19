import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	FileButton,
	Group,
	Stack,
	Text,
	Textarea,
	Tooltip,
} from "@mantine/core";
import {
	CheckIcon,
	ImageIcon,
	PencilSimpleIcon,
	XIcon,
} from "@phosphor-icons/react";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { lightRoles } from "@/colors";
import { apiJson } from "@/lib/apiJson";
import type { CardImage, PortalCardSettings } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import styles from "./CardImageField.module.css";
import { PlaylistStep } from "./PlaylistStep";

// The preview has no network access. Fetch only the editor's saved images,
// with the host's session, and pass their pixels to the phone.
export function useCardImages(
	projectId: string,
	settings?: PortalCardSettings | null,
) {
	const images = settings
		? [
				...settings.hostImages.map((h) => h.image),
				...settings.explore.flatMap((c) => (c.image ? [c.image] : [])),
			].filter((image) => !image.data)
		: [];
	return useQueries({
		combine: (results) =>
			Object.fromEntries(
				results.map((result, i) => [
					images[i].id,
					result.isError ? null : result.data?.data,
				]),
			) as Record<string, string | null | undefined>,
		queries: images.map(({ id }) => ({
			queryFn: ({ signal }: { signal: AbortSignal }) =>
				apiJson<{ data: string }>(
					`/v2/projects/${projectId}/card-images/${id}`,
					{ signal },
				),
			queryKey: ["portal-image", projectId, id],
			retry: 1,
			staleTime: Number.POSITIVE_INFINITY,
		})),
	});
}

const accepted = ["image/png", "image/jpeg", "image/webp"];
async function readImage(file: File) {
	if (
		!accepted.includes(file.type) ||
		!file.size ||
		file.size > 10 * 1024 * 1024
	)
		throw new Error("file");
	const url = URL.createObjectURL(file);
	try {
		const img = new Image();
		img.src = url;
		await img.decode();
		const w = img.naturalWidth;
		const h = img.naturalHeight;
		if (!w || !h || w * h > 48_000_000) throw new Error("size");
		const canvas = document.createElement("canvas");
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("canvas");
		for (const side of [1440, 1080, 800, 540]) {
			const scale = Math.min(1, side / Math.max(w, h));
			canvas.width = Math.max(1, Math.round(w * scale));
			canvas.height = Math.max(1, Math.round(h * scale));
			ctx.fillStyle = lightRoles.surface;
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
			const data = canvas.toDataURL("image/jpeg", 0.86);
			if (data.startsWith("data:image/jpeg;base64,") && data.length <= 450_000)
				return data;
		}
		throw new Error("size");
	} finally {
		URL.revokeObjectURL(url);
	}
}

export function CardImageField({
	image,
	children,
	verification,
	actions,
	source,
	cardNumber,
	onSelect,
	title,
	readOnly,
	onChange,
}: {
	children: React.ReactNode;
	verification?: React.ReactNode;
	actions?: React.ReactNode;
	image?: CardImage;
	source?: string | null;
	cardNumber: number;
	onSelect?: () => void;
	title?: string;
	readOnly: boolean;
	onChange: (image: CardImage | undefined) => void;
}) {
	const [editing, setEditing] = useState(false);
	const [error, setError] = useState(false);
	const [busy, setBusy] = useState(false);
	const reset = useRef<() => void>(null);
	const current = useRef(onChange);
	current.current = onChange;
	const selection = useRef(0);
	useEffect(
		() => () => {
			selection.current++;
		},
		[],
	);
	const upload = async (file: File | null) => {
		if (!file || readOnly) return;
		const attempt = ++selection.current;
		reset.current?.();
		setBusy(true);
		setError(false);
		try {
			const data = await readImage(file);
			if (attempt === selection.current) {
				current.current({ alt: "", data, id: crypto.randomUUID() });
				setEditing(true);
			}
		} catch {
			if (attempt === selection.current) setError(true);
		} finally {
			if (attempt === selection.current) setBusy(false);
		}
	};

	const src = image?.data ?? source;
	const label = image
		? t`Replace host question image`
		: t`Add image to host question`;
	return (
		<PlaylistStep
			kind={title ? "demographics" : "question"}
			label={title ?? t`Host question`}
			onSelect={onSelect}
			actions={
				<Group gap="xs" ml="auto" className={styles.toolbar} wrap="nowrap">
					{verification}
					{!readOnly && (
						<FileButton
							onChange={upload}
							accept={accepted.join(",")}
							resetRef={reset}
						>
							{(props) => (
								<Tooltip
									events={{ focus: true, hover: true, touch: true }}
									label={image ? t`Replace image` : t`Add image`}
									withArrow
								>
									<ActionIcon
										{...props}
										type="button"
										size="lg"
										variant={image ? "light" : "subtle"}
										color="gray"
										loading={busy}
										aria-label={label}
										{...testId(`portal-editor-image-add-${cardNumber}`)}
									>
										<ImageIcon size={16} aria-hidden />
									</ActionIcon>
								</Tooltip>
							)}
						</FileButton>
					)}
					{actions}
				</Group>
			}
		>
			<Stack gap="sm" miw={0} className={styles.fields}>
				{children}
				{image && (
					<Group
						align="flex-start"
						gap="xs"
						wrap="nowrap"
						className={styles.attachment}
					>
						{src ? (
							<img
								src={src}
								alt={image.alt}
								style={{
									flexShrink: 0,
									height: 56,
									objectFit: "cover",
									width: 84,
								}}
							/>
						) : (
							<Text size="xs" c="dimmed" role="status">
								{src === null
									? t`Could not load this image.`
									: t`Loading image…`}
							</Text>
						)}
						{editing && !readOnly ? (
							<Group flex={1} miw={0} gap="xs" wrap="nowrap" align="flex-start">
								<Textarea
									autosize
									autoFocus
									flex={1}
									miw={0}
									aria-label={t`Image description`}
									placeholder={t`Image description`}
									description={t`Describe what matters for someone who cannot see the image.`}
									inputWrapperOrder={["input", "description"]}
									maxLength={500}
									value={image.alt}
									onKeyDown={(e) => {
										if (e.key === "Enter" || e.key === "Escape") {
											e.preventDefault();
											setEditing(false);
										}
									}}
									onChange={(e) =>
										onChange({
											...image,
											alt: e.currentTarget.value.replace(/\n/g, " "),
										})
									}
									{...testId(`portal-editor-image-alt-${cardNumber}`)}
								/>
								<ActionIcon
									type="button"
									size="lg"
									variant="subtle"
									aria-label={t`Done`}
									onClick={() => setEditing(false)}
								>
									<CheckIcon size={16} />
								</ActionIcon>
							</Group>
						) : (
							!readOnly && (
								<Button
									size="sm"
									data-wrap
									px="sm"
									type="button"
									variant="subtle"
									color={image.alt ? "gray" : undefined}
									my="auto"
									leftSection={<PencilSimpleIcon size={16} />}
									onClick={() => setEditing(true)}
								>
									{image.alt ? t`Edit description` : t`Add description`}
								</Button>
							)
						)}
						{!readOnly && (
							<Tooltip label={t`Remove image`}>
								<ActionIcon
									type="button"
									color="gray"
									ml={0}
									my={editing ? 0 : "auto"}
									aria-label={t`Remove image`}
									size="lg"
									variant="subtle"
									disabled={busy}
									onClick={() => {
										setError(false);
										setEditing(false);
										onChange(undefined);
									}}
									{...testId(`portal-editor-image-remove-${cardNumber}`)}
								>
									<XIcon size={16} />
								</ActionIcon>
							</Tooltip>
						)}
					</Group>
				)}
				{error && (
					<Text size="sm" c="red" role="alert">
						<Trans>Choose a JPG, PNG or WebP image up to 10 MB.</Trans>
					</Text>
				)}
			</Stack>
		</PlaylistStep>
	);
}
