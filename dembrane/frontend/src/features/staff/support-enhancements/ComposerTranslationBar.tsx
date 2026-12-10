import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Stack, Switch, Text } from "@mantine/core";
import { ArrowCounterClockwise, Translate } from "@phosphor-icons/react";
import { useCallback, useMemo, useState } from "react";
import {
	resolveSupportLanguage,
	type SupportLanguageDescriptor,
	useTicketTranslation,
	useTranslateTicketReply,
} from "./api";

export interface ReplyTranslationPreview {
	backTranslationEn: string;
	resolveAfterSend: boolean;
	sourceEnglish: string;
	targetLanguageCode: string;
	targetLanguageName: string;
	translatedBody: string;
}

export interface UseComposerAutoTranslateOptions {
	body: string;
	clientLocale?: string | null;
	detectedLanguageCode?: string | null;
	ticketId: string;
}

export interface UseComposerAutoTranslateResult {
	autoTranslate: boolean;
	clearPreview: () => void;
	error: Error | null;
	isTranslating: boolean;
	preview: ReplyTranslationPreview | null;
	requestPreview: (opts?: {
		resolve?: boolean;
	}) => Promise<ReplyTranslationPreview | null>;
	setAutoTranslate: (enabled: boolean) => void;
	targetLanguage: SupportLanguageDescriptor | null;
}

export function useComposerAutoTranslate({
	body,
	clientLocale,
	detectedLanguageCode,
	ticketId,
}: UseComposerAutoTranslateOptions): UseComposerAutoTranslateResult {
	const translationQuery = useTicketTranslation(ticketId);
	const translateReply = useTranslateTicketReply(ticketId);

	const targetLanguage = useMemo(() => {
		const raw =
			detectedLanguageCode ??
			translationQuery.data?.cached?.detected_language_code ??
			translationQuery.data?.client_locale ??
			clientLocale ??
			null;
		const resolved = resolveSupportLanguage(raw);
		if (!resolved || resolved.code === "en") return null;
		return resolved;
	}, [
		clientLocale,
		detectedLanguageCode,
		translationQuery.data?.cached?.detected_language_code,
		translationQuery.data?.client_locale,
	]);

	// Default ON for non-English tickets, OFF/hidden for English tickets.
	const [override, setOverride] = useState<{
		enabled: boolean;
		ticketId: string;
	} | null>(null);

	const autoTranslate =
		targetLanguage !== null &&
		(override?.ticketId === ticketId ? override.enabled : true);

	const [storedPreview, setStoredPreview] = useState<
		(ReplyTranslationPreview & { ticketId: string }) | null
	>(null);

	const preview: ReplyTranslationPreview | null =
		autoTranslate &&
		storedPreview !== null &&
		storedPreview.ticketId === ticketId &&
		storedPreview.sourceEnglish === body
			? storedPreview
			: null;

	const setAutoTranslate = useCallback(
		(enabled: boolean) => {
			setOverride({ enabled, ticketId });
			if (!enabled) {
				setStoredPreview(null);
				translateReply.reset();
			}
		},
		[ticketId, translateReply],
	);

	const clearPreview = useCallback(() => {
		setStoredPreview(null);
		translateReply.reset();
	}, [translateReply]);

	const requestPreview = useCallback(
		async (opts?: {
			resolve?: boolean;
		}): Promise<ReplyTranslationPreview | null> => {
			if (!targetLanguage || !body.trim()) return null;
			try {
				const result = await translateReply.mutateAsync({
					body,
					target_language: targetLanguage.code,
				});
				const next: ReplyTranslationPreview & { ticketId: string } = {
					backTranslationEn: result.back_translation_en,
					resolveAfterSend: opts?.resolve ?? false,
					sourceEnglish: body,
					targetLanguageCode: result.target_language_code,
					targetLanguageName: result.target_language_name,
					ticketId,
					translatedBody: result.translated_body,
				};
				setStoredPreview(next);
				return next;
			} catch {
				return null;
			}
		},
		[body, targetLanguage, ticketId, translateReply],
	);

	return {
		autoTranslate,
		clearPreview,
		error: translateReply.error instanceof Error ? translateReply.error : null,
		isTranslating: translateReply.isPending,
		preview,
		requestPreview,
		setAutoTranslate,
		targetLanguage,
	};
}

export interface ComposerAutoTranslateToggleProps {
	checked: boolean;
	disabled?: boolean;
	languageName: string;
	onChange: (checked: boolean) => void;
}

export function ComposerAutoTranslateToggle({
	checked,
	disabled = false,
	languageName,
	onChange,
}: ComposerAutoTranslateToggleProps) {
	return (
		<Switch
			checked={checked}
			data-testid="auto-translate-toggle"
			disabled={disabled}
			label={t`Auto-translate to ${languageName}`}
			onChange={(e) => onChange(e.currentTarget.checked)}
			size="xs"
		/>
	);
}

