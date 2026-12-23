import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Skeleton, Text, Title } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { CheckCircleIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Navigate, useLocation, useParams } from "react-router";
import { LogoDembrane } from "@/components/common/Logo";
import { Section } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import securityClasses from "@/components/security/Security.module.css";
import { errorCode } from "@/lib/errors/read";
import { formatTimestamp } from "@/lib/formatDate";
import { readStoredLanguage } from "@/lib/language";
import { localeForLanguage } from "@/lib/locale";
import { CopyField } from "../CopyField";
import { useSignInCatalog } from "../i18n";
import { AppFields } from "./AppFields";
import classes from "./LinkPage.module.css";
import setupClasses from "./Setup.module.css";
import { type SetupLinkPage, useSetupLink, useUseSetupLink } from "./useSetup";

const Part = ({
	number,
	title,
	children,
}: {
	number: number;
	title: ReactNode;
	children: ReactNode;
}) => (
	<Section
		className={setupClasses.step}
		head={
			<div className={setupClasses.titleLine}>
				<Title order={2} size="h3" aria-hidden className={setupClasses.number}>
					{number}
				</Title>
				<Title order={2} size="h3">
					{title}
				</Title>
			</div>
		}
	>
		{children}
	</Section>
);

/** Used, expired, revoked or never made: one page for all of them. */
const Closed = ({ name }: { name: string | null }) => (
	<div className={classes.end} data-testid="sso-link-closed">
		<Title order={1} size="h2">
			<Trans>This setup link no longer works</Trans>
		</Title>
		{name && (
			<Text size="sm">
				<Trans>Ask {name} for a new one.</Trans>
			</Text>
		)}
	</div>
);

const Open = ({
	token,
	page,
	onStale,
}: {
	token: string;
	page: Extract<SetupLinkPage, { state: "open" }>;
	onStale: () => void;
}) => {
	const save = useUseSetupLink(token);
	const name = page.name ?? "";
	const org = page.organisation ?? "";
	const date = formatTimestamp(page.expires_at, "short");

	if (save.isSuccess)
		return (
			<div className={classes.end} data-testid="sso-link-saved">
				<CheckCircleIcon size={24} />
				<Title order={1} size="h2">
					<Trans>The app details are saved</Trans>
				</Title>
			</div>
		);
	if (errorCode(save.error) === "sso.setup_link_closed")
		return <Closed name={page.name} />;

	return (
		<>
			<div className={classes.intro}>
				<Title order={1} size="h2">
					<Trans>Connect dembrane to Microsoft Entra</Trans>
				</Title>
				<Text size="sm" mt={12}>
					<Trans>
						{name} asks you to register an app for dembrane, so people at {org}{" "}
						can log in with Microsoft.
					</Trans>
				</Text>
				<Text size="sm" c="dimmed" mt={8}>
					<Trans>This link works until {date}.</Trans>
				</Text>
			</div>

			<Part number={1} title={<Trans>Register the app</Trans>}>
				<ol className={classes.steps}>
					<li>
						<Trans>
							In the Microsoft Entra admin center, open “App registrations” and
							choose “New registration”.
						</Trans>
					</li>
					<li>
						<Trans>
							Name it “dembrane”. Under “Supported account types”, choose
							“Accounts in this organizational directory only”.
						</Trans>
					</li>
					<li>
						<Trans>
							Under “Redirect URI”, choose the platform “Web”, paste this
							address and choose “Register”.
						</Trans>
						<div className={classes.value}>
							<CopyField label={t`Redirect URI`} value={page.redirect_uri} />
						</div>
					</li>
					<li>
						<Trans>
							On “Overview”, check that the “Directory (tenant) ID” matches this
							one. If it does not, ask {name} before you go on.
						</Trans>
						<div className={classes.value}>
							<CopyField
								label={t`Directory (tenant) ID`}
								value={page.tenant_id}
							/>
						</div>
					</li>
				</ol>
			</Part>

			<Part number={2} title={<Trans>Add the secret and permissions</Trans>}>
				<ol className={classes.steps} start={5}>
					<li>
						<Trans>
							Open “Certificates & secrets”, choose “New client secret” and copy
							its “Value” straight away. Microsoft shows it once.
						</Trans>
					</li>
					<li>
						<Trans>
							Open “Token configuration”, choose “Add optional claim”, token
							type “ID”, and add email and auth_time.
						</Trans>
					</li>
					<li>
						<Trans>
							Open “API permissions”. Remove User.Read, add the delegated
							permissions openid, profile and email, and grant admin consent.
						</Trans>
					</li>
				</ol>
			</Part>

			<Part number={3} title={<Trans>Enter the details</Trans>}>
				<AppFields
					wrongTenant={(tenant) => (
						<Trans>
							This app is not in tenant {tenant}. Register it there, or ask{" "}
							{name} to change the tenant.
						</Trans>
					)}
					error={save.error}
					saving={save.isPending}
					onChange={() => save.reset()}
					onSave={(app) =>
						save.mutate(app, {
							// The tenant may have changed since the page was opened.
							onError: (error) => {
								if (errorCode(error) === "sso.app_not_in_tenant") onStale();
							},
						})
					}
				/>
			</Part>
		</>
	);
};

const Page = ({ token }: { token: string }) => {
	const query = useSetupLink(token);
	const page = query.data;
	useDocumentTitle(`${t`Connect dembrane to Microsoft Entra`} | dembrane`);
	return (
		<>
			<header className={classes.bar}>
				<LogoDembrane alwaysDembrane />
			</header>
			<main className={`${securityClasses.page} ${classes.main}`}>
				<div className={classes.area}>
					{query.isLoading && <Skeleton height={160} maw={560} />}
					{query.error && (
						<ErrorNotice error={query.error} onRetry={() => query.refetch()} />
					)}
					{page?.state === "closed" && <Closed name={page.name} />}
					{page?.state === "open" && (
						<Open token={token} page={page} onStale={() => query.refetch()} />
					)}
				</div>
			</main>
		</>
	);
};

/**
 * The page a setup link opens, for an Entra admin who may have no dembrane account. It shows
 * who asks, for which organisation, and what to do in Microsoft.
 */
export const SetupLinkRoute = () => {
	const { language } = useParams();
	// The token is in the fragment, which the browser sends to no server; the page posts it.
	const { hash } = useLocation();
	const token = hash.slice(1);
	const ready = useSignInCatalog();
	// A link carries no language, so the visitor gets their browser's.
	if (!language) {
		const own =
			readStoredLanguage() ??
			localeForLanguage(navigator.language.split("-")[0]);
		return <Navigate to={{ hash, pathname: `/${own}/setup` }} replace />;
	}
	if (!ready) return <Skeleton height={160} maw={560} m="xl" />;
	// Keyed: another link pasted over this one starts its own page.
	return <Page key={token} token={token} />;
};
