---
title: Chat and the assistant
description: How plain chat and the assistant work in code. The chats and agentic packages, where a reply and a turn run, the assistant's tools and limits, and the files to read.
audience: developer-internal
generated_by: docs generator
---

# Chat and the assistant

"Ask" in the dashboard has two code paths. Plain chat is the `chats` namespace: the API streams a reply over the full transcripts of the conversations a host attached. The assistant is the `agentic` namespace: a tool-using loop that runs inside the worker as a package. There is no separate agent service.

For what a host sees, read [chat and Ask](../../features/chat-and-ask.md).

Hosts in the [private Map pilot](./private-map-release.md) can keep Ask open beside a project page. “Ask about this” stages a question and lists the source conversations. On Send, the API resolves the selected points or citations again, checks project access and attaches the conversations to the chat. The model can use the full transcripts of attached conversations.

The shortcuts can open Popcorn, a stakeholder heatmap or a saved view without creating a chat. “Help me with my session” uses the Host guide or counts from `GET /api/v2/bff/conversations/monitor/summary`. These actions make no model request.

## The two paths

| | Plain chat | The assistant |
|---|---|---|
| Name in the dashboard | "Specific Details" | "Agentic" (Beta) |
| `project_chat.chat_mode` | `deep_dive` | `agentic` |
| Package | `packages/chats` | `packages/agentic` |
| Where the model runs | In the API, inside the request | In the worker, as a durable workflow |
| What the model reads | The full transcripts of the attached conversations | What it fetches with tools |
| State | `project_chat`, `project_chat_message` | The chat tables, plus `project_agentic_run` and `project_agentic_run_event` |
| Survives a closed page | No. The open page saves the reply when it finishes. | Yes. The turn runs on the server. |

A third mode, `overview`, is still stored on older chats. Those chats still open, and nothing creates a new one. A chat's mode is set once and cannot be changed. New chats start as "Specific Details", and a host opts in to the assistant from the Ask screen.

Both paths need the `chat:use` policy on the project. See [roles and policies in code](./roles-and-policies.md). On the free tier both check the account's AI budget before the turn (`requireAiBudget`), and the assistant checks it again before every step. The first step skips the check only when the host's message was admitted less than 30 seconds before, so a run started long after it was created is checked before any model call. There is no chat or turn count; a sample project keeps its 10-turn cap. See [the free tier in code](./free-tier.md).

## Plain chat

- The reply is `POST /api/chats/:chat_id`, in `packages/chats/src/reply.ts`. It streams text. An `agentic` chat is refused there.
- The model receives the full transcripts of the attached conversations, their approved verification artefacts, and the project's name, language, context and key terms. There is no retrieval step and no automatic selection of conversations.
- The context budget is 80% of 1,048,576 tokens, shared by all attached conversations (`MAX_CHAT_CONTEXT_LENGTH` in `packages/chats/src/tokens.ts`). A conversation that does not fit is skipped.
- The host's message is stored first and removed again when the reply fails. The reply itself is written by the dashboard through the chat BFF (`/api/v2/bff/chat-messages`) when the stream ends.
- Replies run on the `multi_modal_pro` model group. Chat titles and follow-up suggestions run on `text_fast` (with thinking off for titles).
- One reply may take 300 seconds.
- The free tier gate is `freeChats` in `packages/chats/src/free.ts`: the AI budget check (samples skip it) and the sample project cap from `packages/chats/src/tiers.ts` (`FREE_TIER_MAX_SAMPLE_USER_TURNS`). A failed reply removes the stored message (`undoTurn`).

## The assistant

### How a turn runs

1. The dashboard creates a run with `POST /api/agentic/runs`, or adds a message with `POST /api/agentic/runs/:run_id/messages`. These routes only write the host's side.
2. The dashboard opens `POST /api/agentic/runs/:run_id/stream`. For a queued run that enqueues the `agentic.turn` job. At most one job per run and turn is queued or running, so two tabs or a reconnect start the turn once.
3. The worker turns the job into a durable workflow. Each model step is checkpointed, so a turn whose worker dies is resumed elsewhere at its first unfinished step.
4. The turn appends events to `project_agentic_run_event` and publishes them. The stream route reads them back as server-sent events, so a page that reconnects continues from its last sequence number.
5. `POST /api/agentic/runs/:run_id/stop` stops a run.

Only the person who started a run may follow, continue or stop it.

When a run ends and nobody has the chat open, the person who asked gets an in-app notification.

### The loop

