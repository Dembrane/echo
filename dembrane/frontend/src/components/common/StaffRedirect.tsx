import { useEffect } from "react";
import { Navigate, useLocation } from "react-router";
import { STAFF_ORIGIN } from "@/config";
import { useV2Me } from "@/hooks/useV2Me";
import { staffLink } from "@/lib/staffLink";
import { BeautifulLoading } from "./BeautifulLoading";

export function StaffRedirect() {
	const { pathname } = useLocation();
	const { data: me, isPending } = useV2Me({});
	const destination =
		STAFF_ORIGIN !== window.location.origin
			? staffLink(STAFF_ORIGIN, me?.can_open_staff === true, pathname)
			: null;
	useEffect(() => {
		if (destination) window.location.replace(destination);
	}, [destination]);
	return isPending || destination ? (
		<BeautifulLoading />
	) : (
		<Navigate to="/" replace />
	);
}
