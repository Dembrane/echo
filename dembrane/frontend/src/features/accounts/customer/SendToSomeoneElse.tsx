import { t } from "@lingui/core/macro";
import { AddPersonModal } from "./room/AddPersonModal";

/** Delegate only the document the manager opened, even when several offers exist. */
export function SendToSomeoneElse({
	orgId,
	docId,
	opened,
	onClose,
}: {
	orgId: string;
	docId: string | null;
	opened: boolean;
	onClose: () => void;
}) {
	if (!docId) return null;
	return (
		<AddPersonModal
			orgId={orgId}
			opened={opened}
			onClose={onClose}
			signDocumentId={docId}
			title={t`Send to someone else`}
		/>
	);
}
