---
title: Architectuur
description: De vijf apps en drie lagen packages waaruit dembrane bestaat, en hoe een verzoek, een achtergrondtaak en een live update erdoorheen reizen.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:68b5570fae9af3aedc63fe87ec4b2cd770ac59b66b0d5b47c68fc00561fa5021
---

# Architectuur

De backend is een monorepo in Bun en TypeScript in `dembrane/platform`: vijf apps, gebouwd uit packages in drie lagen, alleen op PostgreSQL. De frontend is één codebase in React en Vite in `dembrane/frontend`.

Deze pagina is de kaart. De bron van waarheid is `dembrane/platform/README.md` voor de apps en de laagregel, en `dembrane/platform/PACKAGES.md` voor elk package.

## De stack

| Onderwerp | Bibliotheek |
|---|---|
| HTTP | Hono |
| Database | Drizzle ORM met postgres.js |
| Taken en planningen | DBOS, op Postgres |
| Inloggen en sessies | Better Auth |
| Taalmodellen | De Vercel AI SDK met de Google Vertex-provider |
| Toegang voor agents | De MCP SDK |

PostgreSQL is de enige dienst met state die het platform zelf nodig heeft. Er is geen Redis, geen Directus-dienst, geen Python-proces en geen aparte agentdienst. Audio en bestanden staan in S3-compatibele objectopslag.

De versie van Bun staat vast in `dembrane/platform/.bun-version`.

## De vijf apps

`apps/` bevat de programma's die worden uitgerold. Elk heeft een `src/main.ts` die de configuratie leest, packages aan elkaar koppelt en start.

| App | Wat die doet |
|---|---|
| `api` | De HTTP-server. Die koppelt de routes van elke namespace en antwoordt het dashboard, de portal en externe agents. |
| `worker` | Draait taken uit de wachtrij en planningen: de audiopipeline, analyse, rapporten, de assistent, e-mails, factuurtimers. |
| `media` | De ffmpeg-dienst. Die onderzoekt, converteert, splitst en voegt audio samen, één taak per instantie. |
| `web` | Levert het gebouwde dashboard en de deelnemersportal, en stuurt `/api` door naar de API. |
| `migrate` | Een eenmalige taak die voor elke uitrol draait: schemamigraties, het schema van de wachtrij, databaserechten, de standaardonderwerpen voor verificatie. |

Elke app wordt gebouwd tot één gecompileerde binary (`bun build --compile`) op een distroless basisimage. Het media-image voegt een statische ffmpeg en ffprobe toe. Het web-image bevat ook de gebouwde frontend.

Een app laadt alleen de configuratieonderdelen die die leest. De worker krijgt nooit het auth-geheim. De media-app heeft geen database, geen inloggegevens voor buckets en geen geheimen: aanroepers geven die presigned URL's om uit te lezen en naar te schrijven.

## De drie lagen

Een afhankelijkheid wijst alleen omlaag.

1. Apps mogen alles importeren.
2. Namespaces zijn productgebieden, zoals `projects`, `conversations`, `chats`, `reports` en `billing`. Elke namespace heeft eigen routes, taken, opslag en bedrijfsregels. Een namespace importeert capabilities. Die importeert alleen een andere namespace als de eigen `package.json` die namespace noemt onder `dembrane.allow`, met een reden.
3. Capabilities zijn bouwstenen zonder bedrijfsregels, zoals `config`, `db`, `auth`, `access`, `queue`, `storage` en `llm`. Een capability importeert nooit een namespace of een app.

`bun run packages check` dwingt de regel af. Het hoort bij `bun run check` en bij CI.

`PACKAGES.md` toont elk package met één regel, en elke toegestane import tussen namespaces met de reden: 26 namespaces en 21 capabilities. Het bestand wordt gegenereerd door `bun run packages write` uit de `package.json` van elk package en uit de imports.

Twee namen worden makkelijk verward. `account` is het eigen account van de ingelogde gebruiker: profiel, onboarding, uitnodigingen, e-mail. `accounts` zijn klantaccounts zoals het dembrane-team die runt.

Binnen een namespace is het patroon overal hetzelfde: `routes.ts` geeft een Hono-router terug, de handlers roepen `service.ts` aan, en de service roept `storage.ts` aan. Een kleine namespace zoals `packages/webhooks/src` is een goede eerste lees.

## Eén frontend, twee oppervlakken

`dembrane/frontend` bouwt één keer en levert twee oppervlakken: het dashboard voor hosts en de portal voor deelnemers.

- De app `web` bepaalt met `WEB_ROLE` (`dashboard` of `portal`) welk oppervlak een instantie levert.
- Die levert `/runtime-config.js`, dat de frontend de omgeving, rol en URL's geeft voordat er een module laadt. Zo draait één build in elke omgeving.
- Is `WEB_API_ORIGIN` ingesteld, dan stuurt de web-app `/api` door naar de API. De browser blijft op één origin en inlogcookies blijven first-party.
- Onbekende paden krijgen `index.html`, zodat routes aan de clientkant laden bij een verversing.
- Bij lokaal ontwikkelen nemen de twee Vite-servers de plaats in van de web-app: het dashboard op poort 5173 en de portal op poort 5174.

