---
title: Achtergrondtaken en planningen
description: Hoe dembrane achtergrondwerk draait op de Postgres-wachtrij. Een taak definiëren en in de wachtrij zetten, taken met één stap en duurzame workflows, herstel na een crash, cronplanningen, en hoe je een taak toevoegt.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:782f38c5774a5a044c2b64bbb83364c35c6e42a6d8f3c0972ad2d868844b444e
---

# Achtergrondtaken en planningen

Alles wat traag is, draait als taak in de app `worker`. Taken en planningen draaien op DBOS, dat de state in Postgres bewaart, dus er is geen broker om te draaien. De API zet in de wachtrij. De worker voert uit.

De code van de wachtrij is `dembrane/platform/packages/queue/src`. Elke taak die de worker draait, is geregistreerd in `registrations` in `dembrane/platform/apps/worker/src/jobs.ts`. Die lijst is de bron van waarheid.

## Een taak, van begin tot eind

1. Definieer die in de namespace die de eigenaar is: `defineJob(name, schema, options)`. Het schema wordt gecontroleerd bij het in de wachtrij zetten en bij ontvangst.
2. Zet die vanuit een service in de wachtrij via een `JobSink`. Geef je databasetransactie mee en de taak bestaat alleen als de transactie commit.
3. De worker registreert er een handler voor, en roept dan `queue.run()` aan.

Standaarden voor een taak: 5 nieuwe pogingen, 10 seconden wachttijd, verdubbelende terugval, 15 minuten per poging. Geef opties mee aan `defineJob` om ze te wijzigen.

Handige opties bij het in de wachtrij zetten, uit `EnqueueOptions` in `packages/queue/src/queue.ts`:

| Optie | Effect |
|---|---|
| `tx` | In de wachtrij zetten binnen de transactie van de aanroeper. |
| `singletonKey` | Hooguit één taak in de wachtrij of bezig per sleutel. |
| `startAfter` | Later draaien. |
| `workflowId` | Een tweede keer in de wachtrij zetten met hetzelfde ID geeft de eerste run terug, dus een herhaalde aanleiding doet niets. |

De API heeft een client die alleen in de wachtrij zet. Die voert nooit taken uit.

## Twee soorten handlers

| Geregistreerd met | Wat het is | Nieuwe pogingen |
|---|---|---|
| `queue.work` | Eén stap. | De hele handler wordt opnieuw geprobeerd zoals de definitie van de taak zegt. |
| `queue.workflow` | Een duurzame flow in meerdere stappen. De handler roept `step()` aan voor elk neveneffect en elk resultaat wordt in Postgres vastgelegd. | Nieuwe pogingen horen bij de stappen. `expireInSeconds` van de taak begrenst de hele run. |

Regels voor workflows:

- Een stap kan twee keer draaien als er midden in een crash plaatsvindt. Maak elke stap idempotent in de neveneffecten.
- Na een crash hervat een workflow bij de eerste onafgemaakte stap, op elke worker. Vastgelegde stappen draaien niet opnieuw.
- De volgorde of het aantal stappen in een workflow wijzigen, vraagt een ophoging van `WORKFLOW_VERSION` in `packages/queue/src/queue.ts`. Een gecrashte workflow hervat alleen onder de versie waarmee die begon.

[De verwerkingspipeline](./processing-pipeline.nl-NL.md) is het beste uitgewerkte voorbeeld: `packages/conversations/src/pipeline/workflows.ts`.

## Herstel en gelijktijdigheid

Elke worker schrijft elke 10 seconden een heartbeat. Een worker die 60 seconden stil is, wordt als dood beschouwd, en de onafgemaakte workflows ervan worden hervat in hun wachtrijen, waar elke levende worker ze oppakt. Je kunt dus veilig meer dan één worker draaien.

Elke handler wordt geregistreerd met een gelijktijdigheid: hoeveel taken van die soort één workerinstantie tegelijk draait. Webhookbezorgingen draaien met 20 tegelijk omdat ze op servers van anderen wachten. De waarden van de pipeline staan op de pagina over de pipeline.

## Planningen

Een planning is een cron-expressie die is geregistreerd met `queue.schedule`.

- Elke tick draait één keer over alle workerinstanties heen.
- De standaardtijdzone is `Europe/Amsterdam`. Facturatie en de doorstuurtaken gebruiken UTC.
- Gemiste ticks worden niet opnieuw afgespeeld.

De belangrijkste groepen planningen die in `registrations` zijn geregistreerd (`dembrane/platform/apps/worker/src/jobs.ts`):

