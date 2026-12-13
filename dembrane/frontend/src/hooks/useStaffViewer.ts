import { modals } from "@mantine/modals";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useState } from "react";
import { useV2Me } from "@/hooks/useV2Me";
import { watchStaffActivity } from "./staffActivity";

/** Each staff surface uses the same server identity and grant set. A client may
 * outlive a route, or a sign-in. Never render its old records for a new viewer. */
const lastViewer = new WeakMap<QueryClient, string | null>();
function isStaffRecord(key: readonly unknown[]) {
	const [root, group] = key;
	return (
		root === "staff" ||
		root === "admin" ||
		(root === "v2" &&
			(group === "admin" ||
				group === "notifications" ||
				(group === "ai-providers" && key[2] === "staff"))) ||
		(root === "support" && group === "staff") ||
		(root === "feedback" && group === "responses" && key[2] === "admin") ||
		(root === "accounts" &&
			(group === "staff" ||
				group === "demo" ||
				group === "demos" ||
				group === "data-room" ||
				group === "shared-room" ||
				group === "fields" ||
				(group === "doc" && key[4] === "staff")))
	);
}

export function useStaffViewer() {
	const qc = useQueryClient();
	const session = useV2Me({ staffPage: true });
	const me = session.data;
	const signature =
		!session.isError && me?.is_staff === true
			? JSON.stringify([
					me.directus_user_id,
					me.staff_policies,
					me.staff_read_only,
				])
			: null;
	const viewerId = me?.directus_user_id;
	const deadline = me?.staffIdleDeadline;
	useLayoutEffect(() => {
		if (signature && viewerId && deadline !== undefined)
			return watchStaffActivity(qc, viewerId, deadline);
	}, [qc, signature, viewerId, deadline]);
	const [current, setCurrent] = useState(() => lastViewer.get(qc));
	const loading = session.isLoading || session.isFetchedAfterMount === false;
	useLayoutEffect(() => {
		if (loading) return;
		if (lastViewer.get(qc) !== signature) {
			if (lastViewer.get(qc)) modals.closeAll();
			qc.removeQueries({ predicate: (q) => isStaffRecord(q.queryKey) });
			lastViewer.set(qc, signature);
		}
		setCurrent(signature);
	}, [qc, signature, loading]);
	const pending = loading || current !== signature;
	return {
		access: signature,
		data: pending || session.isError ? undefined : me,
		isError: session.isError,
		isLoading: pending,
	};
}
