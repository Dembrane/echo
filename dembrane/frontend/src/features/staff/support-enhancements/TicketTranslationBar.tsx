import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Badge, Group, Text, Tooltip } from "@mantine/core";
import { ArrowsClockwise, Translate } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	resolveSupportLanguage,
	useTicketTranslation,
	useTranslateTicketThread,
} from "./api";

export type TranslationViewMode = "english" | "original";

export interface ActiveThreadTranslation {
	detectedLanguageCode: string;
	detectedLanguageName: string;
	messagesEn: Record<string, string>;
	subjectEn: string;
	viewMode: TranslationViewMode;
}

export interface TicketTranslationBarProps {
	clientLocale?: string | null;
	messageIds: readonly string[];
	onTranslationChange?: (translation: ActiveThreadTranslation | null) => void;
	onViewModeChange?: (mode: TranslationViewMode) => void;
	subject?: string;
	ticketId: string;
	viewMode?: TranslationViewMode;
}

export interface TranslatedMessageCaptionProps {
	languageName: string;
}

export function TranslatedMessageCaption({
	languageName,
}: TranslatedMessageCaptionProps) {
	return (
		<Text c="dimmed" data-testid="translated-message-caption" mt={4} size="xs">
			<Trans>Translated from {languageName}</Trans>
		</Text>
	);
}

/**
 * Compact inline translation status and original toggle for a ticket header.
 * Automatically translates non-English threads once on mount and falls back
 * to original text with a small retry icon if translation fails.
 */
export function TicketTranslationBar({
	clientLocale,
	messageIds,
	onTranslationChange,
	onViewModeChange,
	ticketId,
	viewMode,
}: TicketTranslationBarProps) {
	const translationQuery = useTicketTranslation(ticketId);
	const translateThread = useTranslateTicketThread(ticketId);

	const [chosenForTicket, setChosenForTicket] = useState<{
		mode: TranslationViewMode;
		ticketId: string;
	} | null>(null);

	const attemptedKeyRef = useRef<string | null>(null);

	const cached = translationQuery.data?.cached ?? null;

	const detectedLanguage = useMemo(() => {
		if (cached) {
			return {
				code: cached.detected_language_code.toLowerCase(),
				name: cached.detected_language_name,
			};
		}
		return resolveSupportLanguage(
			translationQuery.data?.client_locale ?? clientLocale,
		);
	}, [cached, clientLocale, translationQuery.data?.client_locale]);

	const isNonEnglish =
		detectedLanguage !== null && detectedLanguage.code !== "en";

	const missingIdsKey = useMemo(() => {
		if (!cached) return "__initial__";
		return messageIds
			.filter((id) => typeof cached.messages_en[id] !== "string")
			.join(",");
	}, [cached, messageIds]);

	const needsTranslation = isNonEnglish && missingIdsKey.length > 0;

	const activeViewMode: TranslationViewMode =
		viewMode ??
		(chosenForTicket?.ticketId === ticketId ? chosenForTicket.mode : "english");

	// Auto-translate non-English tickets once on mount (or when new untranslated customer messages arrive).
	useEffect(() => {
		if (!translationQuery.isSuccess) return;
		if (!needsTranslation) return;
		if (translateThread.isPending) return;
		const attemptKey = `${ticketId}:${missingIdsKey}`;
		if (attemptedKeyRef.current === attemptKey) return;
		attemptedKeyRef.current = attemptKey;
		translateThread.mutate({});
	}, [
		missingIdsKey,
		needsTranslation,
		ticketId,
		translateThread,
		translationQuery.isSuccess,
	]);

	useEffect(() => {
		if (!onTranslationChange) return;
		if (!cached || cached.detected_language_code.toLowerCase() === "en") {
			onTranslationChange(null);
			return;
		}
		onTranslationChange({
			detectedLanguageCode: cached.detected_language_code.toLowerCase(),
			detectedLanguageName: cached.detected_language_name,
			messagesEn: cached.messages_en,
			subjectEn: cached.subject_en,
			viewMode: activeViewMode,
		});
	}, [activeViewMode, cached, onTranslationChange]);

	const toggleViewMode = () => {
		const nextMode: TranslationViewMode =
			activeViewMode === "english" ? "original" : "english";
		setChosenForTicket({ mode: nextMode, ticketId });
		onViewModeChange?.(nextMode);
	};

	const handleRetry = () => {
		attemptedKeyRef.current = `${ticketId}:${missingIdsKey}`;
		translateThread.mutate({ force: Boolean(cached) });
	};

	if (!isNonEnglish) {
		return null;
	}

	const showingOriginal = activeViewMode === "original";
	const toggleLabel = showingOriginal
		? t`Show English translation`
		: t`Show original ${detectedLanguage.name}`;

	return (
		<Group
			align="center"
			data-testid="ticket-translation-bar"
			gap="sm"
			wrap="nowrap"
			style={{ flexShrink: 0 }}
		>
			<Badge
				color="gray"
				data-testid="ticket-language-badge"
				size="xs"
				variant="light"
			>
				{detectedLanguage.name}
			</Badge>

			{translateThread.isPending ? (
				<Text
					c="dimmed"
					data-testid="translating-indicator"
					size="xs"
					style={{ whiteSpace: "nowrap" }}
				>
					<Trans>Translating...</Trans>
				</Text>
			) : translateThread.isError ? (
				<Tooltip label={t`Translation failed. Try again.`}>
					<ActionIcon
						aria-label={t`Try translating again`}
						color="gray"
						data-testid="retry-translation-button"
						onClick={handleRetry}
						size="xs"
						variant="subtle"
					>
						<ArrowsClockwise size={16} />
					</ActionIcon>
				</Tooltip>
			) : cached ? (
				<Tooltip label={toggleLabel}>
					<ActionIcon
						aria-label={toggleLabel}
						aria-pressed={showingOriginal}
						color={showingOriginal ? "primary" : "gray"}
						data-testid="toggle-subject-translation"
						onClick={toggleViewMode}
						size="xs"
						variant={showingOriginal ? "light" : "subtle"}
					>
						<Translate size={16} />
					</ActionIcon>
				</Tooltip>
			) : null}
		</Group>
	);
}
