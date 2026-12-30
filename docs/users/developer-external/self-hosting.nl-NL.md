---
title: dembrane zelf hosten
description: Wat dembrane nodig heeft om te draaien, hoe de lokale opzet werkt, en wat niet is beschreven of niet wordt ondersteund voor wie het zelf host.
audience: developer-external
generated_by: docs generator
source_hash: sha256:28a29feea529be5528dd9d1388c169610caf8708b7958c0aa972656f46f80dab
---

# dembrane zelf hosten

Er is nog geen ondersteund recept om het hele platform op je eigen infrastructuur te draaien. De repository geeft je de code, vijf Dockerfiles en een werkende lokale opzet. Deze pagina zegt wat het platform nodig heeft, hoe je het op je eigen machine draait, en waar de gaten zitten.

Lees [licenties](./licensing.nl-NL.md) voordat je dembrane in productie draait.

## Wat er draait

Vijf Bun-apps, gebouwd uit `dembrane/platform`.

| App | Wat die doet |
|---|---|
| `api` | De HTTP-server voor het dashboard, de portal en externe agents. |
| `worker` | Draait taken uit de wachtrij en planningen: de audiopipeline, analyse, rapporten, e-mails. |
| `media` | Een ffmpeg-dienst. Die heeft geen database, geen inloggegevens voor buckets en geen geheimen. |
| `web` | Levert het gebouwde dashboard en de portal, en stuurt `/api` door naar de API. |
| `migrate` | Een eenmalige taak die voor elke uitrol draait. |

PostgreSQL is de enige dienst met state die het platform zelf nodig heeft. Taken, planningen, live updates en limieten draaien er allemaal op. Er is geen Redis, geen Directus-dienst, geen Python-proces en geen aparte agentdienst.

## Lokaal draaien

Je hebt Bun nodig (de versie in `dembrane/platform/.bun-version`), pnpm en Docker.

```sh
cd dembrane/platform
bun run setup        # Postgres in docker, dependencies, migraties
bun run dev          # API op :8080
bun --env-file=.env.local apps/worker/src/main.ts   # worker
bun run check        # lint, types, de laagregel, tests
```

```sh
cd dembrane/frontend
pnpm install
pnpm dev             # dashboard op :5173, /api doorgestuurd naar :8080
pnpm participant:dev # portal op :5174
```

`bun run setup` kopieert `.env.example` naar `.env.local` als die ontbreekt en voegt een gegenereerde `AUTH_SECRET` en `INVITE_HASH_SECRET` toe. Daarna installeert het de dependencies, start Postgres 16 met pgvector op hostpoort 5433, past de migraties toe en voegt de standaardonderwerpen voor verificatie toe.

Zonder Docker draai je zelf Postgres 16 met pgvector op poort 5432 en draai je `mprocs` vanuit `dembrane/`. Dat start de API, de worker, het dashboard en de portal. De eenmalige commando's staan in `dembrane/platform/README.md`.

### Wat de lokale modus anders doet

- Geüploade bestanden en audio gaan naar `.data/files` en `.data/audio` op schijf, en de API levert ze zelf. Dit bestaat alleen als `APP_ENV` op `local` of `test` staat.
- Zonder `MEDIA_URL` draait ffmpeg binnen de API en de worker, dus het moet op je `PATH` staan.
- Zonder `SENDGRID_API_KEY` verlaat geen enkele e-mail de machine.
- Cookies worden niet als secure gemarkeerd.
- Webhooks mogen naar privéadressen gaan.

## Wat een deployment nodig heeft

Deze eisen komen uit de code.

