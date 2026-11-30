import { useContext } from "react";
import { CostVariantContext } from "./costVariant";
import type { AiJob, AiProvider, CostLines } from "./hooks";
import { ComparedCost, SingleCost, type Whose } from "./ProviderCost";

/**
 * The cost block of a job: what the provider in question costs, or, in the comparison, every
 * provider of the job beside it.
 */
export const JobCost = ({
	cost,
	job,
	provider,
	whose,
}: {
	cost: CostLines;
	job: AiJob;
	provider: AiProvider;
	whose: Whose;
}) => {
	const variant = useContext(CostVariantContext);
	if (variant !== "compare")
		return (
			<SingleCost line={cost[job][provider]} variant={variant} whose={whose} />
		);
	const lines = Object.values(cost[job]);
	return lines.length ? <ComparedCost lines={lines} whose={whose} /> : null;
};
