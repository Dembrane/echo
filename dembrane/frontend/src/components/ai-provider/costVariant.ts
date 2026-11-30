import { createContext } from "react";

/**
 * The three ways of showing cost under review: a calculation line, a large monthly amount, and
 * both providers side by side. Only the snapshot harness sets it; everywhere else reads the
 * default. Temporary: once one is picked, delete this file and the other two in ProviderCost.
 */
export type CostVariant = "receipt" | "big" | "compare";

export const CostVariantContext = createContext<CostVariant>("receipt");
