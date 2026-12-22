import { t } from "@lingui/core/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	type ComponentProps,
	type PropsWithChildren,
	useEffect,
	useState,
} from "react";
import { useLocation } from "react-router";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { useWorkspace } from "@/hooks/useWorkspace";
import { signOut } from "@/lib/auth";
import { stripLanguagePrefix } from "@/lib/language";
import { onTwoStepRefusal } from "@/lib/twoStepRefused";
import {
	skipTwoStep,
	type TwoStepOrg,
	twoStepKey,
	useTwoStepStatus,
} from "./api";
import { CodesDue } from "./CodesDue";
import { useTwoStepCatalog } from "./i18n";
import { TwoStepScreen } from "./TwoStepScreen";

/** The person's own pages, which stay open whatever their organisations require. */
const OWN_PAGES = /^\/(settings|support|invites)(\/|$)/;
/** Set once the person chose to work elsewhere, so the home list lets them. */
const ELSEWHERE_KEY = "dembrane.two-step.elsewhere";

function readElsewhere(): boolean {
	try {
		return sessionStorage.getItem(ELSEWHERE_KEY) === "1";
	} catch {
		return false;
	}
}

/** The screen with its words, which load only for someone who is asked. */
const Asked = (props: ComponentProps<typeof TwoStepScreen>) =>
	useTwoStepCatalog() ? <TwoStepScreen {...props} /> : null;

/**
 * Asks for two-step before an organisation that requires it opens. The server holds the
 * data back whatever this shows.
 */
export const TwoStepGate = ({ children }: PropsWithChildren) => {
	const status = useTwoStepStatus();
	const { data: me } = useV2Me();
	const { workspaces } = useWorkspace();
	const { pathname } = useLocation();
	const navigate = useI18nNavigate();
	const queryClient = useQueryClient();
	// Held open while a setup is under way, until the recovery codes have been kept.
	const [settingUp, setSettingUp] = useState<TwoStepOrg[] | null>(null);
	const [refused, setRefused] = useState<string | null>(null);
	const [elsewhere, setElsewhere] = useState(readElsewhere);
	const workElsewhere = () => {
		sessionStorage.setItem(ELSEWHERE_KEY, "1");
		setElsewhere(true);
	};
	const skip = useMutation({
		meta: { errorToast: false },
		mutationFn: skipTwoStep,
		onSuccess: (next) => {
			// Someone who skips has chosen to carry on, though one may still be closed.
			if (next.orgs.some((o) => o.state === "setup")) workElsewhere();
			queryClient.setQueryData(twoStepKey, next);
			void queryClient.invalidateQueries();
		},
	});

	const { refetch } = status;
	useEffect(
		() =>
			onTwoStepRefusal((orgId) => {
				setRefused(orgId);
				void refetch();
			}),
		[refetch],
	);

	const path = stripLanguagePrefix(pathname);
	const [, area, id] = path.split("/");
	const current =
		area === "o" && id
			? id
			: area === "w" && id
				? (workspaces.find((w) => w.id === id)?.org_id ??
					status.data?.orgs.find((o) => o.workspace_ids?.includes(id))
						?.org_id ??
					null)
				: null;
	const neutral = area !== "o" && area !== "w" ? true : !id;

	const known = status.data?.orgs ?? [];
	let waiting = known.filter((o) => o.state === "setup" || o.state === "code");
	// Staff reach organisations they are not listed in, under the same requirement.
	if (
		refused &&
		status.data &&
		me?.is_staff &&
		!known.some((o) => o.org_id === refused)
	)
		waiting = [
			...waiting,
			{
				name: "",
				org_id: refused,
				provider: null,
				skips_allowed: 0,
				skips_left: 0,
				state: status.data.account_set_up ? "code" : "setup",
			},
		];
	const here = current ? waiting.filter((o) => o.org_id === current) : [];
	const asked = here.length ? here : neutral && !elsewhere ? waiting : [];
	const shown = settingUp ?? (OWN_PAGES.test(path) ? [] : asked);

	if (!status.data || shown.length === 0)
		return (
			<>
				{children}
				{status.data?.codes_due && (
					<CodesDue hasPassword={status.data.has_password} />
				)}
			</>
		);

	const done = async () => {
		setSettingUp(null);
		setRefused(null);
		await queryClient.invalidateQueries();
	};

	return (
		<Asked
			waiting={shown}
			others={(me?.orgs ?? []).filter(
				(o) => !waiting.some((w) => w.org_id === o.id),
			)}
			hasPassword={status.data.has_password}
			onDone={done}
			onStarted={() => setSettingUp(shown)}
			onSkip={() => skip.mutate()}
			skipping={skip.isPending}
			error={skip.isError ? t`Something went wrong` : null}
			onOpen={(to) => {
				workElsewhere();
				setSettingUp(null);
				navigate(to);
			}}
			onLogOut={() => {
				sessionStorage.removeItem(ELSEWHERE_KEY);
				void signOut()
					.catch(() => {})
					.then(() => window.location.assign("/login"));
			}}
		/>
	);
};
