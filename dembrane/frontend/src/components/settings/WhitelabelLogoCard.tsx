import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Card,
	FileButton,
	Group,
	Image,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { TrashIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useCurrentUser } from "@/components/auth/hooks";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { ImageCropModal } from "@/components/common/ImageCropModal";
import { API_BASE_URL } from "@/config";
import { assetUrl } from "@/lib/avatar";
import { toast } from "../common/Toaster";

export const WhitelabelLogoCard = () => {
	const { data: user } = useCurrentUser();
	const queryClient = useQueryClient();

	const logoFileId = user?.whitelabel_logo as string | null;
	const logoUrl = logoFileId ? assetUrl(logoFileId) : null;

	const resetFileInputRef = useRef<() => void>(null);
	const [cropSrc, setCropSrc] = useState<string | null>(null);
	const [cropOpened, { open: openCrop, close: closeCrop }] =
		useDisclosure(false);
	const [
		removeConfirmOpened,
		{ open: openRemoveConfirm, close: closeRemoveConfirm },
	] = useDisclosure(false);

	const uploadMutation = useMutation({
		mutationFn: async (blob: Blob) => {
			const formData = new FormData();
			formData.append("file", blob, "logo.png");

			const response = await fetch(
				`${API_BASE_URL}/user-settings/whitelabel-logo`,
				{
					body: formData,
					credentials: "include",
					method: "POST",
				},
			);

			if (!response.ok) {
				throw new Error("Failed to upload logo");
			}

			const data = await response.json();
			return data.file_id;
		},
		onError: () => {
			toast.error(t`Failed to upload logo`);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["users", "me"] });
			toast.success(t`Logo updated`);
		},
	});

	const removeMutation = useMutation({
		mutationFn: async () => {
			const response = await fetch(
				`${API_BASE_URL}/user-settings/whitelabel-logo`,
				{
					credentials: "include",
					method: "DELETE",
				},
			);

			if (!response.ok) {
				throw new Error("Failed to remove logo");
			}
		},
		onError: () => {
			toast.error(t`Failed to remove logo`);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["users", "me"] });
			toast.success(t`Logo removed`);
		},
	});

	const handleFileSelect = (file: File | null) => {
		resetFileInputRef.current?.();
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			setCropSrc(reader.result as string);
			openCrop();
		};
		reader.readAsDataURL(file);
	};

	const handleCropComplete = (blob: Blob) => {
		uploadMutation.mutate(blob);
		setCropSrc(null);
	};

	return (
		<>
			<Card withBorder p="lg">
				<Stack gap="md">
					<Title order={4}>
						<Trans>Custom logo</Trans>
					</Title>
					<Text size="sm" c="dimmed">
						<Trans>
							Upload a custom logo to replace the dembrane logo across the
							portal, dashboard, reports, and host guide. Recommended aspect
							ratio is 3:1 (e.g. 600×200px horizontal format).
						</Trans>
					</Text>

					{logoUrl ? (
						<Stack gap="sm">
							<Text size="sm">
								<Trans>Current logo</Trans>
							</Text>
							<Image
								src={logoUrl}
								alt="Custom logo"
								h={48}
								w="auto"
								fit="contain"
								style={{ maxWidth: 200 }}
							/>
							<Group>
								<Button
									data-testid="whitelabel-logo-card-remove-button"
									variant="subtle"
									color="red"
									size="compact-sm"
									leftSection={<TrashIcon size={20} />}
									loading={removeMutation.isPending}
									onClick={openRemoveConfirm}
								>
									<Trans>Remove</Trans>
								</Button>
							</Group>
						</Stack>
					) : (
						<Text size="sm" c="dimmed" fs="italic">
							<Trans>Using default dembrane logo</Trans>
						</Text>
					)}

					<FileButton
						resetRef={resetFileInputRef}
						onChange={handleFileSelect}
						accept="image/png,image/jpeg,image/svg+xml,image/webp"
					>
						{(props) => (
							<Button
								data-testid="whitelabel-logo-card-choose-a-logo-file-button"
								leftSection={<UploadSimpleIcon size={20} />}
								loading={uploadMutation.isPending}
								{...props}
							>
								<Trans>Choose a logo file</Trans>
							</Button>
						)}
					</FileButton>
				</Stack>
			</Card>

			<ConfirmModal
				opened={removeConfirmOpened}
				onClose={closeRemoveConfirm}
				title={t`Remove logo`}
				data-testid="logo-remove-modal"
				message={t`Are you sure you want to remove your custom logo? The default dembrane logo will be used instead.`}
				confirmLabel={<Trans>Remove</Trans>}
				confirmColor="red"
				loading={removeMutation.isPending}
				onConfirm={() => {
					removeMutation.mutate();
					closeRemoveConfirm();
				}}
			/>

			{cropSrc && (
				<ImageCropModal
					opened={cropOpened}
					onClose={() => {
						closeCrop();
						setCropSrc(null);
					}}
					imageSrc={cropSrc}
					onCropComplete={handleCropComplete}
					aspect={3}
					title={t`Crop logo`}
					description={
						<Trans>
							Crop your logo to a 3:1 horizontal aspect ratio (recommended e.g.
							600×200px).
						</Trans>
					}
				/>
			)}
		</>
	);
};