export interface ComposerTranslationPreviewCardProps {
	disabled?: boolean;
	error?: Error | null;
	onEditEnglish: () => void;
	preview: ReplyTranslationPreview | null;
}

export function ComposerTranslationPreviewCard({
	disabled = false,
	error,
	onEditEnglish,
	preview,
}: ComposerTranslationPreviewCardProps) {
	if (!preview && !error) return null;

	if (!preview && error) {
		return (
			<Text c="red" data-testid="composer-translation-error" size="xs">
				<Trans>
					Could not translate reply. Try again, or turn off auto-translate to
					send as written.
				</Trans>
			</Text>
		);
	}

	if (!preview) return null;

	return (
		<Box
			data-testid="reply-translation-preview"
			p="xs"
			style={{
				background:
					"var(--app-surface-subtle, var(--surface-subtle, transparent))",
				border: "1px solid var(--border-subtle, var(--app-quiet))",
				borderRadius: "var(--mantine-radius-sm)",
			}}
		>
			<Stack gap={6}>
				<Group align="center" gap="xs" justify="space-between" wrap="nowrap">
					<Group gap={6} wrap="nowrap">
						<Translate aria-hidden="true" size={14} weight="light" />
						<Text fw={600} size="xs">
							<Trans>Preview in {preview.targetLanguageName}</Trans>
						</Text>
					</Group>
					<Button
						color="gray"
						data-testid="edit-english-button"
						disabled={disabled}
						leftSection={
							<ArrowCounterClockwise
								aria-hidden="true"
								size={13}
								weight="light"
							/>
						}
						onClick={onEditEnglish}
						size="compact-xs"
						variant="subtle"
					>
						<Trans>Edit English</Trans>
					</Button>
				</Group>

				<Text
					data-testid="translated-reply-preview"
					size="sm"
					style={{ whiteSpace: "pre-wrap" }}
				>
					{preview.translatedBody}
				</Text>

				<Text
					c="dimmed"
					data-testid="back-translation-box"
					size="xs"
					style={{ whiteSpace: "pre-wrap" }}
				>
					<Text component="span" fw={600} inherit>
						<Trans>English check:</Trans>
					</Text>{" "}
					<span data-testid="back-translation-text">
						{preview.backTranslationEn}
					</span>
				</Text>
			</Stack>
		</Box>
	);
}

export interface ComposerTranslationBarProps {
	body: string;
	clientLocale?: string | null;
	detectedLanguageCode?: string | null;
	disabled?: boolean;
	onBodyChange?: (nextBody: string) => void;
	onSend?: (bodyToSend: string) => void;
	ticketId: string;
}

/**
 * Standalone wrapper composing the compact auto-translate switch, preview card,
 * and two-click Preview / Send CTA for non-English tickets.
 */
export function ComposerTranslationBar({
	body,
	clientLocale,
	detectedLanguageCode,
	disabled = false,
	onSend,
	ticketId,
}: ComposerTranslationBarProps) {
	const state = useComposerAutoTranslate({
		body,
		clientLocale,
		detectedLanguageCode,
		ticketId,
	});

	if (!state.targetLanguage) {
		return null;
	}

	const canAct = !disabled && body.trim().length > 0;

	return (
		<Stack data-testid="composer-translation-bar" gap="xs">
			<ComposerTranslationPreviewCard
				disabled={disabled}
				error={state.error}
				onEditEnglish={state.clearPreview}
				preview={state.preview}
			/>

			<Group align="center" gap="sm" justify="space-between" wrap="wrap">
				<ComposerAutoTranslateToggle
					checked={state.autoTranslate}
					disabled={disabled || state.isTranslating}
					languageName={state.targetLanguage.name}
					onChange={state.setAutoTranslate}
				/>

				{state.autoTranslate ? (
					state.preview ? (
						<Button
							data-testid="send-translated-button"
							disabled={disabled}
							onClick={() => {
								if (state.preview) onSend?.(state.preview.translatedBody);
							}}
							size="xs"
							variant="filled"
						>
							<Trans>Send in {state.preview.targetLanguageName}</Trans>
						</Button>
					) : (
						<Button
							data-testid="preview-translation-button"
							disabled={!canAct}
							loading={state.isTranslating}
							onClick={() => {
								void state.requestPreview();
							}}
							size="xs"
							variant="filled"
						>
							<Trans>Preview translation</Trans>
						</Button>
					)
				) : onSend ? (
					<Button
						data-testid="send-raw-button"
						disabled={!canAct}
						onClick={() => onSend(body)}
						size="xs"
						variant="filled"
					>
						<Trans>Send</Trans>
					</Button>
				) : null}
			</Group>
		</Stack>
	);
}
