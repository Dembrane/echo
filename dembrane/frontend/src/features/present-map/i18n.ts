import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** Keep host-only strings off the participant portal and the public report. */
export const usePilotCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
