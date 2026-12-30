---
title: Configuratie en LLM-aanbieders
description: Hoe dembrane zijn instellingen leest, welke iemand die zelf host moet instellen, en hoe je voor de taalmodellen kiest tussen Google Vertex AI en een server in OpenAI-stijl.
audience: developer-external
generated_by: docs generator
source_hash: sha256:7960c9c58eb8513233e5d85b99625327e655f86e1edb3bf4476ca314979daa95
---

# Configuratie en LLM-aanbieders

Deze pagina is voor mensen die dembrane zelf draaien. Twee dingen om eerst te weten:

- Elke instelling is een omgevingsvariabele, één keer gedeclareerd in `dembrane/platform/packages/config/src/schema.ts`. Dat bestand is de volledige lijst, met een beschrijving van elke sleutel.
- Taalmodellen draaien standaard op Google Vertex AI. Je kunt in plaats daarvan een server in OpenAI-stijl gebruiken, zoals Scaleway of je eigen server.

## Hoe een waarde wordt bepaald

Een waarde komt van drie plekken. Een latere wint.

1. De standaard in het schema.
2. Het omgevingsbestand voor de `APP_ENV` die wordt gebruikt.
3. De procesomgeving.

- `APP_ENV` moet `local`, `test`, `preview`, `staging` of `prod` zijn. Elke naam laadt een ingecheckt bestand in `dembrane/platform/packages/config/environments/` met de eigen waarden van dembrane: URL's, een cookiedomein, een Google Cloud-project. Er is geen neutrale omgeving "self-hosted", dus je overschrijft die waarden met omgevingsvariabelen.
- Een geheim komt alleen uit de procesomgeving. Een geheim in een omgevingsbestand stopt het opstarten.
- Configuratie wordt bij het opstarten gecontroleerd. Elk probleem verschijnt in één foutmelding en het proces start niet.
- De werkende configuratie wordt bij het starten gelogd. Een geheim staat er alleen als ingesteld of niet ingesteld.

Wil je zien waar een omgeving op uitkomt, met verborgen geheimen:

```sh
cd dembrane/platform
bun run config show <env>
```

`bun run config diff <env> <env>` toont wat er tussen twee omgevingen verschilt, en `bun run config secrets <env>` toont de geheimen die een omgeving moet krijgen.

## Instellingen die je moet instellen

| Variabele | Doel |
|---|---|
| `APP_ENV` | Welk omgevingsbestand geldt. |
| `DATABASE_URL` | De runtime-login voor Postgres. Die heeft geen rechten nodig om het schema te wijzigen. |
| `MIGRATION_DATABASE_URL` | De eigenaarslogin, alleen voor de migratietaak. |
| `AUTH_SECRET` | Ondertekent sessies en tokens. Minstens 32 tekens. |
| `INVITE_HASH_SECRET` | Ondertekent uitnodigingslinks. Minstens 16 tekens. |
| `API_PUBLIC_URL`, `DASHBOARD_URL`, `PORTAL_URL` | De drie publieke origins. |
| `AUTH_COOKIE_DOMAIN` | Het bovenliggende domein dat de drie origins delen, als ze er een delen. |
| `STORAGE_S3_ENDPOINT`, `STORAGE_S3_BUCKET`, `STORAGE_S3_REGION`, `STORAGE_S3_KEY`, `STORAGE_S3_SECRET` | De bucket voor audio. |
| `FILES_S3_ENDPOINT`, `FILES_S3_BUCKET`, `FILES_S3_REGION`, `FILES_S3_ACCESS_KEY_ID`, `FILES_S3_SECRET_ACCESS_KEY` | De bucket voor bestanden: avatars, logo's, documenten. |
| `LLM_VERTEX_PROJECT` | Het Google Cloud-project dat wordt gefactureerd voor modelaanroepen. |
| `SENDGRID_API_KEY`, `SENDGRID_REGION`, `EMAIL_FROM`, `EMAIL_FROM_NAME` | E-mail. |
| `MEDIA_URL`, `MEDIA_AUTH` | De mediadienst, tenzij ffmpeg binnen de API en de worker draait. |
| `WEB_ROLE`, `WEB_API_ORIGIN`, `WEB_DIST_DIR` | De web-app. |
| `PORT` | De poort waarop wordt geluisterd. De standaard is 8080. |

Ook handig:

