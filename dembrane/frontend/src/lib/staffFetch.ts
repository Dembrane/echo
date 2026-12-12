import { API_BASE_URL } from "@/config";
import { ensureOk } from "@/lib/errors/read";

let prompting = false;

/** Only an explicit refusal before the action ran may be retried. Never repeat
 * other failures, queue a second action behind the first, or replay a stream. */
export async function staffFetch(
	url: string,
	init: RequestInit = {},
): Promise<Response> {
	const response = await fetch(url, init);
	if (
		response.status !== 403 ||
		prompting ||
		init.signal?.aborted ||
		response.redirected ||
		!url.startsWith(`${API_BASE_URL}/v2/admin/`) ||
		(init.body && typeof init.body !== "string")
	)
		return response;
	const error = await response
		.clone()
		.json()
		.catch(() => null);
	if (
		error?.code !== "staff.confirmation_required" ||
		prompting ||
		init.signal?.aborted
	)
		return response;
	prompting = true;
	const page = window.location.href;
	try {
		const { confirmStaffAction } = await import(
			"@/features/staff/shell/ConfirmStaffAction"
		);
		if (
			!(await confirmStaffAction(init.signal)) ||
			init.signal?.aborted ||
			page !== window.location.href
		)
			return response;
		return await fetch(url, init);
	} finally {
		prompting = false;
	}
}

export async function downloadStaffFile(url: string, filename: string) {
	const response = await staffFetch(url, {
		credentials: "include",
		method: "GET",
	});
	await ensureOk(response);
	const objectUrl = URL.createObjectURL(await response.blob());
	const anchor = document.createElement("a");
	try {
		anchor.href = objectUrl;
		anchor.download = filename;
		document.body.appendChild(anchor);
		anchor.click();
	} finally {
		anchor.remove();
		URL.revokeObjectURL(objectUrl);
	}
}
