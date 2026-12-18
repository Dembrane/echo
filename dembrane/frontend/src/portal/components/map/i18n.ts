import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** The Popcorn map's own catalog (./locales), off the portal's first load. */
export const usePortalMapCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