- `APP_DB_ROLE` laat de migratietaak die databaserol rechten op de data geven.
- `DATABASE_POOL_MAX` (standaard 10) en `DATABASE_QUEUE_POOL_MAX` (standaard 4) bepalen de grootte van de verbindingspools per instantie.
- `HTTP_TRUSTED_PROXIES` en `HTTP_PROXY_SECRET` vertellen de API welke proxy's te vertrouwen als die het adres van de aanroeper leest.
- `ASSETS_ROOT` (standaard `/app/assets`) is waar een gecompileerde binary de bestanden vindt die die tijdens het draaien leest.
- `LOG_LEVEL` (standaard `info`). Logs zijn JSON op stdout.
- `AUTH_GOOGLE_CLIENT_ID` en `AUTH_GOOGLE_CLIENT_SECRET` zetten inloggen met Google aan.
- `MOLLIE_API_KEY` zet betaald afrekenen aan. Niet ingesteld staat afrekenen uit.

## Taalmodellen

Transcriptie, samenvattingen, Stel vraag, rapporten en analyse roepen allemaal de aanbieder aan die je instelt in `LLM_PROVIDER`: `vertex` (de standaard) of `openai-compatible`.

### Google Vertex AI

| Variabele | Standaard | Wat het is |
|---|---|---|
| `LLM_VERTEX_PROJECT` | geen | Je Google Cloud-project. Stel dit in: zonder start de API en de worker niet. |
| `LLM_VERTEX_LOCATION` | `eu` | De Vertex-locatie. `eu` is het Europese eindpunt voor dataopslag. |
| `LLM_TEXT_FAST` | `gemini-3.8-flash,gemini-3.7-flash,gemini-3.5-flash` | De groep `text_fast`. |
| `LLM_MULTI_MODAL_FAST` | dezelfde lijst | De groep `multi_modal_fast`. |
| `LLM_MULTI_MODAL_PRO` | dezelfde lijst | De groep `multi_modal_pro`. |
| `TRANSCRIPTION_PROFILE` | `dembrane-26-12-gemini` | Het transcriptieprofiel op Vertex. `dembrane-26-12-gemini` bundelt twee live portalstukken van 30 seconden per Gemini-aanroep; `dembrane-26-10-gemini` stuurt één stuk per aanroep. |
| `EMBEDDING_MODEL` | `text-embedding-004` | Het embeddingmodel. |
| `EMBEDDING_LOCATION` | `europe-west4` | Embeddingmodellen zijn regionaal op Vertex. |
| `EMBEDDING_DIMENSIONS` | `768` | De vectorgrootte die het embeddingmodel teruggeeft. |

### Inloggegevens

Vertex heeft geen API-sleutel nodig. De code geeft een project en een locatie door, en de application default credentials van Google doen de rest: een sleutelbestand, het bestand van gcloud, of een metadataserver.

### Een server in OpenAI-stijl

| Variabele | Wat het is |
|---|---|
| `LLM_PROVIDER` | `openai-compatible` |
| `LLM_PROVIDERS` | `scaleway`. De code gebruikt deze naam voor elke server in OpenAI-stijl. Stel dit in, zodat een Google-sleutel op dezelfde machine Google niet toevoegt. |
| `LLM_BASE_URL` | Het adres, zoals `https://api.scaleway.ai/v1`. |
| `LLM_API_KEY` | De sleutel. Een geheim. |
| `LLM_COMPAT_TEXT_FAST`, `LLM_COMPAT_MULTI_MODAL_FAST`, `LLM_COMPAT_MULTI_MODAL_PRO` | De modellen van de drie groepen hieronder. |
| `LLM_COMPAT_EMBEDDING_MODEL` | Het embeddingmodel. Het moet minstens 768 waarden teruggeven. |
| `LLM_SCALEWAY_TRANSCRIPTION_MODELS`, `LLM_SCALEWAY_FAST_MODELS`, `LLM_SCALEWAY_SMART_MODELS` | De modellen waaruit een organisatie kan kiezen. Het eerste is de standaard. |
| `AGENTIC_LOOKUP_MODEL` | `off`, tenzij je server het opzoekmodel heeft. |
| `TRANSCRIPTION_PROFILE` | `dembrane-26-12-own-models` voor modellen die niet van Scaleway zijn. |
| `LLM_MODEL_LIMITS` | De tokenlimieten van je modellen, als `model=invoer/totaal/antwoord`. |

Alleen Scaleway wordt in productie gebruikt. Test elke andere server voordat je erop vertrouwt. De test stuurt verzonnen tekst en een voorbeeldopname:

```sh
cd dembrane/platform
AI_CHECK_KEY=<sleutel> bun run ai:check --url <adres> --chat <model> --speech <model> --embedding <model> --limits <invoer/totaal/antwoord>
```

Wil je modellen op de machine van een ontwikkelaar draaien, gebruik dan [`LOCAL_AI`](../developer-internal/local-development.nl-NL.md).

### Groepen

Een functie vraagt om een groep, nooit om een modelnaam. Elke groep is een lijst model-ID's gescheiden door komma's, in volgorde geprobeerd.