## Hoe een verzoek loopt

De volgorde staat in `apps/api/src/app.ts`.

1. Correlatie-middleware geeft het verzoek een ID en een logger.
2. Het adres van de aanroeper wordt één keer bepaald, met de vertrouwde proxy's van de omgeving.
3. Beveiligingsheaders worden toegevoegd.
4. CORS geldt voor `/api/*`. De toegestane origins zijn alleen de URL van het dashboard en de URL van de portal, met inloggegevens.
5. `/api/auth/*` gaat naar de handler van Better Auth.
6. De sessie-middleware leest de sessie (cookie of bearer-token) één keer en zet de principal: `appUserId`, `directusUserId`, `isStaff`. Die weigert nooit. Een route die een gebruiker nodig heeft, roept `requireUser` aan, die 401 antwoordt met de code `auth.session_expired`.
7. De router van de namespace handelt de route af. De service controleert de aanroeper met `projectFor` of `workspaceFor` uit `@dembrane/http`, die een policynaam nemen. Zie [rollen en beleid in de code](./roles-and-policies.nl-NL.md).
8. Elke fout wordt één JSON-body: `{ detail, code, params, action }`.

Routepaden zijn overgenomen van de vorige API: `/api/*`, `/api/v2/*` en `/api/v2/bff/*`. Het package `legacy-shape` bewaart de vormen van antwoorden en de getal- en tijdformaten die de oude API maakte.

Identiteit zegt wie iemand is. Wat die mag, wordt bepaald in `packages/access`. Inloggen zelf staat bij [authenticatie](../developer-external/authentication.nl-NL.md). Een deelnemer heeft geen account en geen sessie. De pagina over de [deelnemers-API](../developer-external/participant-api.nl-NL.md) beschrijft hoe aanroepen vanuit de portal worden toegestaan.

## Hoe een achtergrondtaak loopt

1. Een namespace definieert de taak met `defineJob(name, schema, options)`.
2. Een service zet die in de wachtrij via een `JobSink`. Die kan de eigen databasetransactie meegeven, zodat de taak alleen bestaat als de transactie commit.
3. De API heeft een client die alleen in de wachtrij zet. Die voert nooit taken uit.
4. De worker registreert een handler en draait de taak. Een gewone taak is één stap die opnieuw kan worden geprobeerd. Een workflow is een duurzame flow in meerdere stappen, waarvan de resultaten per stap in Postgres worden vastgelegd.
5. Na een crash hervat een workflow bij de eerste onafgemaakte stap, op elke worker.

[Achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md) heeft de details. [De verwerkingspipeline](./processing-pipeline.nl-NL.md) gebruikt de meeste workflows.

## Live updates

- Live updates gebruiken `LISTEN` en `NOTIFY` van Postgres, uitgedeeld naar streams met server-sent events.
- Elke API-instantie houdt één `LISTEN`-verbinding (de `Hub` in `packages/realtime`) die elke open stream voedt.
- Een publisher roept `publish` aan, die `pg_notify` draait. Binnen een transactie wordt de gebeurtenis bij de commit bezorgd.
- Gebeurtenissen zijn kleine duwtjes (ID's en een type), geen data. Bezorging gebeurt naar beste kunnen: een pagina haalt de achterstand in als de stream opnieuw verbindt.
- Aanwezigheid (pings van deelnemers, de live monitor) en tellers voor limieten zijn rijen in tabellen in Postgres.

Elk proces verbindt direct met Postgres. Een connection pooler in transactiemodus breekt de takenwachtrij en de live streams.

## Health-endpoints

| Endpoint | App | Antwoordt |
|---|---|---|
| `/health`, `/api/health` | `api` | Liveness, met de release. |
| `/ready` | `api` | Of de database antwoordt. |
| `/ready/worker` | `api` | Of een heartbeat van een worker recent is. |
| `/config.json` | `api` | De configuratiewaarden die als publiek zijn gemarkeerd. |
| `/health` | `web`, `media` | Liveness. |

## Gerelateerd

- [Overzicht voor interne ontwikkelaars](./index.nl-NL.md)
- [Het datamodel](./data-model.nl-NL.md)
- [De verwerkingspipeline](./processing-pipeline.nl-NL.md)
- [Achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md)
- [Rollen en beleid in de code](./roles-and-policies.nl-NL.md)
- [Lokaal ontwikkelen](./local-development.nl-NL.md)
- [Configuratie en aanbieders van taalmodellen](../developer-external/configuration-and-llm-providers.nl-NL.md)
