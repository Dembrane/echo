---
title: Local development
description: Run dembrane on your machine. One setup command with Postgres in Docker, or mprocs with a native Postgres, the ports each process uses, what local mode does differently, and the commands you will use every day.
audience: developer-internal
generated_by: docs generator
---

# Local development

You need two things running: the platform (API and worker) on Postgres, and the frontend. One setup command gets you there.

The source of truth for these steps is `dembrane/platform/README.md`. If this page and the README disagree, the README is right.

## On a Mac, in one step

This is for everyone on the team, also if you do not write code. You need a Mac with an Apple chip, macOS 15 or newer, 30 GB of free disk and preferably 16 GB of memory. The AI runs on your Mac.

1. Install [Homebrew](https://brew.sh): copy the line on that page into the Terminal app.
2. Get the code, for example with [GitHub Desktop](https://desktop.github.com): clone `Dembrane/echo`.
3. In GitHub Desktop, choose **Repository**, then **Open in Terminal**, and run:

```sh
./dembrane/platform/scripts/mac.sh
```

The first time it installs what is missing and downloads about 4 GB of models. Docker may ask you some questions. At the end your browser opens, and the Terminal shows an email and a password to sign in with. They work only on your Mac.

Run the same line to start dembrane again later. To stop it:

```sh
cd dembrane/platform && bun run stop
```

Your projects are kept. When a new version changes the database, `start` first saves a copy in `dembrane/platform/.data/backups`.

If something fails, the last line says what to do. The log of each part is in `dembrane/platform/.data/run`.

## The quick way: Postgres in Docker

You need Bun (the version in `dembrane/platform/.bun-version`), pnpm and Docker. To process audio you also need ffmpeg on your `PATH`.

```sh
cd dembrane/platform
bun run setup        # Postgres in docker, dependencies, migrations
bun run dev          # API on :8080
bun --env-file=.env.local apps/worker/src/main.ts   # worker
```

```sh
cd dembrane/frontend
pnpm install
pnpm dev             # dashboard on :5173, /api proxied to :8080
pnpm participant:dev # portal on :5174
```

`bun run setup` does five things:

1. It copies `.env.example` to `.env.local` when that file is missing, and adds a generated `AUTH_SECRET` and `INVITE_HASH_SECRET`.
2. It runs `bun install`. If it just made `.env.local` and your computer can run the models, it also sets `LOCAL_AI=local`.
3. It starts Postgres with `docker compose up -d --wait db`.
4. It applies the migrations.
5. It seeds the default verification topics.

`compose.yml` has one service: Postgres 16 with pgvector, published on host port 5433. Set `ECHO_DB_PORT` to use another port. Postgres is the only service you need. There is nothing else to start.

## Without Docker: mprocs

Run Postgres natively and start everything with mprocs, from `dembrane/mprocs.yaml`.

You need Bun, pnpm, mprocs, ffmpeg on your `PATH`, and Postgres 16 with pgvector on port 5432.

The one-time setup is in the README under "Run it without docker": create the `echo` role and database, create `.env.local` from the example on port 5432 with its own secrets, then install, migrate and seed. The role is a superuser so that the migrations can create the `vector` extension.

Then run `mprocs` from `dembrane/`. It starts four processes:

| Process | Port | Note |
|---|---|---|
| `api` | 8080 | Restarts on change. |
| `worker` | | Does not restart on change. Select it and press `r`. |
| `dashboard` | 5173 | Proxies `/api` to the API. |
| `portal` | 5174 | Proxies `/api` to the API. |

A fifth process, `migrate`, does not start on its own. Select it and press `s` after you pull new migrations.

## What local mode does differently

`APP_ENV=local` loads `packages/config/environments/local.ts`. With it:

- Uploaded files go to `.data/files` and audio to `.data/audio` on disk. The API serves them itself in place of presigned bucket URLs. You need no object storage.
- With no `MEDIA_URL`, ffmpeg runs inside the API and the worker. That is why ffmpeg must be on your `PATH`.
- With no `SENDGRID_API_KEY`, the API keeps emails in memory and the worker logs "mail not sent". No email leaves your machine.
- Cookies are not marked secure, because local runs on plain `http`.
- Webhooks may target private addresses, so you can point one at a server on your machine.

## Choose which AI you use

Set `LOCAL_AI` in `.env.local` and restart the API and the worker. It works only with `APP_ENV=local`.

| Value | What runs the AI | You also need |
|---|---|---|
| `local` | Models on your own machine. No recording or transcript goes to an AI provider. | A Mac with an Apple chip, or Docker and an NVIDIA card with 8 GB |
| `scaleway` | Scaleway. Costs credits. | `LLM_API_KEY` |
| `google` | Google Vertex AI. | `LLM_VERTEX_PROJECT` and a Google login |

Without `LOCAL_AI`, local runs use the provider in `LLM_PROVIDER`: Google Vertex AI by default, which needs `LLM_VERTEX_PROJECT`.

The mode decides the provider, the address and the models. Remove those settings from `.env.local`: if any are left, the API and the worker do not start, and the error names them.

### Run the models on your machine

```sh
cd dembrane/platform
bun run local:check         # says whether this computer can run them
bun run local:models        # downloads about 4 GB the first time, then starts them
bun run ai:check            # tests everything dembrane asks of them
bun run local:models:stop
```

Good to know:

- Answers are weaker and slower than in production. Use it to build and try things, not to judge quality.
- The model holds about 32,000 tokens at once, roughly 100,000 characters. Chat and reports shorten longer input. Popcorn does not: it skips a longer conversation, and leaves out tensions and stakeholders when all conversations together are longer.
- Popcorn, canvases and maps can take minutes, and sometimes fail on a weak answer. Try again.
- The app still says "Scaleway" in this mode, because it treats every OpenAI-style server the same way.
- After you switch modes, build each map again. Maps made with another model do not match.
- The API also fetches public price lists and exchange rates. Those requests hold no project data.
- A few developer scripts, such as the Popcorn eval, only work with Google. They refuse to run in the `local` and `scaleway` modes.
- Macs with an Intel chip and AMD cards are not supported. Use `scaleway` or `google` there.
- On a Mac the models run outside Docker, because Docker cannot use the Apple chip's graphics.

For all model settings, see [configuration and language model providers](../developer-external/configuration-and-llm-providers.md).

## Commands you will use

From `dembrane/platform`:

| Command | What it does |
|---|---|
| `bun run start`, `bun run stop` | Starts everything: Postgres, the models, the API, the worker, the dashboard and the portal. Stops what it started. |
| `bun run check` | Lint, types, the layer rule and the tests. Run it before you push. |
| `bun run test` | The tests, in parallel. |
| `bun run format` | Fixes lint and formatting with Biome. |
| `bun run db:generate` | Writes a migration from a schema change. |
| `bun run db:migrate` | Applies migrations to your local database. |
| `bun run config show <env>` | Shows the effective config values and where each came from, with secrets hidden. `diff <env> <env>` and `check` also exist. |
| `bun run packages check` | Checks the layer rule. `bun run packages write` regenerates `PACKAGES.md`. |
| `bun run staff:access list` | Lists staff. `grant` and `revoke` change it. |

From `dembrane/frontend`:

| Command | What it does |
|---|---|
| `pnpm lint` | Biome lint. |
| `pnpm exec tsc` | Type check. |
| `pnpm test` | The frontend tests (vitest). |
| `pnpm build` | Type check and build into `dist`. |
| `pnpm messages:extract`, `pnpm messages:compile` | Update the translation catalogs after you change interface text. CI fails when they are out of date. |

## Config in one paragraph

Every setting is declared once in `packages/config/src/schema.ts`. A value comes from the schema default, then the environment file for your `APP_ENV`, then the process environment, in rising precedence. Secrets may only come from the process environment, which locally means `.env.local`. Config is validated at boot: all problems are shown in one error and the process does not start. To add a key, declare it in the schema, override it per environment if needed, and read it as `config.<section>.<key>`. `bun run config check` fails when a key is declared but never read.

## Related

- [Architecture](./architecture.md)
- [Background jobs and schedules](./background-jobs-and-scheduler.md)
- [Deployment and releases](./deployment-and-releases.md)
- [Self-hosting](../developer-external/self-hosting.md)
- [Configuration and language model providers](../developer-external/configuration-and-llm-providers.md)
- [Contributing](../developer-external/contributing.md)
