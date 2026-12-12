import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useAuthenticated } from "@/components/auth/hooks";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { saveReceiptHandoff, takeReceiptRedirect } from "@/lib/receiptHandoff";

/**
 * /start/receipt?p=<projectId>&k=<share token>: the portal's "Start a dembrane project"
 * button lands here. Stores the receipt handoff, then replaces this address (and its token)
 * at once: signed in goes to Create project, signed out to /register, a bad link to /.
 */
export const StartFromReceiptRoute = () => {
	const [params] = useSearchParams();
	const navigate = useI18nNavigate();
	const [saved] = useState(() =>
		saveReceiptHandoff(params.get("p") ?? "", params.get("k") ?? ""),
	);
	const { isAuthenticated, loading } = useAuthenticated(false, saved);

	useEffect(() => {
		if (!saved) {
			navigate("/", { replace: true });
			return;
		}
		if (loading) return;
		if (isAuthenticated) {
			// This visit uses the redirect, so a later sign-in is not steered again.
			takeReceiptRedirect();
			navigate("/projects/new", { replace: true });
		} else {
			navigate("/register", { replace: true });
		}
	}, [saved, loading, isAuthenticated, navigate]);

	return <BeautifulLoading />;
};
