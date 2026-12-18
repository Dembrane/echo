---
title: Het gratis abonnement in de code
description: Hoe de limieten van het gratis abonnement werken. Audio en projecten geteld in een grootboek onder een vergrendeling per account, het maandelijkse AI-budget waar elke AI-aanroep van afgaat, hoe aanroepen worden vastgelegd en geprijsd, waar elke limiet wordt afgedwongen, de 402 die het dashboard omzet in een muur, en hoe je een nieuwe limiet toevoegt.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:6533cf980f50efac650cbeb495ea576421cae41439181c702729a11a817a75f3
---

# Het gratis abonnement in de code

Een gratis account krijgt een maandtegoed: uren audio en een geldbudget voor AI, plus een limiet op projecten. Beide maandmeters staan in één grootboek in Postgres, `free_usage`, één rij per account, periode en sleutel. Betaalde accounts worden nooit beperkt.

- **Audio en projecten** worden voor het werk geteld, onder één vergrendeling per factuuraccount.
- **AI** is een budget in euro's (standaard EUR 5 per maand, `ai_budget_micro_eur` = 5.000.000). Elke AI-aanroep, op elk niveau, wordt vastgelegd met de kosten en het account dat betaalt. AI-werk van een gratis account wordt geweigerd zodra de uitgaven het budget bereiken. Er is geen telling per functie: geen limiet op chats, beurten, rapporten, kaarten of popcorn.

De kern is de capability `allowance` in `dembrane/platform/packages/allowance/src/`. Aanroepen vastleggen en prijzen is de capability `metering` (`packages/metering/src/`). De namespaces roepen `allowance` aan waar het werk begint. De vorige vergrendeling van één uur voor de hele levensduur is uitgefaseerd: `is_over_cap` vergrendelt geen gesprek meer.

Geld is overal een geheel getal in micro-euro's: rijen, grootboek, limieten en overschrijvingen (EUR 1 = 1.000.000). De schermen voor staff tonen en accepteren euro's. Klanten zien nooit euro's: het dashboard toont een percentage, en de body van de 402 bevat alleen `percent` en `resets_at`.

## De twee regels

```mermaid
flowchart TD
  R["Request that starts free-tier work"] --> A{"Resolve the billing account"}
  A -- "paid, or unknown tier" --> U["Unlimited: no check"]
  A -- "free client workspace" --> P["Pool into the org's free account"]
  A -- "free" --> K{"Audio or project, or AI?"}
  P --> K
  K -- "audio or project" --> L["Take the account lock: used + amount > limit?"]
  L -- "yes" --> W["402 FREE_TIER_LIMIT with the limit name"]
  L -- "no" --> T["Count it in free_usage and write the work's row, same transaction"]
  K -- "AI" --> B{"spent < budget? (no lock)"}
  B -- "no" --> W2["402 FREE_TIER_LIMIT, limit ai_budget"]
  B -- "yes" --> M["Do the work. The recorder adds each call's cost to free_usage when it finishes"]
```

- Audio en projecten: tel de eenheid in dezelfde transactie als de rij waarvoor die betaalt. Een crash laat dan beide of geen van beide achter. Dingen verwijderen vult het grootboek nooit weer aan. Projecten zijn de uitzondering: dat is een live telling.
- AI: de controle leest de uitgaven en de limiet zonder vergrendeling, en de kosten zijn pas bekend als een aanroep klaar is. Twee aanroepen tegelijk, of de laatste aanroep van de maand, kunnen het account iets over het budget brengen. Die overschrijding wordt geaccepteerd. Er wordt niets teruggegeven: een mislukte of geannuleerde aanroep kost nog steeds wat die gebruikte.
- Begonnen werk wordt afgemaakt. Een chatantwoord, een rapport of een analyserun wordt nooit afgebroken omdat het budget op nul kwam. De assistent is het enige werk dat tussen stappen wordt gecontroleerd.

## Het tegoed

| Begrip | Waar | Hoe het werkt |
|---|---|---|
| Wie gratis is | `isFreeTier` in `free.ts` | Het niveau is precies `"free"`. Elk ander niveau, `null` of een ontbrekend account is onbeperkt. Dit is de enige controle op "is gratis". |
| Welk account betaalt | `allowanceForWorkspace`, `allowanceForProject` in `account.ts` | Het eigen factuuraccount van de werkruimte. Is dat account gratis en heeft het geen `org_id` (een klantwerkruimte), en is het oudste levende factuuraccount van de organisatie ook gratis, dan komt het gebruik samen in het account van de organisatie. Geeft `null` terug voor onbeperkt. |
| Getelde projecten | `allowanceForCountedProject` | Zoals hierboven, maar `null` voor een voorbeeldproject. De controle van het AI-budget gebruikt dit, dus voorbeelden worden nooit geweigerd voor AI. |
| Welk account betaalt voor AI, elk niveau | `payingAccountsForProjects`, `payingAccountsForWorkspaces` in `payer.ts` | Dezelfde regel voor samenvoegen zonder het filter op gratis, in batches. Betaalde accounts worden ook bepaald, zodat hun uitgaven worden vastgelegd. Een voorbeeldproject wordt bepaald met `counted: false`. Een zacht verwijderd project of werkruimte wordt nog steeds naar het account herleid, zodat een aanroep die net na een verwijdering klaar is, wordt belast. |
| De periode | `periodStart` in `period.ts` | De kalendermaand in UTC. Een gratis account dat deze maand omlaag ging, telt in plaats daarvan vanaf `downgraded_at`, dus het begint die dag met het volledige budget. Elke periode begint opnieuw op de 1e om 00:00 UTC (`nextReset`). |
| De limieten | `freeLimits` in `limits.ts` | Rijen in `tier_limit` (niveau `free`) liggen over `FREE_LIMIT_DEFAULTS`. 60 seconden per proces gecachet. Een mislukte lees levert de standaarden zonder ze te cachen. |
| Het AI-budget | `aiBudgetFor`, `aiBudgetForProject`, `aiBudgetForWorkspace`, `requireAiBudget`, `requireAiBudgetForWorkspace` in `budget.ts` | Leest `ai_spend_micro_eur` van de periode en de limiet. `exhausted` is `enforced && limit !== null && spent >= limit`. `percentUsed` wordt afgerond naar beneden en begrensd op 100. `require*` gooien de 402 `ai_budget` als het op is. |

`downgraded_at` wordt gezet door een wijziging van het niveau van een werkruimte, door `billing.expire-tiers` en door een verplaatsing van niveau door staff (`tierMovePatch` in `staff/src/routes.ts`).

### De limieten en hun standaarden

Staff kan de eerste zes wijzigen op de pagina met gratis limieten. De rest ligt vast in de code.

| Sleutel van de limiet | Standaard | Geteld als | 402 `limit` |
|---|---|---|---|
| `audio_seconds_month` | 18000 (5 uur) | grootboek `audio_seconds` | `audio_month` |
| `audio_seconds_conversation` | 3600 (1 uur) | som van `conversation_chunk.audio_seconds` | `audio_conversation` |
| `projects` | 1 | levende projecten die geen voorbeeld zijn, over de werkruimtes van het account | `projects` |
| `ai_budget_micro_eur` | 5000000 (EUR 5) | grootboek `ai_spend_micro_eur`, geschreven door de recorder | `ai_budget` |
| `ai_budget_enforce` | 1 | de noodschakelaar: 0 slaat elke controle van het AI-budget over | geen |
| `popcorn_cadence_minutes` | 5 | de minimale live interval | geen |
| Eén gratis organisatie per beheerder | vast | organisaties waarvan de gebruiker eigenaar of beheerder is | `organisations` |
| Eén opnameproject per account | vast | `billing_account.recording_project_id` | `recording_project` |
| Chatbeurten in een voorbeeldproject | 10 (`FREE_TIER_MAX_SAMPLE_USER_TURNS`) | berichten van gebruikers over de chats van het voorbeeld | `chat_turns` |
| Rapporten in een voorbeeldproject | 1 | rapporten in het voorbeeldproject | `report` |

