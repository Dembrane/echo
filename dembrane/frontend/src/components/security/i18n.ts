import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** The area's own catalog, so its strings never weigh on the first load. */
export const useSecurityCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
