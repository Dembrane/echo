import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** The guard dialog's own catalog, so its strings never weigh on the first load. */
export const useRiskyCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
