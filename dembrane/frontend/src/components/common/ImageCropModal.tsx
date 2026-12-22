import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Modal, Slider, Stack, Text } from "@mantine/core";
import { useCallback, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { roles } from "@/colors";

type ImageCropModalProps = {
	opened: boolean;
	onClose: () => void;
	imageSrc: string;
	onCropComplete: (croppedBlob: Blob) => void;
	aspect?: number;
	cropShape?: "rect" | "round";
	title?: string;
	description?: React.ReactNode;
};

async function getCroppedImg(imageSrc: string, pixelCrop: Area): Promise<Blob> {
	const image = new Image();
	image.crossOrigin = "anonymous";

	await new Promise<void>((resolve, reject) => {
		image.onload = () => resolve();
		image.onerror = reject;
		image.src = imageSrc;
	});

	const canvas = document.createElement("canvas");
	canvas.width = pixelCrop.width;
	canvas.height = pixelCrop.height;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Could not get canvas context");

	ctx.drawImage(
		image,
		pixelCrop.x,
		pixelCrop.y,
		pixelCrop.width,
		pixelCrop.height,
		0,
		0,
		pixelCrop.width,
		pixelCrop.height,
	);

	return new Promise((resolve, reject) => {
		canvas.toBlob(
			(blob) => {
				if (blob) resolve(blob);
				else reject(new Error("Canvas toBlob failed"));
			},
			"image/png",
			1,
		);
	});
}

export const ImageCropModal = ({
	opened,
	onClose,
	imageSrc,
	onCropComplete,
	aspect = 1,
	cropShape = "rect",
	title,
	description,
}: ImageCropModalProps) => {
	const [crop, setCrop] = useState({ x: 0, y: 0 });
	const [zoom, setZoom] = useState(1);
	const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);

	const onCropCompleteCallback = useCallback(
		(_croppedArea: Area, croppedAreaPixels: Area) => {
			setCroppedAreaPixels(croppedAreaPixels);
		},
		[],
	);

	const handleSave = async () => {
		if (!croppedAreaPixels) return;
		const croppedBlob = await getCroppedImg(imageSrc, croppedAreaPixels);
		onCropComplete(croppedBlob);
		onClose();
	};

	const handleReset = () => {
		setCrop({ x: 0, y: 0 });
		setZoom(1);
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={title ?? t`Crop image`}
			size="md"
			onExitTransitionEnd={handleReset}
		>
			<Stack gap="md">
				{description && (
					<Text size="sm" c="dimmed">
						{description}
					</Text>
				)}
				<div
					style={{
						background: roles.text,
						height: 350,
						overflow: "hidden",
						position: "relative",
						width: "100%",
					}}
				>
					<Cropper
						image={imageSrc}
						crop={crop}
						zoom={zoom}
						aspect={aspect}
						cropShape={cropShape}
						onCropChange={setCrop}
						onZoomChange={setZoom}
						onCropComplete={onCropCompleteCallback}
					/>
				</div>

				<Stack gap="xs">
					<Text size="sm">
						<Trans>Zoom</Trans>
					</Text>
					<Slider
						value={zoom}
						onChange={setZoom}
						min={1}
						max={3}
						step={0.1}
						label={(v) => `${Math.round(v * 100)}%`}
					/>
				</Stack>

				<Group justify="flex-start" gap="sm">
					<Button
						data-testid="image-crop-modal-apply-button"
						variant="filled"
						onClick={handleSave}
					>
						<Trans>Apply</Trans>
					</Button>
					<Button
						data-testid="image-crop-modal-cancel-button"
						variant="subtle"
						color="gray"
						onClick={onClose}
					>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
};
