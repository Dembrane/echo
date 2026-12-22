import { useAccountsCatalog } from "../i18n";
import { AskDialog } from "./AskDialog";

/** Ask a question from outside the account's own screens: it brings their catalog along. */
export function AskModal({
	orgId,
	onClose,
	onSent,
	prefill,
	aiProvider,
}: {
	orgId: string;
	onClose: () => void;
	onSent: () => void;
	prefill: { subject: string; body: string };
	/** The AI provider asked about; it also keeps this draft apart from the others. */
	aiProvider: "scaleway" | "google";
}) {
	if (!useAccountsCatalog()) return null;
	return (
		<AskDialog
			orgId={orgId}
			opened
			onClose={onClose}
			onSent={onSent}
			prefill={prefill}
			aiProvider={aiProvider}
		/>
	);
}
