import type { EmailCampaignDto } from "./api";

export const urgentReasonMinimum = 20;

type Context = {
	status: EmailCampaignDto["status"] | "new";
	author: boolean;
	canDraft: boolean;
	canDeliver: boolean;
	service: boolean;
	urgentReason: string;
	changed: boolean;
	busy: boolean;
	stale: boolean;
};

// Recompute the available actions from the saved campaign, local draft and
// current grants. The server independently checks every transition.
export function campaignActions(context: Context) {
	const { status, canDraft, canDeliver, author, service, changed } = context;
	const draft = status === "new" || status === "draft";
	const waiting = status === "pending_approval";
	const approved = status === "approved";
	const edit = canDraft && (draft || waiting || approved);
	const ready = !context.stale && !context.busy;
	const saved = status !== "new" && !changed && ready;
	const canApproveSelf =
		service && context.urgentReason.trim().length >= urgentReasonMinimum;
	return {
		approve: waiting && canDeliver && saved && (!author || canApproveSelf),
		cancel:
			canDeliver &&
			saved &&
			(waiting ||
				approved ||
				status === "scheduled" ||
				status === "sending" ||
				status === "paused"),
		deliver: approved && canDeliver && saved,
		edit,
		pause:
			canDeliver && ready && (status === "sending" || status === "scheduled"),
		preview: canDraft && saved,
		reject: waiting && canDeliver && saved,
		remove: canDraft && status === "draft" && ready,
		resume: canDeliver && ready && status === "paused",
		review: waiting && canDeliver,
		save: edit && ready && (draft || changed),
		submit: canDraft && status === "draft" && ready,
	};
}

// A blank field means an explicit immediate send. Reject rolled-over local
// times (for example during the spring clock change) and missed schedules.
export function deliveryTime(
	local: string,
	now: number,
): string | null | undefined {
	if (!local) return null;
	const at = new Date(local);
	if (!(at.getTime() > now)) return undefined;
	const parts = [
		at.getFullYear(),
		at.getMonth() + 1,
		at.getDate(),
		at.getHours(),
		at.getMinutes(),
	];
	const expected = local.split(/[-T:]/).map(Number);
	if (
		expected.length !== parts.length ||
		parts.some((value, i) => value !== expected[i])
	)
		return undefined;
	return at.toISOString();
}
