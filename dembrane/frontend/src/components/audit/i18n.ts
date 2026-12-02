import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** The audit log's own catalog (./locales), off the portal's first load. */
export const useAuditCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
