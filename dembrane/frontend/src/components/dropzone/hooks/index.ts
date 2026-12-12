import { i18n } from "@lingui/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { useFreeAllowance } from "@/hooks/useFreeAllowance";
import {
	initiateAndUploadConversationChunk,
	UploadFailedError,
} from "@/lib/api";
import { loadErrorMessages, presentErrorNow } from "@/lib/errors/present";
import { invalidateConversationCounts } from "@/lib/orgQueryKeys";
import { uploadRefusalMessage } from "@/lib/uploadPrecheck";

// A failed file's words: the free-limit refusal, else the presented error, never raw text.
const failedFileMessage = (err: Error, resetsAt: string | null) =>
	uploadRefusalMessage(err, resetsAt) ?? presentErrorNow(err, i18n).message;

export const useUploadConversation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (payload: {
			projectId: string;
			pin: string;
			namePrefix: string;
			tagIdList: string[];
			chunks: Blob[];
			timestamps: Date[];
			email?: string;
			onProgress?: (fileName: string, progress: number) => void;
			source?: "DASHBOARD_UPLOAD" | "PORTAL_AUDIO" | "PORTAL_TEXT" | "SPLIT";
		}) => initiateAndUploadConversationChunk(payload),
		onError: (error) => {
			// The upload already toasted which files failed.
			if (error instanceof UploadFailedError) return;
			void notifyError(error);
		},
		onMutate: () => {
			// When the mutation starts, cancel any in-progress queries
			// to prevent them from overwriting our optimistic update
			queryClient.cancelQueries({ queryKey: ["conversations"] });
		},
		// Uploads spend (or reserve) free audio, whether or not they finish.
		onSettled: () => {
			void queryClient.invalidateQueries({
				predicate: ({ queryKey }) =>
					queryKey[0] === "workspace" && queryKey[2] === "free-allowance",
			});
			void queryClient.invalidateQueries({
				predicate: ({ queryKey }) =>
					queryKey[0] === "project" && queryKey[2] === "recording",
			});
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ["conversations"],
			});
			queryClient.invalidateQueries({
				queryKey: ["projects"],
			});
			invalidateConversationCounts(queryClient);
			toast.success("Conversation(s) uploaded successfully");
		},
		// A retry would re-run the whole upload and create new conversations.
		// Each file already retries its storage upload inside.
		retry: false,
	});
};

