---
title: Lokaal ontwikkelen
description: dembrane op je eigen machine draaien. Eén setupcommando met Postgres in Docker, of mprocs met een native Postgres, de poorten van elk proces, wat de lokale modus anders doet, en de commando's die je elke dag gebruikt.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:e04414721b705ff9d1c09c787991a39a53e9da93a1e1e0422863e84927bc7a41
---

# Lokaal ontwikkelen

Je hebt twee dingen nodig die draaien: het platform (API en worker) op Postgres, en de frontend. Eén setupcommando brengt je daar.

De bron van waarheid voor deze stappen is `dembrane/platform/README.md`. Zijn deze pagina en de README het oneens, dan heeft de README gelijk.

## De snelle manier: Postgres in Docker

Je hebt Bun nodig (de versie in `dembrane/platform/.bun-version`), pnpm en Docker. Om audio te verwerken heb je ook ffmpeg op je `PATH` nodig.

```sh
cd dembrane/platform
bun run setup        # Postgres in docker, dependencies, migraties
bun run dev          # API op :8080
bun --env-file=.env.local apps/worker/src/main.ts   # worker
```

```sh
cd dembrane/frontend
pnpm install
pnpm dev             # dashboard op :5173, /api doorgestuurd naar :8080
pnpm participant:dev # portal op :5174
```

`bun run setup` doet vijf dingen:

1. Het kopieert `.env.example` naar `.env.local` als dat bestand ontbreekt, en voegt een gegenereerde `AUTH_SECRET` en `INVITE_HASH_SECRET` toe.
2. Het draait `bun install`.
3. Het start Postgres met `docker compose up -d --wait db`.
4. Het past de migraties toe.
5. Het vult de standaardonderwerpen voor verificatie.

`compose.yml` heeft één dienst: Postgres 16 met pgvector, gepubliceerd op hostpoort 5433. Stel `ECHO_DB_PORT` in om een andere poort te gebruiken. Postgres is de enige dienst die je nodig hebt. Er is verder niets te starten.

## Zonder Docker: mprocs

Draai Postgres native en start alles met mprocs, vanuit `dembrane/mprocs.yaml`.

Je hebt Bun, pnpm, mprocs, ffmpeg op je `PATH`, en Postgres 16 met pgvector op poort 5432 nodig.

De eenmalige opzet staat in de README onder "Run it without docker": maak de rol en database `echo` aan, maak `.env.local` uit het voorbeeld op poort 5432 met eigen geheimen, en installeer, migreer en vul dan. De rol is een superuser, zodat de migraties de extensie `vector` kunnen aanmaken.

Draai dan `mprocs` vanuit `dembrane/`. Dat start vier processen:

| Proces | Poort | Opmerking |
|---|---|---|
| `api` | 8080 | Herstart bij een wijziging. |
| `worker` | | Herstart niet bij een wijziging. Selecteer het en druk op `r`. |
| `dashboard` | 5173 | Stuurt `/api` door naar de API. |
| `portal` | 5174 | Stuurt `/api` door naar de API. |

Een vijfde proces, `migrate`, start niet vanzelf. Selecteer het en druk op `s` nadat je nieuwe migraties hebt binnengehaald.

## Wat de lokale modus anders doet

`APP_ENV=local` laadt `packages/config/environments/local.ts`. Daarmee:

- Gaan geüploade bestanden naar `.data/files` en audio naar `.data/audio` op schijf. De API levert ze zelf in plaats van presigned bucket-URL's. Je hebt geen objectopslag nodig.
- Draait ffmpeg zonder `MEDIA_URL` binnen de API en de worker. Daarom moet ffmpeg op je `PATH` staan.
- Houdt de API zonder `SENDGRID_API_KEY` e-mails in het geheugen en logt de worker "mail not sent". Er verlaat geen e-mail je machine.
- Worden cookies niet als secure gemarkeerd, omdat lokaal op gewoon `http` draait.
- Mogen webhooks naar privéadressen gaan, zodat je er een kunt richten op een server op je eigen machine.

Functies met een taalmodel (transcriptie, samenvattingen, chat, rapporten) roepen Google Vertex AI aan met de application default credentials van Google. `LLM_VERTEX_PROJECT` noemt het Google Cloud-project dat wordt gefactureerd. Het heeft geen standaard: stel het in in `.env.local`, anders starten de API en de worker niet. Zie [configuratie en aanbieders van taalmodellen](../developer-external/configuration-and-llm-providers.nl-NL.md).

## Commando's die je gebruikt

Vanuit `dembrane/platform`:

| Commando | Wat het doet |
|---|---|
| `bun run check` | Lint, types, de laagregel en de tests. Draai het voordat je pusht. |
| `bun run test` | De tests, parallel. |
| `bun run format` | Verbetert lint en opmaak met Biome. |
| `bun run db:generate` | Schrijft een migratie uit een schemawijziging. |
| `bun run db:migrate` | Past migraties toe op je lokale database. |
| `bun run config show <env>` | Toont de werkende configuratiewaarden en waar elke waarde vandaan kwam, met verborgen geheimen. `diff <env> <env>` en `check` bestaan ook. |
| `bun run packages check` | Controleert de laagregel. `bun run packages write` genereert `PACKAGES.md` opnieuw. |
| `bun run staff:access list` | Toont staff. `grant` en `revoke` wijzigen het. |

Vanuit `dembrane/frontend`:

| Commando | Wat het doet |
|---|---|
| `pnpm lint` | Biome-lint. |
| `pnpm exec tsc` | Typecontrole. |
| `pnpm test` | De tests van de frontend (vitest). |
| `pnpm build` | Typecontrole en bouwen naar `dist`. |
| `pnpm messages:extract`, `pnpm messages:compile` | Werken de vertaalcatalogi bij nadat je interfacetekst hebt gewijzigd. CI faalt als ze verouderd zijn. |

## Configuratie in één alinea

Elke instelling wordt één keer gedeclareerd in `packages/config/src/schema.ts`. Een waarde komt uit de standaard van het schema, dan het omgevingsbestand voor je `APP_ENV`, dan de procesomgeving, in oplopende voorrang. Geheimen mogen alleen uit de procesomgeving komen, wat lokaal `.env.local` betekent. De configuratie wordt bij het opstarten gecontroleerd: alle problemen verschijnen in één fout en het proces start niet. Wil je een sleutel toevoegen, declareer die dan in het schema, overschrijf die zo nodig per omgeving, en lees die als `config.<section>.<key>`. `bun run config check` faalt als een sleutel is gedeclareerd maar nooit wordt gelezen.

## Gerelateerd

- [Architectuur](./architecture.nl-NL.md)
- [Achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md)
- [Deployment en releases](./deployment-and-releases.nl-NL.md)
- [Zelf hosten](../developer-external/self-hosting.nl-NL.md)
- [Configuratie en aanbieders van taalmodellen](../developer-external/configuration-and-llm-providers.nl-NL.md)
- [Bijdragen](../developer-external/contributing.nl-NL.md)