| Nodig | Wat de code verwacht |
|---|---|
| PostgreSQL met pgvector | Postgres 16 met pgvector is wat de lokale opzet gebruikt. De login die migreert, moet de extensie `vector` kunnen aanmaken. Elk proces verbindt direct: een pooler in transactiemodus breekt de takenwachtrij en de live streams. |
| Twee database-logins | `MIGRATION_DATABASE_URL` is de eigenaarslogin voor de migratietaak. `DATABASE_URL` is de runtime-login. Stel `APP_DB_ROLE` in en de migratietaak geeft die rol de rechten op de data. |
| Objectopslag | Twee S3-compatibele buckets: bestanden (`FILES_S3_*`) en audio (`STORAGE_S3_*`). Buiten `local` en `test` weigeren de API en de worker te starten zonder beide. |
| ffmpeg | Draai de media-app en stel `MEDIA_URL` in, met `MEDIA_AUTH=none` als die alleen binnen je cluster bereikbaar is. Of zet ffmpeg en ffprobe op de `PATH` van de API en de worker. Hun images bevatten geen ffmpeg. |
| Taalmodellen | Een Google Cloud-project met Vertex AI, en application default credentials. Stel `LLM_VERTEX_PROJECT` in. Of [een server in OpenAI-stijl](./configuration-and-llm-providers.nl-NL.md#een-server-in-openai-stijl). |
| E-mail | SendGrid: `SENDGRID_API_KEY`, `SENDGRID_REGION`, `EMAIL_FROM`, `EMAIL_FROM_NAME`. |
| Geheimen | `AUTH_SECRET` (minstens 32 tekens) en `INVITE_HASH_SECRET` (minstens 16). |
| Publieke adressen | `API_PUBLIC_URL`, `DASHBOARD_URL`, `PORTAL_URL`. |
| De frontend | De web-app levert de gebouwde `dembrane/frontend`, één keer met `WEB_ROLE=dashboard` en één keer met `WEB_ROLE=portal`. Stel `WEB_DIST_DIR` en `WEB_API_ORIGIN` in. Het web-image doet de build voor je. |

Elke instelling staat op de [configuratiepagina](./configuration-and-llm-providers.nl-NL.md).

### Images en uitrol

- De vijf images worden gebouwd uit `dembrane/platform/apps/*/Dockerfile`. `.github/scripts/build-images.sh --load` bouwt ze in je lokale Docker-daemon.
- Draai de migratietaak voordat de API en de worker op een nieuwe versie starten. Die past de schemamigraties toe, installeert het schema van de wachtrij, voegt de standaardonderwerpen voor verificatie toe en geeft de runtime-rol zijn rechten.
- Je kunt meer dan één worker draaien. Een planning draait één keer over alle workers heen, en de taken van een worker die uitvalt, worden door een andere hervat.
- De API antwoordt op `/health` (liveness, met de release), `/ready` (de database) en `/ready/worker` (een recente heartbeat van een worker).

## Niet beschreven of niet ondersteund

Elk van deze punten is de stand van de code vandaag, geen plan.

- Er is geen recept dat het hele platform draait. Het compose-bestand start alleen Postgres. Er is geen compose-bestand, Helm-chart of installer voor alle vijf de apps, en de Terraform in `dembrane/infra` is voor de eigen cloudprojecten van dembrane.
- Er is geen omgeving voor zelf hosten. `APP_ENV` moet `local`, `test`, `preview`, `staging` of `prod` zijn, en elk laadt de eigen waarden van dembrane. Die overschrijf je met omgevingsvariabelen. Met welke je begint, en de volledige lijst overschrijvingen, staat nergens beschreven.
- Modellen draaien op Vertex AI of een server in OpenAI-stijl, en e-mail alleen op SendGrid. Hoe je Vertex-inloggegevens buiten Google Cloud aanlevert, staat nergens beschreven.
- De eerste gebruiker wordt niet beschreven. Aanmelden vraagt een bevestigd e-mailadres, en e-mail vraagt SendGrid.
- De eerste medewerker wordt niet beschreven. Medewerkersrechten worden gegeven met `bun run staff:access grant <email> --by <staff-email>`, wat een bestaande medewerker vraagt, en een nieuwe database heeft er geen.
- De frontend verwacht de web-app. Geleverd door de web-app krijgt die de omgeving en de URL's tijdens het draaien. Op een andere manier geleverd, valt die voor een onbekende host terug op de eigen URL's van dembrane.
- Het doel van de productanalytics van de frontend staat vast in de code en staat aan voor de omgevingen met de namen production en staging. Er is geen instelling om het ergens anders heen te sturen.
- Sommige links in de interface wijzen naar eigen pagina's van dembrane: privacyverklaringen, juridische pagina's, deze documentatie.
- De documentatietools van MCP lezen deze site alleen op de eigen hosts van dembrane. Elders hebben ze de map `docs/` van de repository nodig naast een API die vanuit de broncode draait. Een API-image bevat geen documentatie.

## Gerelateerd

- [Configuratie en LLM-aanbieders](./configuration-and-llm-providers.nl-NL.md)
- [Licenties](./licensing.nl-NL.md)
- [Authenticatie](./authentication.nl-NL.md)
- [Lokaal ontwikkelen](../developer-internal/local-development.nl-NL.md)
- [Architectuur](../developer-internal/architecture.nl-NL.md)
