import { t } from "@lingui/core/macro";
import { Loader, Text } from "@mantine/core";
import { useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useV2Me } from "@/hooks/useV2Me";
import { useAccountPage, useAccountsMutation, useRoom } from "../../api/hooks";
import type { AccountPageT, RoomPersonT } from "../../contract/contract.gen";
import { StepsModal } from "../StepsModal";
import { AddPersonSteps, type Signing } from "./AddPersonSteps";
import { firstName, mayNameSigner } from "./model";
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
	signDocumentId,
	shareDocumentId,
}: {
	orgId: string;
	opened: boolean;
	onClose: () => void;
	preset?: AddPreset;
	/** The dialog's title; "Add someone" by default. */
	title?: string;
	/** Change what someone already in does (preset.person). */
	change?: RoomPersonT | null;
	/** One exact document, with no change to the recipient's room access or labels. */
	signDocumentId?: string;
	/** Share the room from one document. Offer only that document for signing. */
	shareDocumentId?: string;
}) {
	const { data: room, error: roomError } = useRoom(orgId, opened);
	const { data: page, error: pageError } = useAccountPage(
		opened && !change ? orgId : undefined,
	);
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
	const target = signDocumentId
		? page?.documents.find((d) => d.id === signDocumentId)
		: undefined;
	const docs =
		room && page && !change && !signDocumentId
			? signable(page, shareDocumentId)
			: {};
	const signing: Signing | undefined = Object.keys(docs).length
		? { docs }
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
			opened={opened}
			onClose={onClose}
			title={stepTitle ?? title ?? fallback}
			data-testid="add-person"
			onExitTransitionEnd={() => setStepTitle(null)}
		>
			{roomError || (!change && pageError) ? (
				<ErrorNotice error={roomError ?? pageError} />
			) : !room || !roomMe || (!page && !change) ? (
				<Loader size="sm" role="status" />
			) : shareDocumentId &&
				!page?.documents.some(
					(d) =>
						d.id === shareDocumentId &&
						(d.kind === "offer" || d.kind === "dpa"),
				) ? (
				<Text role="alert">{t`This document is no longer available.`}</Text>
			) : signDocumentId && !mayNameSigner(target) ? (
				<Text role="alert">{t`This document is no longer open for signing.`}</Text>
			) : (
				opened && (
					<AddPersonSteps
						key={
							signDocumentId ?? shareDocumentId ?? change?.id ?? String(opened)
						}
						assignment={
							target
								? {
										document: target,
										onSubmit: (body) =>
											name.mutateAsync({ body, params: { docId: target.id } }),
									}
								: undefined
						}
						me={roomMe}
						myEmail={me?.email ?? ""}
						people={room.people}
						preset={preset}
						signing={signing}
						change={Boolean(change)}
						self={self}
						onSubmit={async (body) => {
							if (signDocumentId)
								throw new Error(
									t`This document is no longer open for signing.`,
								);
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
				)
			)}
		</StepsModal>
	);
}

/** The selected document, or the current offer and only its linked, pending DPA. */
export function signable(
	page: AccountPageT,
	shareDocumentId?: string,
): Signing["docs"] {
	const out: Signing["docs"] = Object.create(null);
	const current = page.documents.find(
		(d) =>
			d.kind === "offer" && ["sent", "viewed", "signed"].includes(d.status),
	);
	for (const doc of page.documents) {
		if (
			shareDocumentId
				? doc.id !== shareDocumentId
				: doc.id !== current?.id && doc.id !== current?.pending_dpa_id
		)
			continue;
		if (
			(doc.kind !== "offer" && doc.kind !== "dpa") ||
			!mayNameSigner(doc) ||
			!doc.requires_signature ||
			(doc.status !== "sent" && doc.status !== "viewed")
		)
			continue;
		out[doc.kind] = {
			documentId: doc.id,
			signer: doc.signer,
			title: doc.title,
		};
	}
	return out;
}
