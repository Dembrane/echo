import { useLingui } from "@lingui/react";
import { Box, LoadingOverlay } from "@mantine/core";
import {
	type PropsWithChildren,
	type ReactNode,
	useEffect,
	useState,
} from "react";
import type { CatalogModule } from "@/lib/lazyCatalog";

const STAFF_LOCALE = "en-US";
const englishCatalogs = import.meta.glob<CatalogModule>("./locales/en-US.ts");
const loadEnglishCatalog = englishCatalogs["./locales/en-US.ts"];

type I18nInstance = ReturnType<typeof useLingui>["i18n"];

let cachedMessages: Record<string, string> | null = null;
let pendingMessages: Promise<Record<string, string> | null> | null = null;
const loadedLocales = new WeakMap<I18nInstance, Set<string>>();

function isLocaleLoaded(i18n: I18nInstance, locale: string): boolean {
	const locales = loadedLocales.get(i18n);
	if (!locales) return false;
	return locales.has(STAFF_LOCALE) && locales.has(locale);
}

function applyEnglishMessages(
	i18n: I18nInstance,
	locale: string,
	messages: Record<string, string>,
): void {
	let locales = loadedLocales.get(i18n);
	if (!locales) {
		locales = new Set<string>();
		loadedLocales.set(i18n, locales);
	}
	if (!locales.has(STAFF_LOCALE)) {
		i18n.load(STAFF_LOCALE, messages);
		locales.add(STAFF_LOCALE);
	}
	if (locale && locale !== STAFF_LOCALE && !locales.has(locale)) {
		i18n.load(locale, messages);
		locales.add(locale);
	}
}

async function fetchEnglishMessages(): Promise<Record<string, string> | null> {
	if (cachedMessages) return cachedMessages;
	if (!loadEnglishCatalog) return null;
	if (!pendingMessages) {
		pendingMessages = loadEnglishCatalog()
			.then((mod) => {
				cachedMessages = mod.messages;
				return mod.messages;
			})
			.catch(() => {
				pendingMessages = null;
				return null;
			});
	}
	return pendingMessages;
}

const isTestEnv = Boolean(
	import.meta.env.VITEST || import.meta.env.MODE === "test",
);

/**
 * Loads the English staff catalog (`./locales/en-US.ts`) into both `"en-US"` and the
 * active `i18n.locale`. The staff UI is English-only, so non-English staff chunks are
 * never bundled or fetched, and staff visiting `/nl-NL/staff` or `/de-DE/staff` still
 * render English instead of raw message IDs.
 */
export function useStaffCatalog(): boolean {
	const { i18n } = useLingui();
	const locale = i18n.locale || STAFF_LOCALE;
	const loaded = isLocaleLoaded(i18n, locale);
	const [settledLocale, setSettledLocale] = useState<string | null>(
		!loadEnglishCatalog || isTestEnv || loaded ? locale : null,
	);

	useEffect(() => {
		let live = true;
		if (!loadEnglishCatalog || loaded) return;

		if (cachedMessages) {
			applyEnglishMessages(i18n, locale, cachedMessages);
			if (!isTestEnv) setSettledLocale(locale);
			return;
		}

		fetchEnglishMessages()
			.then((messages) => {
				if (!live) return;
				if (messages) {
					applyEnglishMessages(i18n, locale, messages);
				}
				if (!isTestEnv) setSettledLocale(locale);
			})
			.catch(() => {
				if (live && !isTestEnv) setSettledLocale(locale);
			});

		return () => {
			live = false;
		};
	}, [i18n, locale, loaded]);

	if (!loadEnglishCatalog || isTestEnv) return true;
	return loaded || settledLocale === locale;
}

const Loading = () => (
	<Box pos="relative" h={240}>
		<LoadingOverlay visible />
	</Box>
);

/**
 * Wraps the staff screens in their English-only catalog so staff strings never weigh on
 * the participant portal's first load and never depend on non-English translations.
 * `fallback` replaces the loading box where it would not fit (the sidebar, the command
 * palette, inline widgets).
 */
export const StaffI18n = ({
	children,
	fallback = <Loading />,
}: PropsWithChildren<{ fallback?: ReactNode }>) => {
	const ready = useStaffCatalog();
	if (!ready) return <>{fallback}</>;
	return <>{children}</>;
};
