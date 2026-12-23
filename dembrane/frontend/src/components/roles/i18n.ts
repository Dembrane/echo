import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** The roles screens' own catalog, so their strings never weigh on the first load. */
export const useRolesCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