| Gebied | Taaknamen | Wat ze doen |
|---|---|---|
| Systeem | `system.heartbeat` | Elke minuut. Logt één regel; als die ontbreekt, ligt de workerpool of de wachtrij plat. |
| Gesprekken | `conversations.finish-idle`, `conversations.summary-catch-up`, `conversations.stranded-chunks`, `conversations.stuck-conversations` | Rondt inactieve opnames af, haalt ontbrekende samenvattingen in, herstelt gestrande runs voor stukken, en houdt vastzittende gesprekken in de gaten of geeft ze vrij (`RELEASE_STUCK_CONVERSATIONS`). |
| Assistent | `agentic.stuck-runs` | Houdt vastzittende runs van de assistent in de gaten en geeft ze vrij als `RELEASE_STUCK_AGENT_RUNS` aan staat. |
| Metering | `metering.price-sync`, `metering.spend-rollup`, `metering.spend-alert` | Synchroniseert dagelijks modelprijzen en ECB-koersen, telt de dagelijkse AI-uitgaven op, en controleert elke 15 minuten op accounts die 50% van hun maandprijs bereiken (alleen een waarschuwing). |
| Support | `support.forward-tickets` | Elke 2 minuten. Stuurt nieuwe supporttickets door naar sam en werkt tijdens de uitrol de resterende oude verzoeken weg. |
| Supporttoegang voor staff | `staff.support-timers`, `staff.expire-support` | Draaien de timers voor supporttoegang van staff en laten afgelopen supportsessies verlopen. |
| Rapporten | `reports.scheduled`, `reports.backfill-scheduled` | Starten ingeplande rapporten waarvan het moment is gekomen. |
| Facturatie | `billing.reconcile-pending`, `billing.reconcile-seats`, `billing.reconcile-account-seats`, `billing.expire-tiers`, `billing.tier-prewarning`, `billing.overage-notify`, `billing.overage-close`, `billing.free-audio-out`, `billing.free-ai-out` | Houden abonnementen gelijk met plekken, laten verlopen niveaus aflopen, sturen vooraankondigingen, en handelen meldingen over overschrijding en een opgebruikt gratis niveau af. |
| popcorn | `popcorn.scheduled-ticks`, `popcorn.reconcile-ticks` | Draaien en controleren de ticks van popcorn. |
| Canvas | `canvas.scheduled-ticks`, `canvas.reconcile-ticks` | Draaien en controleren de ticks van canvassen. |
| Analyse | `analysis.sweep` | Pakt analysewerk op dat geen commit in de wachtrij zette. |

Andere planningen regelen taken voor klantaccounts, boekingen voor prijzen en backfills voor voorbeelden. Lees `registrations` in `dembrane/platform/apps/worker/src/jobs.ts` voor de volledige actuele lijst en de cron-expressies.

`BILLING_CUSTOMER_JOBS` staat alleen in productie aan. Buiten productie mogen de geplande factuurtaken klanten niet mailen en hun niveau niet wijzigen.

### Eenmalige timers

Een cronplanning kan niet zeggen "draai dit één keer, op dat moment". Daarvoor is er de tabel `scheduled_task`: een namespace boekt een rij voor een tijdstip, en een planning die elke minuut draait, claimt de rijen die aan de beurt zijn. Ingeplande rapporten, de timers voor supporttoegang van staff, en de ticks van popcorn en canvassen werken zo. De gedeelde SQL staat in `packages/queue/src/scheduled-tasks.ts`.

## Taken die geen planning zijn

De taken die je het vaakst tegenkomt:

| Taak | Namespace | Wat die doet |
|---|---|---|
| `conversations.chunk`, `conversations.finish`, `conversations.finalize`, `conversations.summarize` | `conversations` | De audiopipeline. |
| `reports.generate`, `reports.notify-subscribers` | `reports` | Schrijft een rapport, en mailt de deelnemers die op de hoogte wilden worden gehouden. |
| `webhooks.dispatch` | `webhooks` | Bezorgt één webhook. |
| `account.send-email`, `tenancy.email` | `account`, `tenancy` | Verstuurt e-mail. |
| `agentic.turn` | `agentic` | Start één beurt van de assistent. |
| `analysis.run`, `analysis.outbox`, `map.group`, `map.fact_check`, `popcorn.tick`, `canvas.tick` | `analysis`, `map`, `popcorn`, `canvas` | Analyseruns, kaarten, en de ticks van popcorn en canvassen. |

Wil je elke taak vinden, zoek dan naar `defineJob` onder `packages/*/src`.

## Een taak toevoegen

1. Definieer die met `defineJob` in de `jobs.ts` van de namespace. `packages/webhooks/src/jobs.ts` is een klein voorbeeld.
2. Voeg die toe aan de lijst die de API start in `apps/api/src/main.ts`, zodat de API hem in de wachtrij kan zetten.
3. Registreer de handler in `registrations` in `apps/worker/src/jobs.ts`.

Een taaknaam is in kleine letters en begint met een letter. Bestaande namen volgen `<area>.<what-it-does>`, zoals `webhooks.dispatch`.

## De wachtrij in de gaten houden

- `system.heartbeat` logt één regel per minuut vanaf precies één worker.
- De worker logt elke minuut de diepte van de wachtrij.
- `/ready/worker` op de API antwoordt of een heartbeat van een worker recent is.

## Gerelateerd

- [De verwerkingspipeline](./processing-pipeline.nl-NL.md)
- [Architectuur](./architecture.nl-NL.md)
- [Chat en de assistent](./chat-and-agent.nl-NL.md)
- [Het datamodel](./data-model.nl-NL.md)
- [Lokaal ontwikkelen](./local-development.nl-NL.md)
- [Webhooks](../developer-external/webhooks.nl-NL.md)
