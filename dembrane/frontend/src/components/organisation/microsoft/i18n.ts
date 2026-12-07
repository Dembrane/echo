import { type CatalogModule, createCatalogHook } from "@/lib/lazyCatalog";

/**
 * Microsoft sign-in's own catalog (./locales): the organisation's settings and what it adds
 * to the log in pages (components/auth/microsoft), off the portal's first load.
 */
export const useSignInCatalog = createCatalogHook(
	import.meta.glob<CatalogModule>("./locales/*.ts"),
);
