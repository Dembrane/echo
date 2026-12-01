import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** The time-out sections' own catalog (./locales), off the portal's first load. */
export const useTimeoutsCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
