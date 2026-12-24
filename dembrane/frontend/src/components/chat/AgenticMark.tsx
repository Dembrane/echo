import { Box } from "@mantine/core";
import { SparkleIcon } from "@phosphor-icons/react";
import { tagTints } from "@/colors";

/** Agentic Chat's mark: a sparkle on the soft teal that means AI, the same
 * tint as the portal's Generated tag. */
export const AgenticMark = ({ size = 20 }: { size?: number }) => (
	<Box
		data-testid="agentic-mark"
		aria-hidden="true"
		className="inline-flex shrink-0 items-center justify-center"
		style={{
			backgroundColor: tagTints.cyan,
			height: size,
			width: size,
		}}
	>
		<SparkleIcon size={Math.round(size * 0.6)} color="var(--app-text)" />
	</Box>
);
