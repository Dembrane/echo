import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/** The sign-in settings' own catalog (./locales), off the portal's first load. */
export const useSignInCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
