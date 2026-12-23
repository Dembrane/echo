import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** Two-step's own catalog (./locales), off the portal's first load. */
export const useTwoStepCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
