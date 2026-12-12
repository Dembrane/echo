import { API_BASE_URL } from "@/config";
import { ensureOk } from "@/lib/errors/read";

let prompting = false;

function canConfirm(url: string, method?: string) {
	const api = `${API_BASE_URL}/v2/`;
	if (!url.startsWith(api)) return false;
	const path = url.slice(api.length);
	if (path.startsWith("admin/")) return true;
	// These customer endpoints can also be used with a staff grant. A normal
	// customer refusal must never bring up a staff authenticator prompt.
	if (method === "PATCH")
		return /^workspaces\/[a-f0-9-]{36}\/tier$/i.test(path);
	if (method === "PUT")
		return /^billing-accounts\/[a-f0-9-]{36}\/billing-details$/i.test(path);
	if (method !== "POST") return false;
	if (path === "workspaces") return true;
	return (
		/^orgs\/[a-f0-9-]{36}\/data-room\/share-links$/i.test(path) ||
		/^billing-accounts\/[a-f0-9-]{36}\/(?:cancel|resume|retry-charge|checkout|payment-method\/checkout|sync(?:\?flow=(?:checkout|method))?)$/i.test(
			path,
		)
	);
}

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
		!canConfirm(url, init.method) ||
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
