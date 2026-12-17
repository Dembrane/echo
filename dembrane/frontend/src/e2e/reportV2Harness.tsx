import "@mantine/core/styles.css";
import "@/index.css";

import { MantineProvider } from "@mantine/core";
import { IconContext } from "@phosphor-icons/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { I18nProvider } from "@/components/layout/I18nProvider";
import {
	ENTITY_MODES,
	type ViewSpec,
} from "@/features/report-v2/contract/contract.gen";
import { ReportV2Route } from "@/features/report-v2/routes/ReportV2Route";
import type { AnyArtifact, EntityMode } from "@/features/report-v2/types";
import { ReportV2 } from "@/features/report-v2/ui/ReportV2";
import { storeLanguage } from "@/lib/language";
import { cssVariablesResolver, theme } from "@/theme";

// Report v2 outside the app shell, with no backend and no login, for screenshots and for
// clicking through with HMR: http://localhost:5174/e2e/report-v2-harness.html under
// `pnpm participant:dev`. ?data= (alias ?fixture=) picks the fixture (front-door, large, multi, tiny),
// ?view= the reader (host, public) or editor with mocked API responses, ?ai=off drops explored views, their measures and chapters,
// and all generated text, ?layout= any view id, ?chapter= a chapter index, ?mode= the building
// block, ?lang= the language; #node=<code> opens a node.
const params = new URLSearchParams(window.location.search);
const data = params.get("data") ?? params.get("fixture") ?? "front-door";
const view = params.get("view") === "public" ? "public" : "host";
const ai = params.get("ai") === "off" ? "off" : "on";
const rawMode = params.get("mode");
const rawLayout = params.get("layout");
const rawChapter = params.get("chapter");
const lang = params.get("lang");

if (lang) {
	storeLanguage(lang);
}

const initialEntityMode: EntityMode | undefined =
	rawMode && (ENTITY_MODES as readonly string[]).includes(rawMode)
		? (rawMode as EntityMode)
		: undefined;

const initialViewId = rawLayout?.trim() ? rawLayout.trim() : undefined;

const parsedChapter =
	rawChapter !== null && /^\d+$/.test(rawChapter.trim())
		? Number(rawChapter.trim())
		: undefined;

type FixtureModule = Record<string, AnyArtifact>;
const fixtures = import.meta.glob<FixtureModule>(
	"../features/report-v2/contract/*.gen.ts",
);

function collectMeasureIds(views: readonly ViewSpec[]): Set<string> {
	const ids = new Set<string>();
	for (const v of views) {
		if (v.type === "triangle") {
			ids.add(v.measureId);
		} else if (v.type === "grid") {
			for (const dim of [v.x, v.y]) {
				if (!dim) continue;
				if (dim.kind === "score") ids.add(dim.measureId);
				if (dim.kind === "group" && dim.by === "category" && dim.measureId) {
					ids.add(dim.measureId);
				}
			}
		}
	}
	return ids;
}

function stripAi(artifact: AnyArtifact): AnyArtifact {
	const views = artifact.views.filter((v) => v.origin !== "explored");
	const allowedViews = new Set(views.map((v) => v.id));
	const keptMeasureIds = collectMeasureIds(views);
	const measures = artifact.measures.filter((m) => keptMeasureIds.has(m.id));

	const chapters = artifact.chapters
		.filter(
			(ch) =>
				allowedViews.has(ch.viewId) &&
				ch.template !== "bridge" &&
				ch.template !== "spotlight",
		)
		.map((ch) => {
			const stageColorBy =
				ch.stage.colorBy.startsWith("category:") &&
				!keptMeasureIds.has(ch.stage.colorBy.slice("category:".length))
					? "theme"
					: ch.stage.colorBy;
			const stageBuckets = ch.stage.filter.buckets?.filter((b) =>
				keptMeasureIds.has(b.measureId),
			);
			return {
				...ch,
				author: "template" as const,
				body: null,
				sourceConversationIds: [],
				sourcePopcornIds: [],
				stage: {
					...ch.stage,
					colorBy: stageColorBy,
					filter: {
						...ch.stage.filter,
						...(stageBuckets ? { buckets: stageBuckets } : {}),
					},
				},
				title: null,
			};
		});

	return {
		...artifact,
		chapters,
		kindSummaries: [],
		measures,
		meta: {
			...artifact.meta,
			ai: { story: false, themes: false, views: false },
			vectorSource: "lexical",
		},
		themes: artifact.themes.map((th) => ({
			...th,
			author: th.author === "ai" ? ("template" as const) : th.author,
			lead: null,
			position: undefined,
			sourceConversationIds: [],
			sourcePopcornIds: [],
			synthesis: null,
		})),
		views,
	};
}

async function loadArtifact(): Promise<AnyArtifact> {
	for (const name of [data, "tiny"]) {
		const load = fixtures[`../features/report-v2/contract/${name}.gen.ts`];
		if (!load) continue;
		const mod = await load();
		const key = `${name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}${view === "public" ? "PublicArtifact" : "Artifact"}`;
		const artifact = mod[key];
		if (artifact) {
			return ai === "off" ? stripAi(artifact) : artifact;
		}
	}
	throw new Error(`No fixture for ${data}`);
}

const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: false } },
});

function renderTranscriptStub(conversationDbId: string) {
	return (
		<p>
			The transcript for conversation {conversationDbId} loads from the server
			in the dashboard.
		</p>
	);
}

const editor =
	params.get("view") === "editor"
		? createMemoryRouter(
				[
					{
						element: <ReportV2Route />,
						path: "/:language/projects/:projectId/report-v2",
					},
				],
				{ initialEntries: ["/en-US/projects/p1/report-v2"] },
			)
		: null;

(editor ? Promise.resolve(null) : loadArtifact()).then((artifact) => {
	createRoot(document.getElementById("root") as HTMLElement).render(
		<QueryClientProvider client={queryClient}>
			<MantineProvider
				cssVariablesResolver={cssVariablesResolver}
				theme={theme}
			>
				<IconContext.Provider value={{ weight: "light" }}>
					<I18nProvider>
						{editor ? (
							<RouterProvider router={editor} />
						) : (
							artifact && (
								<ReportV2
									artifact={artifact}
									initialChapter={parsedChapter}
									initialEntityMode={initialEntityMode}
									initialViewId={initialViewId}
									portalHref={view === "public" ? "#add-your-voice" : null}
									renderTranscript={
										view === "host" ? renderTranscriptStub : undefined
									}
									reportKey="harness"
								/>
							)
						)}
					</I18nProvider>
				</IconContext.Provider>
			</MantineProvider>
		</QueryClientProvider>,
	);
});
