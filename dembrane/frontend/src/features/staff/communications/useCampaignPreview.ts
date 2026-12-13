import { useCallback, useEffect, useRef, useState } from "react";
import { readApiError } from "@/lib/errors/read";

// Keep previews and sampled addresses in the open form. Changing the campaign,
// locale or audience invalidates the displayed result and any late response.
export function useCampaignPreview<T>(
	load: (() => Promise<T>) | null,
	automatic = true,
) {
	const [result, setResult] = useState<{
		load: () => Promise<T>;
		data?: T;
		error?: boolean;
		invalidView?: boolean;
		pending?: boolean;
	}>();
	const request = useRef(0);

	const run = useCallback(async (getPreview: () => Promise<T>) => {
		const token = ++request.current;
		setResult({ load: getPreview, pending: true });
		try {
			const data = await getPreview();
			if (token === request.current) setResult({ data, load: getPreview });
		} catch (error) {
			if (token === request.current)
				setResult({
					error: true,
					invalidView: readApiError(error).fields.some(
						(problem) => problem.field === "savedViewId",
					),
					load: getPreview,
				});
		}
	}, []);

	useEffect(() => {
		if (!load || !automatic) return;
		const token = ++request.current;
		const timer = setTimeout(() => {
			if (request.current === token) void run(load);
		}, 400);
		return () => {
			++request.current;
			clearTimeout(timer);
		};
	}, [load, run, automatic]);
	const current = load && result?.load === load ? result : null;
	return {
		data: current?.data,
		error: current?.error,
		invalidView: current?.invalidView,
		pending: current?.pending,
		refresh: () => {
			if (load) void run(load);
		},
	};
}
