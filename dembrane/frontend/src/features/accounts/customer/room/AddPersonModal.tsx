import { t } from "@lingui/core/macro";
import { useState } from "react";
import { useV2Me } from "@/hooks/useV2Me";
import { useAccountPage, useAccountsMutation, useRoom } from "../../api/hooks";
import type {
	AccountPageT,
	RoomPageT,
	RoomPersonT,
} from "../../contract/contract.gen";
import { StepsModal } from "../StepsModal";
import { AddPersonSteps, type Signing } from "./AddPersonSteps";
import { firstName, mayNameSigner, type SignKind } from "./model";
import type { AddPreset } from "./PeopleList";

/**
 * The one way to bring a person in or change what they do, in a dialog: from "Add
 * someone", a hint, a member not added yet, "Share" on a document, who signs and "Send to
 * someone else". Each opening starts over. On a phone it fills the screen with the row
 * of steps at its foot (StepsModal). Opened on your own row, it asks what you do and saves
 * your own answer (answerRoomLabels).
 */
export function AddPersonModal({
	orgId,
	opened,
	onClose,
	preset,
	title,
	change = null,
}: {
	orgId: string;
	opened: boolean;
	onClose: () => void;
	preset?: AddPreset;
	/** The dialog's title; "Add someone" by default. */
	title?: string;
	/** Change what someone already in does (preset.person). */
	change?: RoomPersonT | null;
}) {
	const { data: room } = useRoom(orgId, opened);
	const { data: page } = useAccountPage(opened ? orgId : undefined);
	const { data: me } = useV2Me({ enabled: opened });
	const add = useAccountsMutation("addRoomPerson", { orgId });
	const answer = useAccountsMutation("answerRoomLabels", { orgId });
	const name = useAccountsMutation("nameSigner", { orgId });
	const [stepTitle, setStepTitle] = useState<string | null>(null);
	const roomMe = room?.me ?? null;
	const who = preset?.person;
	// Your own row: what you do, in your own words; who signs is "Tell us who signs".
	// An edit is tied to the row as it was when the menu opened. A refetch must
	// never turn a stale edit into an invitation or a signer assignment.
	const self = Boolean(
		change && roomMe && change.app_user_id === roomMe.app_user_id,
	);
	const docs = room && page && !change ? signable(room, page) : {};
	const signing: Signing | undefined =
		roomMe && Object.keys(docs).length
			? {
					docs,
					onName: (_kind, docId, body) =>
						name.mutateAsync({ body, params: { docId } }),
				}
			: undefined;
	const first = who ? firstName(who) : "";
	// Changing what someone does asks it once, as the title.
	const fallback = self
		? t`What do you do?`
		: change && who
			? t`What does ${first} do?`
			: t`Add someone`;
	return (
		<StepsModal
			opened={opened && room !== undefined && roomMe !== null}
			onClose={onClose}
			title={stepTitle ?? title ?? fallback}
			data-testid="add-person"
			onExitTransitionEnd={() => setStepTitle(null)}
		>
			{room && roomMe && (
				<AddPersonSteps
					key={String(opened)}
					me={roomMe}
					myEmail={me?.email ?? ""}
					people={room.people}
					preset={preset}
					signing={signing}
					change={Boolean(change)}
					self={self}
					onSubmit={async (body) => {
						if (!self)
							return add.mutateAsync({
								body: change
									? {
											...body,
											labels_only: {
												app_user_id: change.app_user_id,
												person_id: change.id,
											},
										}
									: body,
							});
						await answer.mutateAsync({
							body: { labels: body.labels, other: body.other },
						});
						return null;
					}}
					onCancel={onClose}
					onDone={onClose}
					onTitle={setStepTitle}
				/>
			)}
		</StepsModal>
	);
}

/**
 * The offer and the DPA a signer can still be named on (sent or viewed, waiting for a
 * signature) by the person asking (the server's may_name_signer), each with who is named
 * now: the room's signer of that document.
 */
export function signable(room: RoomPageT, page: AccountPageT): Signing["docs"] {
	const out: Signing["docs"] = {};
	for (const kind of ["offer", "dpa"] as SignKind[]) {
		const named = room.signers[kind];
		const doc =
			page.documents.find((d) => d.id === named?.document_id) ??
			page.documents.find((d) => d.kind === kind);
		if (
			!doc ||
			doc.kind !== kind ||
			!mayNameSigner(doc) ||
			!doc.requires_signature ||
			(doc.status !== "sent" && doc.status !== "viewed")
		)
			continue;
		const signer = doc.signer
			? { email: doc.signer.email, name: doc.signer.name }
			: named && named.document_id === doc.id
				? { email: named.email, name: named.name }
				: null;
		out[kind] = { documentId: doc.id, signer };
	}
	return out;
}
