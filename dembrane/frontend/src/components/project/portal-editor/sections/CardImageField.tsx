import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	FileButton,
	Group,
	Stack,
	Text,
	TextInput,
	Tooltip,
} from "@mantine/core";
import { ImageIcon } from "@phosphor-icons/react";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { apiJson } from "@/lib/apiJson";
import type { CardImage, PortalCardSettings } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";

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
			ctx.fillStyle = "#fff";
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
	actions,
	source,
	cardNumber,
	title,
	readOnly,
	onChange,
}: {
	children: React.ReactNode;
	actions?: React.ReactNode;
	image?: CardImage;
	source?: string | null;
	cardNumber: number;
	title?: string;
	readOnly: boolean;
	onChange: (image: CardImage | undefined) => void;
}) {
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
			if (attempt === selection.current)
				current.current({ alt: "", data, id: crypto.randomUUID() });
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
		<Stack gap={5} miw={0}>
			<Group justify="space-between" wrap="nowrap" gap="xs">
				<Text size="sm" fw={500}>
					{title ?? t`Host question`}
				</Text>
				{!readOnly && (
					<Group gap={2} wrap="nowrap">
						<FileButton
							onChange={upload}
							accept={accepted.join(",")}
							resetRef={reset}
						>
							{(props) => (
								<Tooltip
									label={image ? t`Replace image` : t`Add image`}
									withArrow
								>
									<ActionIcon
										{...props}
										type="button"
										size="lg"
										variant={image ? "light" : "subtle"}
										loading={busy}
										aria-label={label}
										{...testId(`portal-editor-image-add-${cardNumber}`)}
									>
										<ImageIcon size={18} aria-hidden />
									</ActionIcon>
								</Tooltip>
							)}
						</FileButton>
						{actions}
					</Group>
				)}
			</Group>
			{children}
			{image && (
				<>
					{src ? (
						<img
							src={src}
							alt={image.alt}
							className="max-h-48 w-full rounded-md object-contain"
						/>
					) : (
						<Text size="sm" c="dimmed" role="status">
							{src === null ? t`Could not load this image.` : t`Loading image…`}
						</Text>
					)}
					<TextInput
						label={t`Image description`}
						description={t`Describe what matters for someone who cannot see the image.`}
						readOnly={readOnly}
						maxLength={500}
						value={image.alt}
						onChange={(e) => onChange({ ...image, alt: e.currentTarget.value })}
						{...testId(`portal-editor-image-alt-${cardNumber}`)}
					/>
					{!readOnly && image && (
						<Button
							size="compact-sm"
							type="button"
							color="red"
							variant="subtle"
							disabled={busy}
							onClick={() => {
								setError(false);
								onChange(undefined);
							}}
							{...testId(`portal-editor-image-remove-${cardNumber}`)}
						>
							<Trans>Remove image</Trans>
						</Button>
					)}
				</>
			)}
			{error && (
				<Text size="sm" c="red" role="alert">
					<Trans>Choose a JPG, PNG or WebP image up to 10 MB.</Trans>
				</Text>
			)}
		</Stack>
	);
}