- The agent is built on the AI SDK's `streamText`, in `packages/agentic/src/agent/agent.ts`.
- It runs on the model group named by `AGENTIC_MODEL_GROUP`, which defaults to `multi_modal_pro`.
- One turn may run 600 seconds (`AGENTIC_RUN_TIMEOUT_SECONDS`). A worker runs 8 turns at once (`AGENTIC_TURN_CONCURRENCY`). The `agentic.stuck-runs` schedule monitors stuck runs and releases them when `RELEASE_STUCK_AGENT_RUNS` is enabled.
- Safety caps: 150 tool calls per turn and 1,500 per run. The plan and progress tools do not count. The agent's own repetition guard normally ends a runaway turn first.
- Each step resends the turn so far. The assistant condenses results of 4,000 characters or more from before the latest lookup to a line with the tool, arguments, participant and result size. Planning and progress updates do not count as lookups. Snippets retain the quotes. The assistant can reread each condensed result twice per turn. The dashboard replays the full stored results.
- After a lookup, a request estimated to exceed `AGENTIC_READING_BUDGET_TOKENS` (60,000 by default) must answer from the material already available. That call receives no tools. Set the limit to `0` to disable it.
- On supported accounts, `AGENTIC_LOOKUP_MODEL` (default `deepseek-v4.1-flash-1017`) can choose tools for the first ten steps up to 30,000 input tokens per request. Set it to `off` to use the account’s main model throughout. That model handles larger and later requests and writes the answer. If the lookup model starts answering, its draft is discarded and the step runs again on the main model. A failed lookup falls back to the model group.
- Selected conversations are a focus, not a preload. The assistant reads what it needs with tools, so the context budget of plain chat does not apply.
- The first message of a run carries the project name, the workspace's "Assistant context", the project context and the project goal.

### The tools

The standard set has 46 tools, or 37 with canvases off. See
`packages/agentic/src/agent/tools.ts`. Invited Map projects with Report map
enabled have two additional tools. Each call checks chat and project access,
including permission to generate reports.

| Group | Examples | What they do |
|---|---|---|
| Conversations | `listProjectConversations`, `findConversationsByKeywords`, `listConversationFullTranscript`, `grepConversationSnippets`, `getLiveConversationStatus` | List, search and read conversations, summaries and transcripts. Check live recordings. |
| Documentation and skills | `listDocs`, `readDoc`, `grepDocs`, `readSkill` | Read the product documentation and the assistant's own skill files. |
| Project | `getProjectSettings`, `getProjectTags`, `getPortalLink`, `listReports`, `readReport`, `readGoal`, `readChat` | Read settings, tags, the portal link, reports, the project goal and earlier chats. |
| Map | `readMap`, `proposeReport` | Read up to 20 approved points at a time in the focused conversations or the whole project. Propose editable views using the current source versions. The host chooses whether to save, create a draft or publish. |
| Proposals | `proposeProjectUpdate`, `proposeTagsUpdate`, `proposeCustomVerificationTopic`, `proposeGoal`, `navigateTo` | Show a card the host accepts or dismisses. `navigateTo` shows a shortcut to a page. |
| Progress | `ack`, `updatePlan`, `sendProgressUpdate` | The plan and the progress messages. A plan has at most six steps. |
| Memory | `readMemory`, `remember`, `amendMemory`, `forgetMemory` | Read and keep notes across chats. |
| dembrane team | `reachOutToDembraneSupport`, `noteInsight` | Opens a support ticket and returns its link (`/support/<id>`), or drafts a note for the dembrane team. |
| Canvas | `proposeCanvas`, `editCanvas`, `pauseCanvasLoop` | Propose, read and change canvases. Only when canvases are on for the project. |

Rules that hold for every tool:

- A tool acts with the rights of the person chatting. `packages/agentic/src/agent/data.ts` runs the same service operation as the matching `/api/agentic` route, in process, with the caller's identity.
- Project settings, tags, verification prompts, the project goal and a new canvas change only through a card the host accepts. Accepting a settings card needs `project:update`.
- Applied without a card: the assistant's own memory notes, edits to an existing canvas, and a support request.
- The assistant has no tool that generates a report, starts a map or changes a presentation.
- Older tool names still work as aliases (`TOOL_NAME_RENAMES`).

### Memory

Memory notes live in `agent_memory`, in three scopes: user, project and workspace. The assistant writes them with its memory tools. In the dashboard a host can remove a note and cannot add or edit one. Each chat is given the 12 newest notes, up to 3,000 characters.

### Documentation and skills

`packages/agentic/src/agent/knowledge.ts` gives the assistant two read-only sources.

- Skill files, in `packages/agentic/skills`. They ship in the worker image and the worker checks for them at boot.
- The product documentation. Run from source, the docs tools read the repository's `docs/` folder. The corpus is optional: without one the tools answer "No documentation corpus is available in this environment." and the prompt leaves out the docs guidance.

## Where to read

| File | What it holds |
|---|---|
| `packages/chats/src/reply.ts`, `prompt.ts`, `service.ts` | The plain reply, its prompt, and adding conversations to a chat. |
| `packages/agentic/src/runs/routes.ts`, `service.ts` | The run routes. |
| `packages/agentic/src/jobs.ts` | The `agentic.turn` job and the worker registration. |
| `packages/agentic/src/runs/turn.ts` | One turn: what is stored, what is streamed, when it stops. |
| `packages/agentic/src/agent/` | The loop, the tools, the prompt, the guard. |
| `packages/agentic/src/data/` | What the tools read and write. |

## Related

- [Chat and Ask](../../features/chat-and-ask.md)
- [Background jobs and schedules](./background-jobs-and-scheduler.md)
- [The data model](./data-model.md)
- [Roles and policies in code](./roles-and-policies.md)
- [MCP and agent access](../developer-external/mcp-and-byo-llm.md)
- [Configuration and language model providers](../developer-external/configuration-and-llm-providers.md)
