import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** The deletion screens' own catalog, so their strings never weigh on the first load. */
export const useDeletionCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