### De overschrijving per account

Drie kolommen op `billing_account` geven één account een eigen budget: `ai_budget_micro_eur` (een bedrag), `ai_budget_unlimited` (geen limiet) en `ai_budget_until` (optioneel einde). Zolang `ai_budget_until` leeg is of in de toekomst ligt, wint `ai_budget_unlimited`, dan het bedrag; daarna valt het account terug op de standaard. Het zit op het account dat betaalt, dus een samengevoegde klantwerkruimte gebruikt de overschrijving van het organisatieaccount. Een account zonder limiet wordt nog steeds vastgelegd en verschijnt in het kostenoverzicht voor staff; alleen de controle wordt overgeslagen. Audio, project en de andere gratis limieten gelden er nog steeds voor. De overschrijving wordt bij elke controle gelezen, zonder cache.

### De noodschakelaar

`tier_limit` `ai_budget_enforce = 0` maakt `enforced` onwaar voor elk account: niets wordt geweigerd vanwege het budget, en elke aanroep wordt nog steeds vastgelegd en geprijsd. Het geldt binnen een minuut via de cache van de limieten, zonder herstart of deploy.

## Het grootboek en de vergrendeling

`free_usage` bevat één rij per `(billing_account_id, period_start, key)`. De functies staan in `ledger.ts`.

| Functie | Doet |
|---|---|
| `withAllowanceLock(db, a, fn)` | Eén transactie die `pg_advisory_xact_lock(hashtext('free_usage:<account id>'))` vasthoudt. De vergrendeling is per account, niet per periode, omdat de limiet op projecten over periodes heen loopt. |
| `take` | Weigert als `used + amount` over de limiet zou gaan, anders telt het op. Neemt zelf de vergrendeling. |
| `add` | Telt op zonder controle van de limiet. Gebruikt voor live stukken, die een eigen speling hebben. |
| `giveBack` | Trekt af, nooit onder nul. |
| `usedThisPeriod` | Elke meter voor de huidige periode van het account: `audio_seconds` en `ai_spend_micro_eur` (`USAGE_KEYS`). |
| `claimOnce` | Voegt één keer per account en periode een markeringssleutel in (`notice:audio_out`, `notice:ai_out`). |