// Higher-level hook for managing conversation uploads with better state control
export const useConversationUploader = () => {
	const [isUploading, setIsUploading] = useState(false);
	const [uploadProgress, setUploadProgress] = useState<Record<string, number>>(
		{},
	);
	const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
	const uploadMutation = useUploadConversation();
	// The AI budget refusal carries no date; the cached allowance names the reset day.
	const { workspaceId } = useParams();
	const { data: allowance } = useFreeAllowance(workspaceId);
	const resetsAt = allowance?.resets_at ?? null;
	// Use a ref to track if we've completed the upload to avoid multiple state updates
	const hasCompletedRef = useRef(false);
	// Use refs to track previous state to avoid unnecessary updates
	const progressRef = useRef<Record<string, number>>({});
	const errorsRef = useRef<Record<string, string>>({});

	// Clean up function to reset states
	const resetUpload = useCallback(() => {
		hasCompletedRef.current = false;
		progressRef.current = {};
		errorsRef.current = {};
		setIsUploading(false);
		setUploadProgress({});
		setUploadErrors({});
		uploadMutation.reset();
	}, [uploadMutation]);

	// Handle real progress updates with debouncing
	const handleProgress = useCallback((fileName: string, progress: number) => {
		// Only update if progress actually changed by at least 1%
		if (Math.abs((progressRef.current[fileName] || 0) - progress) < 1) {
			return; // Skip tiny updates that don't matter visually
		}

		// Update the ref and then the state
		progressRef.current = {
			...progressRef.current,
			[fileName]: progress,
		};

		setUploadProgress((prev) => ({
			...prev,
			[fileName]: progress,
		}));
	}, []);

	// Upload files with real progress tracking
	const uploadFiles = useCallback(
		(payload: {
			projectId: string;
			pin: string;
			namePrefix: string;
			tagIdList: string[];
			chunks: Blob[];
			timestamps: Date[];
			email?: string;
			source?: "DASHBOARD_UPLOAD" | "PORTAL_AUDIO" | "PORTAL_TEXT" | "SPLIT";
		}) => {
			// Don't start if already uploading
			if (isUploading || uploadMutation.isPending) {
				return;
			}

			hasCompletedRef.current = false;

			// Initialize progress tracking for all files
			const initialProgress: Record<string, number> = Object.create(null);
			payload.chunks.forEach((chunk) => {
				const name =
					chunk instanceof File
						? chunk.name
						: `chunk-${payload.chunks.indexOf(chunk)}`;
				initialProgress[name] = 0;
			});

			// Update refs first
			progressRef.current = initialProgress;
			errorsRef.current = {};

			// Then update state
			setUploadProgress(initialProgress);
			setUploadErrors({});
			setIsUploading(true);

			// Start the upload with progress tracking
			uploadMutation.mutate({
				...payload,
				onProgress: handleProgress,
			});
		},
		[isUploading, uploadMutation, handleProgress],
	);

	// Handle success state - separate from error handling to prevent cycles
	useEffect(() => {
		// Skip if conditions aren't right
		if (!isUploading || !uploadMutation.isSuccess || hasCompletedRef.current) {
			return;
		}

		// Set flag to prevent repeated updates
		hasCompletedRef.current = true;

		// Mark all files as complete when successful
		const fileNames = Object.keys(progressRef.current);
		if (fileNames.length > 0) {
			// Update refs first
			const completed = { ...progressRef.current };
			fileNames.forEach((key) => {
				completed[key] = 100;
			});
			progressRef.current = completed;

			// Then update state - do this once rather than per file
			setUploadProgress(completed);
		}
	}, [uploadMutation.isSuccess, isUploading]);

	// Handle error state separately
	useEffect(() => {
		// Skip if conditions aren't right
		if (!isUploading || !uploadMutation.isError) {
			return;
		}

		// Only do this once
		if (Object.keys(errorsRef.current).length > 0) {
			return;
		}

		// Set errors on failure
		const fileNames = Object.keys(progressRef.current);
		if (fileNames.length > 0) {
			// Update refs first
			const newErrors: Record<string, string> = Object.create(null);
			const errorMessage = uploadMutation.error?.message || "Upload failed";
			const uploadError = uploadMutation.error;

			if (uploadError instanceof UploadFailedError) {
				// Only the failed files are in error; the others did finish.
				const completed = { ...progressRef.current };
				const failedNames = new Set(uploadError.failed.map((f) => f.name));
				uploadError.failed.forEach((f) => {
					newErrors[f.name] = failedFileMessage(f.error, resetsAt);
				});
				// Re-present once the error messages have loaded.
				void loadErrorMessages(i18n).then(() => {
					if (errorsRef.current !== newErrors) return;
					const loaded: Record<string, string> = Object.create(null);
					for (const f of uploadError.failed)
						loaded[f.name] = failedFileMessage(f.error, resetsAt);
					errorsRef.current = loaded;
					setUploadErrors(loaded);
				});
				fileNames.forEach((key) => {
					if (!failedNames.has(key)) completed[key] = 100;
				});
				progressRef.current = completed;
				setUploadProgress(completed);
			} else {
				fileNames.forEach((key) => {
					newErrors[key] = errorMessage;
				});
			}
			errorsRef.current = newErrors;

			// Then update state - do this once rather than per file
			setUploadErrors(newErrors);
		}
	}, [uploadMutation.isError, isUploading, uploadMutation.error, resetsAt]);

	return {
		error: uploadMutation.error,
		isError: uploadMutation.isError,
		isPending: uploadMutation.isPending,
		isSuccess: uploadMutation.isSuccess,
		isUploading,
		resetUpload,
		uploadErrors,
		uploadFiles,
		uploadProgress,
	};
};
