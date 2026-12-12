import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** Report v2's own catalog (./locales), off the portal's and the dashboard's first load. */
export const useReportV2Catalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