| Gebruik | Groep |
|---|---|
| Transcriptie | `multi_modal_pro`, dan `multi_modal_fast` bij een fout die opnieuw mag |
| Samenvatting van een gesprek, antwoorden aan deelnemers, verificatie | `multi_modal_pro` |
| Rapporten | `multi_modal_pro` |
| Antwoorden in de chat | `multi_modal_pro` |
| Titels van chats en gesprekken, tags, suggesties in de chat, popcorn | `text_fast`, met denken uit waar de aanroep licht is |
| Analyse, canvassen | `multi_modal_fast` |
| De chatassistent | `AGENTIC_MODEL_GROUP`, standaard `multi_modal_pro` |
| Vertalen van interfaceteksten | `text_fast` |

### Terugval

Binnen een groep krijgt elk model 2 pogingen voordat het volgende wordt geprobeerd. Alleen limieten, overbelasting, serverfouten en netwerkstoringen gaan door naar het volgende model. Een fout verzoek niet. Een model dat binnen 60 seconden 3 keer mislukt, gaat voor die periode achteraan. `text_fast` valt na de eigen lijst terug op de lijst van `multi_modal_pro`.

### Wat je niet kunt wijzigen

- Een aanbieder die geen Vertex AI en geen server in OpenAI-stijl is.
- Welke taken elke groep doet.

Wil je je eigen assistent met data van dembrane gebruiken, koppel die dan via [MCP](./mcp-and-byo-llm.nl-NL.md). De assistent brengt dan een eigen model mee en leest dembrane via tools.

## E-mail

E-mail gaat via SendGrid. Er is geen optie voor SMTP.

- `SENDGRID_REGION` is `eu` (de standaard, die een Europese sleutel vraagt) of `global`.
- `EMAIL_FROM` en `EMAIL_FROM_NAME` zijn standaard de eigen afzender van dembrane. Stel je eigen in.
- Zonder `SENDGRID_API_KEY` wordt er geen e-mail verstuurd. Zo draait lokale ontwikkeling.

## Waar data wordt verwerkt

De standaarden houden de verwerking in de EU: `LLM_VERTEX_LOCATION=eu`, `EMBEDDING_LOCATION=europe-west4` en `SENDGRID_REGION=eu`. Traces worden alleen geëxporteerd als je `OTEL_EXPORTER_OTLP_ENDPOINT` instelt. Waar je database en je buckets staan, kies je zelf.

## Functieschakelaars

| Variabele | Standaard | Wat die doet |
|---|---|---|
| `ENABLE_WEBHOOKS` | aan | De algemene schakelaar voor webhooks van projecten. |
| `ENABLE_MONITOR` | aan | De live monitor van deelnemers. |
| `ENABLE_PRESENT` | aan | De schakelaar voor Presenteren. Uit verbergt het bewerken van analyseresultaten door hosts. |
| `ENABLE_CANVAS` | aan | Canvassen. Een project moet ze nog zelf aanzetten. |
| `ENABLE_PARTICIPANT_EMAIL` | `false` | Staat het verzamelen van e-mailadressen van deelnemers in de portal toe. |
| `ENABLE_SAMPLES` | `false` | Zet het vullen van voorbeeldprojecten en backfills aan. |
| `RELEASE_STUCK_CONVERSATIONS` | `false` | Laat `conversations.stuck-conversations` vastgelopen afgeronde gesprekken vrijgeven in plaats van ze alleen te tellen. |
| `RELEASE_STUCK_AGENT_RUNS` | `false` | Laat `agentic.stuck-runs` vastgelopen runs van de assistent vrijgeven in plaats van ze alleen te tellen. |
| `BILLING_CUSTOMER_JOBS` | `off` | Of geplande factuurtaken klanten mogen mailen of hun abonnement mogen wijzigen. |

## Instellingen die niet meer bestaan

Neem je een omgevingsbestand mee van een oudere installatie, dan doen deze niets in v3: `LLM__<GROUP>__*`, `TRANSCRIPTION_PROVIDER`, `GCP_SA_JSON`, `GEMINI_API_KEY`, `SERVE_API_DOCS`, `DISABLE_REDACTION`, `ENABLE_CHAT_AUTO_SELECT`, `ENABLE_AUDIO_LIGHTRAG_INPUT`, `LIGHTRAG_*`, `DIRECTUS_TOKEN` en elke Redis-instelling.

## Gerelateerd

- [Zelf hosten](./self-hosting.nl-NL.md)
- [Authenticatie](./authentication.nl-NL.md)
- [MCP en je eigen taalmodel](./mcp-and-byo-llm.nl-NL.md)
- [Webhooks](./webhooks.nl-NL.md)
- [Transcriptie](../../features/transcription.nl-NL.md)
