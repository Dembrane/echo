export type FeatureGroup =
  | "chat"
  | "assistant"
  | "reports"
  | "map"
  | "analysis"
  | "canvas"
  | "portal"
  | "recording"
  | "voice"
  | "setup"
  | "samples"
  | "other";

export interface FeatureRule {
  /** Regex source, stored as text in Postgres. */
  readonly pattern: string;
  readonly group: FeatureGroup;
  readonly label: string;
}

export const FEATURE_GROUP_LABELS: Readonly<Record<FeatureGroup, string>> = {
  analysis: "Analysis",
  assistant: "Assistant",
  canvas: "Canvas",
  chat: "Chat",
  map: "Map",
  other: "Other",
  portal: "Portal",
  recording: "Recording",
  reports: "Reports",
  samples: "Samples and demos",
  setup: "Project setup",
  voice: "Voice input",
};

export const UNLABELLED = "Unlabelled";

// Route operations are "METHOD /route"; jobs and workflows use their name. First match wins.
const COMPILED: readonly (Omit<FeatureRule, "pattern"> & { re: RegExp })[] = [
  { re: /^POST \/api\/chats\/:chat_id$/, group: "chat", label: "Replies" },
  {
    re: /^\w+ \/api\/chats\/:chat_id\/suggestions$/,
    group: "chat",
    label: "Suggestions",
  },
  {
    re: /^\w+ \/api\/(chats|v2\/bff\/(chats|chat-messages))(\/|$)/,
    group: "chat",
    label: "Chat",
  },
  { re: /^agentic\.turn(\.|$)/, group: "assistant", label: "Assistant turns" },
  { re: /^POST \/api\/agentic\/runs$/, group: "assistant", label: "New runs" },
  {
    re: /^POST \/api\/agentic\/runs\/:run_id\/messages$/,
    group: "assistant",
    label: "Follow-up messages",
  },
  {
    re: /^(agentic\.|\w+ \/api\/agentic\/)/,
    group: "assistant",
    label: "Assistant",
  },
  { re: /^reports\.generate$/, group: "reports", label: "Report generation" },
  {
    re: /^(reports\.|\w+ \/api\/(projects\/:project_id\/(reports|create-report)|v2\/bff\/reports))/,
    group: "reports",
    label: "Reports",
  },
  { re: /^map\.group$/, group: "map", label: "Groups" },
  { re: /^map\.fact_check$/, group: "map", label: "Fact checks" },
  { re: /^(map\.|\w+ \/api\/v2\/bff\/map(\/|$))/, group: "map", label: "Map" },
  {
    re: /^popcorn\.tick\.translation$/,
    group: "analysis",
    label: "Popcorn translation",
  },
  { re: /^popcorn\.tick\./, group: "analysis", label: "Popcorn ticks" },
  {
    re: /^(popcorn\.|\w+ \/api\/v2\/(bff\/)?popcorn(\/|$))/,
    group: "analysis",
    label: "Popcorn",
  },
  { re: /^analysis\.run$/, group: "analysis", label: "Analysis runs" },
  {
    re: /^(analysis\.|\w+ \/api\/v2\/bff\/analysis(\/|$))/,
    group: "analysis",
    label: "Analysis",
  },
  { re: /^canvas\.tick$/, group: "canvas", label: "Canvas ticks" },
  {
    re: /^(canvas\.|\w+ \/api\/v2\/bff\/canvases(\/|$))/,
    group: "canvas",
    label: "Canvas",
  },
  { re: /^(verify(\.|$)|\w+ \/api\/verify\/)/, group: "portal", label: "Verify" },
  {
    re: /^POST \/api\/conversations\/:conversation_id\/get-reply$/,
    group: "portal",
    label: "Explore",
  },
  {
    re: /^POST \/api\/v2\/projects\/:project_id\/portal-editor\/try$/,
    group: "portal",
    label: "Try it in the portal editor",
  },
  { re: /^conversations\.chunk$/, group: "recording", label: "Transcription" },
  { re: /^conversations\.finish$/, group: "recording", label: "Finishing" },
  {
    re: /^conversations\.finalize$/,
    group: "recording",
    label: "Finalize and summary",
  },
  {
    re: /^conversations\.final-transcript$/,
    group: "recording",
    label: "Final transcript",
  },
  {
    re: /^(conversations\.summarize|POST \/api\/conversations\/:conversation_id\/summarize)$/,
    group: "recording",
    label: "Conversation summaries",
  },
  {
    re: /^POST \/api\/conversations\/:conversation_id\/generate-title$/,
    group: "recording",
    label: "Titles and tags",
  },
  {
    re: /^POST \/api\/conversations\/:conversation_id\/retranscribe$/,
    group: "recording",
    label: "Retranscribe",
  },
  {
    re: /^(conversations\.|\w+ \/api\/(conversations|participant)\/)/,
    group: "recording",
    label: "Recording",
  },
  {
    re: /^POST \/api\/stateless\/transcribe$/,
    group: "voice",
    label: "Voice input",
  },
  {
    re: /^POST \/api\/v2\/workspaces\/:workspace_id\/project-setup\/suggestions$/,
    group: "setup",
    label: "Suggestions",
  },
  {
    re: /^POST \/api\/v2\/workspaces\/:workspace_id\/project-setup\/digest$/,
    group: "setup",
    label: "Digest",
  },
  { re: /^accounts\.demo-build$/, group: "samples", label: "Demo builds" },
  { re: /^samples\./, group: "samples", label: "Sample projects" },
];

export const FEATURE_RULES: readonly FeatureRule[] = COMPILED.map(({ re, group, label }) => ({
  pattern: re.source,
  group,
  label,
}));

/** The feature group and plain name of a recorded operation; unknown ones keep their raw key. */
export function classifyOperation(operation: string | null): {
  group: FeatureGroup;
  group_label: string;
  label: string;
} {
  const op = operation ?? "";
  for (const rule of COMPILED)
    if (rule.re.test(op))
      return {
        group: rule.group,
        group_label: FEATURE_GROUP_LABELS[rule.group],
        label: rule.label,
      };
  return { group: "other", group_label: FEATURE_GROUP_LABELS.other, label: op || UNLABELLED };
}
