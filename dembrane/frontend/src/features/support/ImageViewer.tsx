import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Anchor,
	Group,
	Image,
	Modal,
	Text,
	UnstyledButton,
} from "@mantine/core";
import { useHotkeys } from "@mantine/hooks";
import {
	CaretLeftIcon,
	CaretRightIcon,
	DownloadSimpleIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { type Attachment, attachmentHref } from "./api";
import classes from "./support.module.css";

/** A message's images as thumbnails; one opens in a viewer over the page, never a new tab. */
export function MessageImages({ images }: { images: Attachment[] }) {
	const [open, setOpen] = useState<number | null>(null);
	if (images.length === 0) return null;
	return (
		<>
			<Group gap="xs" mt="xs">
				{images.map((a, i) => (
					<UnstyledButton
						key={a.id}
						onClick={() => setOpen(i)}
						aria-label={t`Open ${a.filename}`}
						className={classes.thumb}
						data-testid="support-image-thumb"
					>
						<Image
							src={attachmentHref(a.url)}
							w={96}
							h={96}
							fit="cover"
							radius={0}
							alt={a.filename}
						/>
					</UnstyledButton>
				))}
			</Group>
			{open !== null && <Viewer images={images} at={open} onAt={setOpen} />}
		</>
	);
}

function Viewer({
	images,
	at,
	onAt,
}: {
	images: Attachment[];
	at: number;
	onAt: (i: number | null) => void;
}) {
	const image = images[at];
	const many = images.length > 1;
	const step = (by: number) => onAt((at + by + images.length) % images.length);
	useHotkeys(
		many
			? [
					["ArrowLeft", () => step(-1)],
					["ArrowRight", () => step(1)],
				]
			: [],
	);
	if (!image) return null;
	const href = attachmentHref(image.url);
	return (
		<Modal
			opened
			onClose={() => onAt(null)}
			size="auto"
			centered
			title={
				<Group gap="sm" wrap="nowrap" miw={0}>
					<Text size="sm" truncate maw={480}>
						{image.filename}
					</Text>
					{many && (
						<Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
							<Trans>
								{at + 1} of {images.length}
							</Trans>
						</Text>
					)}
				</Group>
			}
			data-testid="support-image-viewer"
		>
			<div className={classes.viewer}>
				{many && (
					<ActionIcon
						data-testid="viewer-previous-image-button"
						variant="default"
						size="lg"
						onClick={() => step(-1)}
						aria-label={t`Previous image`}
					>
						<CaretLeftIcon size={16} />
					</ActionIcon>
				)}
				<img src={href} alt={image.filename} className={classes.viewerImage} />
				{many && (
					<ActionIcon
						data-testid="viewer-next-image-button"
						variant="default"
						size="lg"
						onClick={() => step(1)}
						aria-label={t`Next image`}
					>
						<CaretRightIcon size={16} />
					</ActionIcon>
				)}
			</div>
			<Group justify="flex-end" mt="sm">
				<Anchor
					data-testid="viewer-download-link"
					href={href}
					download={image.filename}
					// From the API's own origin the browser may ignore download: a new tab, never this one.
					target="_blank"
					rel="noreferrer"
					size="sm"
					className={classes.viewerDownload}
				>
					<DownloadSimpleIcon size={16} />
					<Trans>Download</Trans>
				</Anchor>
			</Group>
		</Modal>
	);
}