De recorder schrijft `ai_spend_micro_eur` voor elk niveau, zodat het overzicht voor staff ook betaalde accounts dekt. Die telt op zonder de vergrendeling (zie [Elke AI-aanroep vastleggen](#elke-ai-aanroep-vastleggen)).

## Waar elke limiet wordt afgedwongen

### Audio

Alle regels voor audio staan in `conversations/src/free-audio.ts`.

- **Starten**. `requireAudioStart` draait op `initiate` van de portal voor elke bron behalve `PORTAL_TEXT`. Die weigert een project dat niet het opnameproject is, een maand die al op is, en een account waarvan het AI-budget op is (`ai_budget`). Een start met `PORTAL_TEXT` krijgt in plaats daarvan `requireTextStart`: die legt niets vast, dus alleen een opgebruikt AI-budget weigert hem (402 `ai_budget`, zonder cijfers), en de portal toont `NotTakingRecordings` in tekstmodus ("Dit project neemt op dit moment geen reacties aan.", id `participant.not_taking_responses`). In tekstmodus toont de startpagina dat scherm meteen als `is_ai_available` onwaar is. `upload-text` draait `textChunkCheck`, de versie voor getypte tekst van de regel voor live stukken: op nul zet tekst in een gesprek dat nog loopt een stempel `ai_stopped_at` en wordt die geaccepteerd met `recording_stop: "ai_budget"` gedurende `LIVE_GRACE_SECONDS`, en daarna geweigerd met een 402. Een gesprek dat is afgerond en afgehandeld (`isClosed`: `is_finished` en getranscribeerd of samengevoegd, de staat die een nieuw stuk zou heropenen) krijgt geen speling: tekst wordt meteen geweigerd, en audio ook (`liveChunkCheck` en `confirmLiveChunk` weigeren er `ai_budget` voor, en `refuseClosedAtZero` dekt een bevestigd bestand onder 1024 bytes, dat `reserveUpload` overslaat), zodat een heropende link op nul nooit opnieuw samenvat. De tekstpagina leegt het vak pas als de tekst is geaccepteerd; na een weigering of stop toont die hetzelfde scherm en houdt de niet-verstuurde tekst alleen leesbaar met een kopieerknop. Net als de audiopagina toont die het scherm alleen meteen voordat er iets is verstuurd. Een afronding zonder iets nieuws sinds de laatste samenvatting draait geen tweede samenvatting: `claimFinish` werkt alleen op een niet-afgerond gesprek, en alleen een nieuw stuk heropent er een. Een live opname die `initiate` doorliet, krijgt daarna `liveChunkCheck` bij elke `get-upload-url`, het eerste stuk inbegrepen, zodat die de speling houdt. De eerste audio van elk ander gesprek gaat opnieuw door `requireAudioStart`.
- **Het opnameproject**. `recordingProject` in `allowance/src/recording.ts` kiest er een als dat voor het eerst nodig is: het project met het laatste live gesprek, anders het nieuwste. Voorbeelden komen nooit in aanmerking. `GET` en `POST /api/v2/projects/:project_id/recording` (`projects/src/recording.ts`) lezen het en wisselen het. Wisselen vraagt `settings:manage`.
- **Uploads**. `reserveUpload` draait bij `confirm-upload` voor elke bron die niet live is, uploads vanuit het dashboard inbegrepen. Die weigert `ai_budget` als het budget op is. Die meet het bestand met `measureSeconds` (`audio/src/measure.ts`, dat `POST /decoded-seconds` van de media-app vraagt). Een bestand boven de limiet per gesprek plus één seconde wordt geweigerd. Daarna neemt die onder de vergrendeling de seconden van de maand, controleert het totaal van het gesprek en voegt het stuk in dezelfde transactie in. Een geweigerd bestand wordt uit de bucket verwijderd. Een mislukte meting is een 503 `upload.measure_failed`, zodat de client het opnieuw probeert. Een onleesbaar bestand is een 400 `upload.unreadable`.
- **Live stukken**. `confirmLiveChunk` meet, en controleert en telt dan onder de vergrendeling in de transactie die het stuk schrijft. Onder de limiet telt die de seconden op. Op de limiet accepteert die het stuk nog en geeft `recording_stop` terug. Pas boven de limiet plus `LIVE_GRACE_SECONDS` (120) weigert die met een 402. Een "live" stuk van meer dan 90 seconden wordt behandeld als upload.
- **Open bij falen**. Mislukt het meten of het lezen van de limiet, dan wordt een live stuk geschreven met `audio_seconds` leeg. De stap `prepare` van de pipeline telt het dan met `meterLiveChunk`, in de maand waarin het stuk binnenkwam. Alleen een stuk onder 1 MB mag ongemeten door; een groter stuk wordt opnieuw geprobeerd. Een stuk dat daar wordt geweigerd, krijgt de fout `FREE_LIMIT_SKIPPED` en wordt nooit getranscribeerd of samengevoegd.
- **AI-budget tijdens een live opname**. Is het budget op, dan zet `confirmLiveChunk` een stempel `conversation.ai_stopped_at`, houdt het stuk en geeft `recording_stop: "ai_budget"` terug. Stukken binnen `LIVE_GRACE_SECONDS` (120, kloktijd) na die stempel worden met dezelfde stop gehouden; latere worden geweigerd met een 402 `ai_budget`. `liveChunkCheck` en `liveStopNow` antwoorden ook `ai_budget`. De portal toont dezelfde "Dat was het" als bij de urenlimiet.
- **Audio die al is geaccepteerd**, wordt altijd verwerkt: geen controle van het budget in de taken voor transcriptie, slottranscript of samenvatting. Hun kosten kunnen het account over het budget brengen.
- **Spraakinvoer** telt nooit mee voor de audio-uren. Zie [het AI-budget](#waar-het-ai-budget-wordt-gecontroleerd).

```mermaid
sequenceDiagram
  participant P as Portal
  participant A as API
  participant S as Object storage
  participant M as Media app
  participant D as Postgres
  participant W as Worker
  P->>A: POST .../conversations/initiate
  A->>D: requireAudioStart (recording project, month left)
  P->>A: POST .../get-upload-url
  A->>D: liveChunkCheck (402 only past limit + 120 s grace)
  A-->>P: presigned form
  P->>S: upload the chunk
  P->>A: POST .../confirm-upload
  A->>M: POST /decoded-seconds (15 s budget)
  A->>D: account lock: verdict, add seconds, insert chunk (one transaction)
  A-->>P: chunk, plus recording_stop at the limit
  Note over P: WrapUpModal, then finish. useRecordingLimit also stops at conversation_limit_seconds
  W->>D: conversations.chunk prepare: meterLiveChunk if the chunk is still unmetered
```

Het lezen van het project door de portal (`GET /api/participant/projects/:project_id`) bevat `is_taking_recordings` en `conversation_limit_seconds` uit `audioOpen` (ook dicht als het AI-budget op is), en `is_ai_available` (onwaar als het budget op is) voor Verifiëren en Verkennen.

### Projecten en organisaties

- `requireProjectRoom` (`allowance/src/projects.ts`) draait binnen `withAllowanceLock` samen met het schrijven van het project. Die bewaakt aanmaken (`tenancy/src/service/projects.ts`), `cloneProject`, en `moveProject` en `bulkMoveProjects` via `moveUnderCap` (`projects/src/projects.ts`). Een verplaatsing telt alleen projecten die van een ander account komen. Staff slaat het over.
- `orgService.create` (`tenancy/src/service/orgs.ts`) weigert een nieuwe organisatie als de gebruiker al eigenaar of beheerder is van een organisatie waarvan het samengevoegde account gratis is. De controle herhaalt zich onder `lockOrgCreate`, de vergrendeling per gebruiker die onboarding ook neemt (`withOrgCreateLock`). De 402 bevat `org_id` en `workspace_id` van die organisatie, zodat de muur die upgradet. Staff slaat het over.

### Waar het AI-budget wordt gecontroleerd

Elk ingangspunt dat het team start, roept `requireAiBudget(projectId)` aan (of de variant voor de werkruimte) voor elke modelaanroep, en krijgt de 402 `billing.tier_limit` met `limit: "ai_budget"`. Betaalde accounts, voorbeeldprojecten, overschrijvingen zonder limiet en de noodschakelaar weigeren nooit.

| Werk | Waar | Op nul |
|---|---|---|
| Chat: nieuwe chat, bericht, suggesties, modus starten | `freeChats` in `chats/src/free.ts` (`canStartChat`, `admitTurn`), `chats/src/service.ts` | 402. `undoTurn` haalt het bewaarde bericht weg als een antwoord mislukt. |
| Assistent | `admitHostTurn` in `agentic/src/runs/service.ts`; `TurnDeps.budgetLeft` in `agentic/src/runs/turn.ts` | 402 bij een nieuwe beurt. Een beurt controleert voor elke stap, de eerste inbegrepen, tenzij het bericht minder dan 30 seconden eerder is toegelaten (`ADMIT_FRESH_MS`: de toelating controleerde net); op nul schrijft die "This month's AI budget is used up, so I stopped here. ..." en eindigt `completed`. Een run zonder chat mag. |
| Rapport | `createReport` in `projects/src/reports.ts`; de bewakingsstap in `reports/src/jobs.ts` (`GenerateDeps.budgetLeft`) | 402 bij aanmaken of inplannen. Een ingepland rapport dat op nul aan de beurt is, eindigt met de fout `AI_BUDGET_USED_UP`, "This month's AI budget is used up.", zonder modelaanroep, en logt `task_create_report.failed`. De rapportpagina toont die code vertaald (`reportErrorText` in `components/report/reportError.ts`; het lezen van het nieuwste rapport geeft `error_code` terug). |
| Map: genereren, titel, groepen, factcheck | `map/src/service.ts` | 402 als er een modelaanroep of taak zou starten, ook bij opnieuw genereren van een afgeronde kaart. Een kaart die nog wordt gegenereerd (in de wachtrij, wachtend of bezig), en gecachete titels, groepen en factchecks, komen terug zonder controle, zodat een lezer op nul de bestaande resultaten nog ziet. |
| Run op de analysepagina | `requestAnalysisRun` in `analysis/src/bff.ts` | 402. Nieuwe pogingen tot publicatie van een run die al draaide, gaan door op nul. |
| Popcorn: verversen, opnieuw draaien, live gaan, hervatten | `popcorn/src/routes.ts`, `PopcornAllowance` in `popcorn/src/free.ts` | 402. Een tick op nul (leesrondes en ticks die alleen vertalen) roept `pauseUsedUp` aan: de lus gaat terug naar handmatig en er wordt een run `no_op` "AI budget used up" geschreven. Die blijft handmatig na de reset. |
| Canvas: verversen, voorbeeld, geplande ticks | `canvas/src/service.ts`, `prepareTick` in `canvas/src/ticks.ts` | 402 bij verversen en voorbeeld. Een geplande tick op nul legt een `no_op` "Skipped: the AI budget is used up" vast en de planning blijft afgaan, zodat die na de reset vanzelf hervat. |
| Presenteren | `present/src/map.ts` | Het verzoek om een kaart voor de zaal slaat het genereren over en houdt de kaart die er is. `requestGeneration` antwoordt dan onwaar, en popcorn houdt de kaart die nog verschuldigd is (de `map_fingerprint` verschuift niet), zodat de eerste leesronde na de reset opnieuw om de kaart vraagt. De host ziet `AiBudgetNotice` (popcorn) en `MapFreeNotice` (de gepresenteerde kaart). |
| Verifiëren en Verkennen (portal) | `requirePortalAi` in `conversations/src/portal-ai.ts`, aangeroepen vanuit `verify/src/service.ts` en `conversations/src/v1/routes.ts` | 403 `portal.ai_unavailable`, "Nu niet beschikbaar.", zonder woorden over abonnementen. |
| Opnieuw transcriberen | `conversations/src/v1/audio-routes.ts` | 402. |
| Samenvatting en titel (host) | `POST /api/conversations/:id/summarize` en `/generate-title` in `conversations/src/v1/routes.ts`; `updateConversation` in `conversations/src/bff/service.ts` | 402 na de controle van de toegang. Een `PATCH /api/v2/bff/conversations/:id` die een bestaande samenvatting wist (naar leeg of de plaatshouder voor geen transcript, de waarden die de inhaalslag voor samenvattingen herschrijft) is opnieuw genereren, dus die krijgt dezelfde 402; bewerkingen aan de tekst, lege tekst, en een lege samenvatting opslaan die al leeg was, worden niet gecontroleerd. Het bewerkvenster in het dashboard stuurt `summary` alleen als de host die bewerkte, opent bij die weigering de AI-muur (`summary_again`), zet de samenvatting terug en bewaart de andere velden. De eigen samenvatting van de pipeline van geaccepteerde audio wordt niet gecontroleerd. |
| Opnemen en uploads | `conversations/src/free-audio.ts` | Zie [Audio](#audio). |
| Spraakinvoer | `POST /api/stateless/transcribe`, `conversations/src/stateless/service.ts` | Met `project_id`: 402 (het project betaalt). Zonder: de `workspace_id` van het formulier betaalt (de aanroeper moet lid zijn) en `pricing_intake` weigert op nul. `pricing_intake` zonder `workspace_id` wordt gefactureerd aan de eigen werkruimte van de aanroeper (de standaardwerkruimte, anders de eerste; supporttoegang telt niet) en weigert op dezelfde manier op nul; een aanroeper zonder werkruimte krijgt 403 `access.not_onboarded`. `issue_report` controleert het budget nooit, met of zonder project, zodat meldingen van problemen altijd werken; elk doel heeft een limiet per persoon (30 per uur). Spraak telt nooit mee voor de audio-uren. |

Payloads van popcorn en presenteren voor de host bevatten `ai_budget: { exhausted } | null`; de bundel voor het publiek bevat niets. De popcornregels die zijn gebleven, zijn geen tellingen: de minimale live interval (`popcorn_cadence_minutes`, betaalde lussen houden 1 minuut), gratis leesrondes bij het afronden alleen als het live of ingepland is (`queueFinishRead`), en `MAX_FAILED_READS` (3).

De oude tellingen zijn weg: de claims van `freeChats` en de limiet per chat, de regel van de bevroren chat, de regel dat een run een chat nodig heeft, `takeFreeReport` en het teruggeven bij rapporten, `startFreeMap`, het tellen in `popcornAllowance` en het teruggeven daar, `FREE_UNITS` en `refundFailedRuns` in analyse, en `charge.ts`. De stempelkolommen (`free_period_start`, `free_account_id`) worden niet meer geschreven; ze weggooien is een latere contract-migratie.

### Voorbeelden en betaalde accounts

- Voorbeeldprojecten worden nooit geteld en tellen nooit mee voor de limiet op projecten. Ze kunnen niet het opnameproject zijn, dus ze nemen geen audio. Hun AI-aanroepen worden vastgelegd als `payer = 'account'` met `counted: false`: ze verschijnen in de kosten van het account in het overzicht voor staff, maar de recorder telt niets op in `free_usage`, dus ze tellen nooit mee voor het budget of "Gebruikt". Een gratis voorbeeld houdt eigen limieten: 10 chatbeurten en één rapport.
- Voor een betaald of onbekend niveau geeft elke aanroep van `allowanceFor*` en `aiBudgetFor*` `null` terug. Elke controle stopt voordat die een limiet leest. De recorder schrijft hun uitgaven nog steeds, voor het overzicht voor staff.

## Elke AI-aanroep vastleggen

```mermaid
flowchart LR
  E["Route or job sets the payer scope"] --> O["Model call through @dembrane/llm"]
  O --> V["observe.ts reports the call: tokens, audio seconds, search lookups"]
  V --> R["Recorder: price it, keep it with payer()"]
  R --> F["Flush, about every second, one transaction"]
  F --> MC["model_call row with account, project, counted, cost"]
  F --> FU["free_usage ai_spend_micro_eur += cost"]
  FU --> C["Next requireAiBudget reads it"]
```

### Wie betaalt: de payer-scope

`withPayer(payer, fn)` en `payer()` in `packages/observability/src/payer.ts` houden een AsyncLocalStorage-payer naast de correlatiecontext. Die is alleen voor metering, nooit voor toegangscontrole. Een payer is een verwijzing (`project`, `conversation`, `chat`, `agent_run`, `report`, `canvas`, `verify_artifact`, `popcorn_loop`, `analysis_run` of `workspace`, met een ID) of `{ internal: "<reason>" }`.

- **API**: `payerMiddleware` (`apps/api/src/middleware/payer.ts`) geeft elk verzoek een scope op basis van de eerste routeparameter, in de volgorde `project_id`, `conversation_id`, `chat_id`, `run_id`, `report_id`, `canvas_id`, `artifact_id`, `loop_id`, `workspace_id`. Sommige parameters betekenen op verschillende routes verschillende ID's: `run_id` is een `analysis_run` onder `/api/v2/bff/analysis/` en een `agent_run` onder `/api/agentic/runs/` (en elders niets); `canvas_id` is het ID van `project_report` van het canvas, dus die betaalt als `report` (de soort `canvas` is het ID van `agent_loop` van de canvastaken); een `report_id` onder `/api/v2/feedback/` is een feedbackmelding en noemt geen payer. Routes die via de body adresseren (Verifiëren genereren, runs van de assistent, chats aanmaken, voorbeeld van een canvas, spraakinvoer) pakken hun AI-deel zelf in `withPayer`.
- **Taken en workflows**: `defineJob(name, schema, { payer: (payload) => ... })`. `wrap` van de wachtrij draait de handler binnen die scope voor `work()` en `workflow()`, herstel door DBOS inbegrepen. Een taak kan in een ander proces draaien dan het verzoek dat hem in de wachtrij zette, dus er gaat niets mee. Taken die over projecten heen gaan, krijgen een scope per item: de inhaalslag voor samenvattingen per gesprek, popcorn per lus.
- **Intern**: demo's bouwen door staff (`demo_build`), spraak zonder project en zonder werkruimte, en ontwikkeltools. Vastgelegd als `payer = 'internal'`, nooit in rekening gebracht.

Een aanroep buiten elke scope wordt bewaard met `payer = 'unattributed'` en één keer per operatie per proces gelogd ("model call without a payer"). Dat is een fout. De tests vangen het (hieronder); in productie toont het overzicht voor staff de niet-toegewezen uitgaven en stuurt de dagelijkse samenvatting een AI-kostenalert als het aandeel van gisteren boven 1% komt.

### Wat de observer meldt

`packages/llm/src/observe.ts` ziet elke chat-, stream-, embedding- en spraakaanroep (`FallbackModel` en `observedEmbedding`). Naast invoer- en uitvoertokens meldt die gecachete invoer, redeneertokens en audio-invoertokens, audioseconden voor spraak naar tekst en zoekopdrachten via Google Search voor grounding.

- Een stream die fout gaat of wordt geannuleerd (iemand drukt op stop), houdt het gebruik dat de aanbieder al stuurde. Stuurde die niets, dan schat de observer het en markeert de rij `usage_estimated`: tekstinvoer met tiktoken cl100k, audio-invoer uit de duur, uitvoer uit de tekst die tot dan is gestreamd. Denktokens worden nooit gestreamd, dus het redeneren van een geannuleerde aanroep wordt te laag geteld.
- Een generate-aanroep die mislukt nadat de aanbieder die accepteerde, wordt op dezelfde manier geschat. Een aanroep die is geweigerd voordat die de aanbieder bereikte, kost niets.

### De recorder

`modelCallRecorder` in `packages/metering/src/index.ts` prijst elke aanroep als die wordt waargenomen, bewaart die met de payer, en schrijft ongeveer eens per seconde weg. Eén transactie per keer wegschrijven (`modelCallTable`):

1. Herleid payer-verwijzingen naar een project of werkruimte (`resolve.ts`), en dan naar het account dat betaalt (`payingAccountsFor*`). 60 seconden gecachet.
2. Zet `billing_account_id`, `project_id`, `counted` en `payer` (`account`, `internal` of `unattributed`) op elke rij en voeg die in `model_call` in.
3. Tel de kosten van elk account op in `free_usage` (`ai_spend_micro_eur`) onder `periodStart(second, tier, downgradedAt)`. Uitgaven worden per payer en UTC-seconde opgeteld, zodat een aanroep zelfs seconden na een downgrade in de gratis periode landt. Niet-getelde (voorbeeld) en interne uitgaven worden overgeslagen.

Het maandtotaal wordt in dezelfde transactie geschreven als de rijen. Ligt de database plat, dan gaan rijen terug in de buffer (maximaal 2.000; de oudste vallen weg met een luide log), maar de totalen per account worden nooit weggegooid en worden geschreven als die terug is. Tijdens een storing houdt de map met niet-opgeslagen uitgaven één regel per payer per seconde met uitgaven, ook nooit weggegooid. Rijen kunnen verloren gaan; geld niet. Een crash verliest hooguit de seconde die nog niet was weggeschreven. Een schrijfactie die trager is dan de interval, houdt de volgende nooit op. `flush()` blijft schrijven (tot 5 rondes) tot er niets meer wacht, en komt nooit terug terwijl er nog een schrijfactie loopt, van zichzelf of van een timer, zodat aanroepen die tijdens de laatste schrijfactie binnenkomen ook worden gehouden. API en worker wachten erop bij het afsluiten voordat ze de databasepool sluiten. Zolang het prijsboek nog leeg is, wordt een aanroep met gebruik vastgehouden, nooit geschreven met kosten die uit geen prijzen zijn berekend.

## Prijzen

| Onderdeel | Waar | Doet |
|---|---|---|
| Overschrijvingen | `packages/metering/prices/overrides.json` | Met de hand bijgehouden en wint altijd. Koppelt elk ingesteld model aan de sleutel op models.dev (`google-vertex/<id>`), en bevat handprijzen: Vertex `text-embedding-004` en grounding via Google Search per zoekopdracht. Een test faalt als een ingesteld model geen regel heeft. `loadOverrides` weigert een onbekende sleutel, een eenheidsprijs die geen getal of null is, en een handprijs zonder eenheid boven 0, zodat een typfout een eenheid niet op 0 kan prijzen. |
| Prijzer | `priceCall` in `prices/pricer.ts` | Tekst-, gecachete, audio- en uitvoertokens tegen hun eenheidsprijzen, plus audioseconden en zoekopdrachten. Boven de drempel voor lange context van een model gelden de lange prijzen voor de hele aanroep. Dollars worden omgerekend tegen de bewaarde koers. Rondt naar boven af op hele micro-euro's. |
| Ontbrekende prijs | `priceCall`; `modelCallRecorder` | Belast met de duurste prijs die er is voor dezelfde eenheid en gemarkeerd als `price_missing`. De recorder logt `metering.price_missing` en stuurt een AI-kostenalert met het model en de dienst, de eerste keer dat elk proces het zonder rij prijst. Replica's van één dienst sturen dezelfde tekst, dus sam plaatst het hooguit één keer per dag per dienst. |
| Prijsboek | `priceBook` in `prices/store.ts` | Elk proces houdt de nieuwste rij in `ai_price` per model en de wisselkoers in het geheugen, herladen na elke synchronisatie en elke 5 minuten. Een aanroep prijzen leest nooit de database. |
| Dagelijkse synchronisatie | `syncPrices` in `prices/sync.ts`, taak `metering.price-sync` | Downloadt models.dev (`MODELS_DEV_URL`), houdt alleen ingestelde modellen, past de overschrijvingen toe, en voegt alleen een nieuwe rij in `ai_price` in als een eenheidsprijs veranderde. Een prijs die verdwijnt of op nul komt, wordt geweigerd en de laatste goede blijft. Een mislukte download verandert niets. Leest de referentiekoers van de euro van de ECB (`ECB_RATES_URL`) in `ai_fx_rate`, en houdt bij een fout de laatste goede koers. Een koers buiten 0,5 tot 2 EUR per USD wordt geweigerd: de laatste goede koers blijft, met een foutlog (`metering.fx_rejected`) en een alert. Een beweging van meer dan 2% ten opzichte van de laatst bewaarde koers stuurt een alert. De eerste bewaarde prijs van een model stuurt er geen (een nieuwe previewdatabase zou op elk model alarm slaan); latere prijswijzigingen wel. |
| Controle bij het starten | `priceStartup` in `prices/sync.ts`, vanuit `main.ts` van API en worker | Wacht op `book.reload()`. Heeft een ingesteld model (modelgroepen, transcriptieprofielen, embeddings) geen bewaarde prijs, zoals na een deploy die er een toevoegt, start dan op de achtergrond een synchronisatie. Elk ingesteld model dat daarna nog geen prijs heeft, wordt als fout gelogd en als alert verstuurd (`missingPriceText`), met de oplossing: een regel in de overschrijvingen voor een model dat niet in `overrides.json` staat, de volgende synchronisatie als models.dev niet kon worden gelezen of de synchronisatie mislukte, een handprijs als models.dev het model niet noemt. De alert zegt dat aanroepen worden vastgehouden als er helemaal geen prijzen zijn bewaard, en anders worden belast tegen de hoogste bekende prijs. |
| Alerts | `postCostAlert` in `alerts.ts`, gekoppeld in `main.ts` van API en worker | Eén regel per alert: elke prijswijziging ("Large change: " boven 3x of onder een derde), geweigerde prijzen, een geweigerde ECB-koers of een koersbeweging, een mislukte synchronisatie bij het starten, ontbrekende prijzen, de alert voor niet-toegewezen uitgaven en de alert voor uitgaven van een account. Elk wordt gelogd (`metering.cost_alert`). Met de inbox van sam ingesteld en `SAM_INBOX_SCOPE=all` (productie, staging) wordt die ook in de wachtrij gezet als één bericht `dembrane_ai_cost_alert_v1`, `{"text": ..., "day": "YYYY-MM-DD"}`, op dezelfde bezorging met nieuwe pogingen als meldingen over overschrijding, en sam plaatst het in #gen-engineering onder de omgeving van de afzender. Het bericht-ID is de UTC-dag en een hash van de tekst, dus een nieuwe poging is hetzelfde bericht en twee verschillende alerts delen nooit een ID. sam gooit ook elke payload weg die die in de laatste 30 dagen bezorgde, wat het ID ook is; de dag in de payload beperkt dat tot dezelfde dag. Dezelfde regel wordt dus hooguit één keer per UTC-dag geplaatst: een nieuwe run, een nieuwe deploy of een andere replica die dag krijgt `duplicate` als antwoord en wordt niet geplaatst, en de volgende dag wordt die opnieuw geplaatst als die nog geldt. Zonder de inbox (lokaal, previews) worden alerts alleen gelogd. Een tekst van meer dan 3.000 tekens wordt daarop afgekapt. |

De kosten van een aanroep liggen vast als die wordt vastgelegd. Latere prijswijzigingen herschrijven nooit eerdere uitgaven.

Vergelijken met de echte rekening is een handmatige stap: de eerste drie maanden maandelijks, daarna per kwartaal, vergelijk de totalen per aanbieder van vorige maand op de pagina "AI-kosten" voor staff met de factuur van Google (Vertex AI, kosten voor tegoeden). Een verschil van meer dan ongeveer 5% betekent dat de prijzen of de registratie moeten worden verbeterd.

## De 402 en het dashboard

Elke weigering is `freeLimitError(limit, params)` uit `allowance/src/errors.ts`: een `PaymentRequiredError` met de code `billing.tier_limit`. Een weigering op het AI-budget is:

```json
{
  "code": "billing.tier_limit",
  "params": { "limit": "ai_budget" },
  "detail": { "percent": 100, "resets_at": "2026-12-01T00:00:00.000Z", "error": "FREE_TIER_LIMIT", "limit": "ai_budget", "upgrade_cta_tier": "changemaker" }
}
```

Die bevat geen euro's: de body bereikt de browser. Andere limieten hebben eigen velden in `detail` (`used` en `cap`, `remaining_seconds`, `file_seconds` en `limit_seconds`, of `org_id`).

De momentopname van het gratis tegoed (`allowanceSnapshot` in `snapshot.ts`, `GET /api/v2/workspaces/:workspace_id/free-allowance`) geeft `audio_seconds`, `projects` en `ai: { percent_used, exhausted, unlimited, enforced } | null` terug. `enforced` is onwaar zolang staff de controle heeft uitgezet (`ai_budget_enforce` = 0); `exhausted` is dan altijd onwaar. Het blok `free_tier` in het lezen van de werkruimte is `{ active, ai_percent_used, ai_exhausted }`.

In `dembrane/frontend/src`:

| Wat | Waar |
|---|---|
| De 402 lezen | `isFreeTierLimitError`, `freeLimitDetails`, `aiBudgetDetails`, `portalRecordingRefusal` en `recordingStopOf` in `lib/freeTier.ts`. Elke 402 met `limit: "ai_budget"`, vanaf elke plek, wordt herkend. |
| De AI-pop-up | `AiBudgetWall` en `useAiBudgetWall` (`components/workspace/AiBudgetWall.tsx`). Eén muur (`WallKey` `ai_budget`) voor elke AI-actie; `aiActionLine` in `gateWalls.ts` noemt de geprobeerde actie. Die opent `UpgradeModal`, de ene korte upgradevraag die aanbiedt om verder te gaan op dembrane.com; `aiBudgetHandover` in `gateWalls.ts` schrijft de titel ("De AI voor deze maand is op") en de inleiding (de geprobeerde actie, dan de resetdag in UTC). Zolang het budget nog ruimte heeft (`usedUp` onwaar, de banner bij 80%), heeft die een titel over het maandelijkse AI-tegoed van het gratis abonnement en noemt die geen actie. Geopend als het op is zonder geweigerde actie (de banner van de tegoedkaart), begint de inleiding met dat je op het gratis abonnement zit met een maandelijks AI-tegoed, in plaats van met een poging. `openFor` roept ook `invalidateFreeAllowance` aan, zodat de meter en banners elke weigering bijhouden. De gebeurtenissen van de vraag bevatten `ai_action`. |
| Limieten van voorbeeldprojecten | `SampleCapWall` (`components/workspace/SampleCapWall.tsx`): een eigen `WallKey` `sample_cap`, nooit die van het AI-budget. Die opent `UpgradeModal` met de titel van `sampleCapHandover` over 10 vragen (het getal is de `cap` die de 402 van chat_turns meegeeft, 10 als die ontbreekt) of één rapport in voorbeeldprojecten, en de inleiding om een eigen project te maken om door te gaan. Geen regel over een poging en niets over het AI-tegoed. |
| Andere muren | Een `WallKey` per limiet in `components/workspace/gateWalls.ts`, geopend via `UpgradeModal` in `components/workspace/FeatureGate.tsx` |
| De meter | `useFreeAllowance` leest de momentopname. `FreeAllowanceCard` op de instellingenpagina van de werkruimte toont audio, "AI deze maand" als percentage (begrensd op 100) en projecten. Geen percentage voor een account zonder limiet. Roep `invalidateFreeAllowance` aan na AI-werk. |
| Banners | `FreeAllowanceBanner` met `feature="ai"` bij een nieuwe chat, het rapportformulier, de kaartpagina en de tegoedkaart: vanaf 80% (inclusief) waarschuwt die dat ook het opnemen stopt; op nul zegt die dat AI-functies en nieuwe opnames zijn gepauzeerd. Die toont niets zolang `ai.enforced` onwaar is. `AudioUsedUpNotice` op de projecthome en het paneel met gesprekken toont `feature="ai"` als de AI op is en `feature="audio"` als de uren op zijn. `AiBudgetNotice` bij popcorn en presenteren, en `MapFreeNotice` bij presenteren als de kaart wordt getoond, als `ai_budget.exhausted`. `ChatTurnLimitCard` voor de beurtlimiet van een voorbeeldproject; de knop opent `SampleCapWall`. |
| Spraak | `useVoiceTranscription` stuurt `project_id`, anders `workspace_id` en het doel. De microfoon in de chat staat aan op gratis; een 402 opent de AI-pop-up. Het inspreken bij een probleemmelding (`ReportIssueModal`) stuurt alleen `workspace_id` en `issue_report`, zodat iemand die een project bekijkt niet wordt geweigerd omdat `project:update` ontbreekt. |
| Opnemen | `useProjectRecording` en `RecordingPausedNotice` bij een project dat niet het opnameproject is. De uploadzone controleert vooraf lengtes met `readMediaSeconds` en `precheckUploads`; `uploadRefusalMessage` verwoordt een geweigerd bestand, een weigering `ai_budget` met de resetdag van het tegoed. |
| Portal | `NotTakingRecordings` (noemt nooit abonnementen), `WrapUpModal` bij `recording_stop` (`ai_budget` leest zoals de urenlimiet) of de gesprekslimiet, `AiUnavailableText` ("Nu niet beschikbaar", `src/portal/components/AiUnavailable.tsx`) bij Verifiëren en Verkennen als `is_ai_available` onwaar is, of als de server `portal.ai_unavailable` antwoordt (`isAiUnavailableError`) |

`useAllowanceApplies` behandelt voorbeeldprojecten als vrijgesteld. `audioUsedUp` telt minder dan 60 seconden over als op, gelijk met de meldingstaak.

## Staff

- `GET /api/v2/admin/free-limits` en `PUT /api/v2/admin/free-limits/:key` in `staff/src/routes.ts`. Een waarde is een heel getal van 0 tot een maximum per sleutel: `ai_budget_micro_eur` tot 1.000.000.000 (EUR 1.000), `ai_budget_enforce` 0 of 1, de andere 10.000.000.
- `PUT /api/v2/admin/billing-accounts/:account_id/ai-budget` met `{ amount_micro_eur, unlimited, until }` zet de overschrijving (bedrag 0 tot EUR 1.000; `until` een ISO 8601-dag of datum en tijd, in de toekomst, op een echte kalenderdag: `2027-02-30` is een 400). De audit legt vast wat er is bewaard, dus `unlimited` legt geen bedrag vast. `DELETE` op hetzelfde pad wist het.
- `GET /api/v2/admin/ai-costs?month_offset=0|1` (`staff/src/ai-costs.ts`): kosten per factuuraccount op elk niveau, met `by_feature` en `by_model`, het budget en percentage van de gratis accounts, accounts zonder limiet gemarkeerd, `unattributed_micro_eur` en `by_provider`. Beide maanden lezen `ai_spend_daily` voor de dagen die al zijn samengevat en `model_call` voor de dagen die nog niet zijn samengevat, dus geen aanroep telt twee keer. De kosten van een account dat omlaag ging, tellen beide periodes van de maand op; de budgetvelden lezen alleen de gratis periode. Een zacht verwijderd account (`deleted_at` gezet) is nog steeds een rij, met `deleted: true`; de pagina markeert het als "Verwijderd".
- Alle vragen `staff:set_tier`. Elke lees en wijziging wordt in `staff_audit_event` geschreven (`free_limit.read`, `free_limit.update`, `billing_account.ai_budget.set`, `billing_account.ai_budget.clear`, `ai_costs.read`). `tier_limit.updated_by` houdt bij wie een limiet het laatst wijzigde.
- Schermen: `FreeLimitsPanel` op `/admin/free-tier-limits` (audio in minuten, het budget in euro's met twee decimalen, de noodschakelaar), `AiBudgetEditor` in de accountacties, `AiCostsPanel` op `/admin/ai-costs`. "Tot" in de editor is de laatste dag op het budget, inclusief: die bewaart 00:00 UTC van de dag erna. De vroegste dag is de UTC-datum van vandaag. De pagina met AI-kosten toont dezelfde laatste gedekte dag.
- Een opgeslagen limiet wist de cache van de limieten in het proces dat hem leverde. Andere processen pakken hem binnen een minuut op. Een overschrijving geldt bij de volgende controle.
- De lijst met risico's bevat gratis werkruimtes die op hun maandelijkse audiolimiet zitten.

## Achtergrondtaken

| Taak | Elke | Werk voor het gratis niveau |
|---|---|---|
| `billing.free-audio-out` | 5 minuten | Laat de beheerders van een gratis account één keer per periode weten dat de opname-uren van de maand op zijn: een melding `FREE_AUDIO_OUT` en een e-mail. Draait alleen met `BILLING_CUSTOMER_JOBS=on` (standaard `off`). |
| `billing.free-ai-out` | 5 minuten | Hetzelfde voor het AI-budget: één keer per periode (`notice:ai_out`), een melding `FREE_AI_OUT` en de e-mail "{name} heeft het AI-budget van deze maand verbruikt". Slaat accounts zonder limiet en de noodschakelaar over. Dezelfde bewaking met `BILLING_CUSTOMER_JOBS`. |
| `metering.price-sync` | dagelijks, 03:15 UTC | De synchronisatie van prijzen hierboven. Draait ook bij het starten als een ingesteld model geen bewaarde prijs heeft. |
| `metering.spend-rollup` | dagelijks, 00:30 UTC | Vat de laatste 3 volledige UTC-dagen van `model_call` samen in `ai_spend_daily` (aanroepen, tokens en euro's per dag, account, payer, functie en model; vervangt die dagen, dus het is idempotent en een gemiste run herstelt zich). Vult ook elke oudere dag aan die aanroepen heeft maar geen totalen. Verwijdert rijen in `model_call` ouder dan 730 dagen (2 jaar) in batches. Stuurt een AI-kostenalert als het niet-toegewezen aandeel van gisteren boven 1% komt. Logt de uitgaven van deze maand per organisatie, account, aanbieder en model (`metering.account_spend`). |
| `metering.spend-alert` | elke 15 minuten | Stuurt één keer per account en UTC-maand een AI-kostenalert als de modelkosten van de maand `AI_SPEND_ALERT_PRICE_PERCENT` (50) van de maandprijs van het account bereiken: de lijstprijs van het niveau voor de plekken min de korting, voor accounts die betalen (`mollie` of `offline`, `active` of `past_due`, geen proef). Accounts zonder zo'n prijs worden op dezelfde manier beoordeeld tegen `AI_SPEND_ALERT_FALLBACK_MONTHLY_EUR` (200) per maand. Logt `metering.account_spend_alert`. Alleen alerts: er wordt geen modelaanroep tegengehouden. |
| `reports.backfill-scheduled` | 5 minuten | Draait ook `failStuckReports`: concepten die geen voorbeeld zijn, op elk abonnement, ouder dan 2,5 uur eindigen met een fout (`GENERATION_DID_NOT_FINISH`). Er wordt niets teruggegeven. |
| `popcorn.reconcile-ticks` | 1 minuut | Draait ook `settleStuckRuns`, dat runs die een gratis tick van voor het budget op `running` liet staan, met een fout beëindigt. |
| `conversations.chunk` | per stuk | `prepare` telt ongemeten live stukken met `meterLiveChunk`. |

`ai_spend_daily` wordt voorgoed bewaard, zodat de kostengeschiedenis het opruimen van rijen na 2 jaar overleeft. De view `obs.day_ai_spend` van Grafana leest die; de kortere views met aanroepen in `obs` blijven op `model_call`.

## Wijzigingen aan de database

```mermaid
erDiagram
  billing_account ||--o{ free_usage : "uses per period"
  billing_account |o--o| project : "recording_project_id"
  billing_account ||--o{ model_call : "pays for"
  billing_account ||--o{ ai_spend_daily : "daily totals"
  ai_price ||--o{ model_call : "price_id"
  tier_limit {
    text tier PK
    text key PK
    bigint value
    uuid updated_by
  }
  free_usage {
    uuid billing_account_id PK
    timestamptz period_start PK
    text key PK
    bigint amount
  }
```

`model_call` krijgt `provider`, `billing_account_id`, `project_id`, `payer`, `counted`, `cached_input_tokens`, `audio_input_tokens`, `reasoning_tokens`, `audio_seconds`, `search_queries`, `usage_estimated`, `price_missing`, `cost_micro_eur` en `price_id`. `ai_price` bevat de eenheidsprijzen van elk model met de datum waarop ze ingingen en de bron (`models.dev` of `override`); `ai_fx_rate` de dagelijkse koers van dollar naar euro. `conversation.ai_stopped_at` bevat wanneer een live opname de stop van het AI-budget kreeg. `conversation_chunk.audio_seconds` bevat wat een stuk telde.

Stempels uit de oude tellingen staan nog op hun rijen en worden niet meer geschreven: `project_chat.free_period_start`; `free_period_start` en `free_account_id` op `project_report`, `agent_loop_run` en `analysis_run`.

| Migratie | Doet |
|---|---|
| `0028_expand_free_tier_allowance` | Maakt `free_usage` en `tier_limit` aan. |
| `0029_expand_clear_over_cap` | Wist elke stempel `is_over_cap` die de uitgefaseerde vergrendeling achterliet. |
| `0030_expand_free_tier_recording` | Voegt `billing_account.recording_project_id` en `conversation_chunk.audio_seconds` toe. |
| `0031_expand_free_limit_keys` | Verwijdert uitgefaseerde sleutels van limieten en gebruiksrijen van `popcorn_sessions`. |
| `0032_expand_free_chat_period` | Voegt `project_chat.free_period_start` toe. |
| `0033_expand_free_report_period` | Voegt `project_report.free_period_start` toe. |
| `0034_expand_free_popcorn_run` | Voegt `agent_loop_run.free_period_start` toe. |
| `0035_expand_free_tier_launch_backfill` | Telde de audio, chats, rapporten, kaarten en popcornanalyses van de lanceringsperiode in `free_usage`. |
| `0036_expand_free_account_stamp` | Voegt `free_account_id` toe aan `agent_loop_run` en `project_report`, en vult die op rijen met een stempel. |
| `0037_expand_free_analysis_run` | Voegt de stempelkolommen toe aan `analysis_run`, plus indexen voor de sweep van vastgelopen popcornruns en het terugbetalen van mislukte runs. |
| `0046_expand_ai_spend` | Voegt de kostenkolommen van `model_call`, `ai_price`, `ai_fx_rate` en `ai_spend_daily` toe. Geen nieuwe index op `model_call`. Vult `ai_budget_micro_eur` (5.000.000) en `ai_budget_enforce` (1). |
| `0047_expand_ai_spend_views` | Maakt `obs.day_ai_spend` aan. |
| `0048_expand_ai_recording_stop` | Doet niets (`SELECT 1`): `conversation.ai_stopped_at` is verhuisd naar 0049. |
| `0049_expand_retire_free_counts` | Verwijdert de grootboekrijen `chats`, `reports`, `maps` en `popcorn_analyses` en hun vijf sleutels in `tier_limit`, voegt dan `conversation.ai_stopped_at` toe en als laatste de kolommen voor de overschrijving op `billing_account`. De drukke tabellen komen bewust als laatste: alle openstaande migraties draaien in één transactie, dus de enige vergrendeling waarop wordt gewacht terwijl er een wordt vastgehouden, is die van `billing_account`. `migrate` probeert de hele run opnieuw bij een lock-timeout (55P03) of een deadlock (40P01). Veilig om twee keer te draaien. |

## Uitrollen

- De app `migrate` draait alle openstaande migraties in één transactie met `lock_timeout` op 5 seconden. Een lock-timeout draait de hele run terug, en die wordt tot 3 keer opnieuw geprobeerd (`packages/db/src/migrate.ts`).
- `0035` is veilig om twee keer te draaien. De inserts houden bij een conflict het grootste bedrag, en die zet alleen een stempel op rijen die er nog geen hebben.
- Elk gratis account begint bij de lancering met een volledig budget: er is geen backfill van uitgaven.
- Blokkeert het budget mensen per vergissing, zet `ai_budget_enforce` dan op 0 op de pagina met gratis limieten voor staff. Geen deploy, geen Argo-synchronisatie.

## Een nieuwe limiet toevoegen

1. Voeg de sleutel en de standaard toe aan `LIMIT_KEYS` en `FREE_LIMIT_DEFAULTS` in `allowance/src/limits.ts`, en het maximum aan `KEY_MAX` in `staff/src/routes.ts` als dat niet 10.000.000 is. Voeg die toe aan `FreeLimitKey` in `hooks/useFreeLimits.ts` en geef die een label en eenheid in `FreeLimitsPanel`.
2. Is het een maandelijkse telling, voeg dan een grootboeksleutel toe aan `USAGE_KEYS` (`ledger.ts`) en een meter aan `allowanceSnapshot` (`snapshot.ts`) en het type `FreeAllowance` in de frontend.
3. Voeg de naam van de 402 toe aan `FreeLimitName` (`errors.ts`) en aan `FreeTierLimit` in `lib/freeTier.ts`. Voeg die toe aan de beschrijving van `billing.tier_limit` in `core/src/catalog/billing.ts` en draai `pnpm errors:sync` in `dembrane/frontend`.
4. Dwing die af waar het werk begint. Bepaal het account met `allowanceForCountedProject` (of `allowanceForWorkspace`). Neem binnen `withAllowanceLock` in dezelfde transactie als de rij van het werk. Gooi `freeLimitError` bij een weigering.
5. Voeg een `WallKey` toe met de popover- en actieregels in `gateWalls.ts`, vang de 402 met `isFreeTierLimitError`, en roep `invalidateFreeAllowance` aan na een uitgave.
6. Schrijf integratietests naast de namespace: twee keer nemen tegelijk, de maandgrens, betaalde en voorbeeldprojecten onaangeroerd.
7. Een nieuwe kolom is een expand-migratie. Genereer die met `bun run db:generate`.

Een nieuwe AI-functie heeft geen nieuwe limiet nodig. Roep `requireAiBudget` aan voor de eerste modelaanroep, draai die binnen een payer-scope (een routeparameter die de middleware kent, `withPayer`, of de optie `payer` van een taak), en open `AiBudgetWall` met een `AiAction` bij de 402. Plekken voor opnemen en uploaden tellen ook als aanroepplekken: een upload die is geweigerd voor `ai_budget`, moet dat zeggen (`uploadRefusalMessage`). Een functie die alleen betaald is, heeft helemaal geen controle nodig; de aanroepen worden nog steeds vastgelegd.

## Tests controleren wie voor AI betaalt

Elke AI-aanroep draait binnen een payer-scope (`withPayer` uit `@dembrane/observability`): API-routes en taken zetten die waar het werk begint. De testfakes in `@dembrane/llm` (`fakeModels`, `fakeLanguageModel`, `FakeCompleter`, `FakeEmbedder`) leggen de payer van elke aanroep vast. Een preload (`dembrane/platform/bunfig.toml` laadt `scripts/test-preload.ts`) laat elke test falen die een aanroep deed zonder payer, of waarvan de modelobserver een fout had. Een test die via een route of taak een model bereikt en zo faalt, heeft een ingangspunt zonder scope gevonden, dus verbeter het ingangspunt. Een test die een interne functie direct aanroept, pakt die aanroep in `withPayer` in, met de payer die het echte ingangspunt zou zetten. De preload draait alleen als tests starten vanuit `dembrane/platform`, zoals `bun test --parallel` van CI doet. Draai je de tests van een package vanuit de eigen map, dan wordt de controle overgeslagen, dus alleen CI is daarvoor betrouwbaar.

## Gerelateerd

- [Architectuur](./architecture.nl-NL.md)
- [Het datamodel](./data-model.nl-NL.md)
- [De verwerkingspipeline](./processing-pipeline.nl-NL.md)
- [Achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md)
- [Chat en de assistent](./chat-and-agent.nl-NL.md)
- [Deployment en releases](./deployment-and-releases.nl-NL.md)
- [Abonnementen en facturatie](../../features/tiers-and-billing.nl-NL.md)
- [Abonnementen en kortingen, voor staff](../staff/discounts-trials-and-tiers.nl-NL.md): de pagina met gratis limieten en het AI-budget per account
- [Gebruik, facturatie en betalingen, voor staff](../staff/usage-and-billing-rollup.nl-NL.md#ai-kosten): de pagina met AI-kosten
