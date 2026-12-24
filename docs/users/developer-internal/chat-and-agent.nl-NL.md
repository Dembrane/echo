---
title: Chat en de assistent
description: Hoe gewone chat en de assistent werken in de code. De packages chats en agentic, waar een antwoord en een beurt draaien, de tools en limieten van de assistent, en de bestanden om te lezen.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:3f3ac58334406ab87799231332a42bc2ff775cee80176cdc72403d72a5f5dc03
---

# Chat en de assistent

"Stel vraag" in het dashboard heeft twee codepaden. Gewone chat is de namespace `chats`: de API streamt een antwoord over de volledige transcripten van de gesprekken die een host toevoegde. De assistent is de namespace `agentic`: een lus die tools gebruikt en binnen de worker als package draait. Er is geen aparte agentdienst.

Wat een host ziet, lees je bij [chat en Stel vraag](../../features/chat-and-ask.nl-NL.md).

Hosts in de [proef met de privékaart](./private-map-release.nl-NL.md) kunnen “Stel vraag” naast een projectpagina openhouden. “Vraag hierover” zet een vraag klaar en toont de brongesprekken. Bij het verzenden zoekt de API de geselecteerde punten of citaten opnieuw op, controleert de toegang tot het project en voegt de gesprekken toe aan de chat. Het model kan de volledige transcripten van de toegevoegde gesprekken gebruiken.

Met de snelkoppelingen open je Popcorn, de heatmap van belanghebbenden of een opgeslagen weergave zonder een chat te maken. “Help me met mijn sessie” gebruikt de gids voor hosts of aantallen uit `GET /api/v2/bff/conversations/monitor/summary`. Deze acties doen geen beroep op een taalmodel.

## De twee paden

| | Gewone chat | De assistent |
|---|---|---|
| Naam in het dashboard | "Specifieke details" | "Agentic" (bèta) |
| `project_chat.chat_mode` | `deep_dive` | `agentic` |
| Package | `packages/chats` | `packages/agentic` |
| Waar het model draait | In de API, binnen het verzoek | In de worker, als duurzame workflow |
| Wat het model leest | De volledige transcripten van de toegevoegde gesprekken | Wat het met tools ophaalt |
| State | `project_chat`, `project_chat_message` | De chattabellen, plus `project_agentic_run` en `project_agentic_run_event` |
| Overleeft een gesloten pagina | Nee. De open pagina bewaart het antwoord als het klaar is. | Ja. De beurt draait op de server. |

Een derde modus, `overview`, staat nog bij oudere chats. Die chats gaan nog open, en niets maakt een nieuwe aan. De modus van een chat wordt één keer gezet en kan niet worden gewijzigd. Nieuwe chats beginnen als "Specifieke details", en een host kiest vanaf het scherm Stel vraag voor de assistent.

Beide paden vragen de policy `chat:use` op het project. Zie [rollen en beleid in de code](./roles-and-policies.nl-NL.md). Op het gratis niveau controleren beide het AI-budget van het account voor de beurt (`requireAiBudget`), en de assistent controleert het opnieuw voor elke stap. De eerste stap slaat de controle alleen over als het bericht van de host minder dan 30 seconden eerder is toegelaten, zodat een run die lang na het aanmaken start, wordt gecontroleerd voor er een modelaanroep is. Er is geen telling van chats of beurten; een voorbeeldproject houdt de limiet van 10 beurten. Zie [het gratis abonnement in de code](./free-tier.nl-NL.md).

## Gewone chat

- Het antwoord is `POST /api/chats/:chat_id`, in `packages/chats/src/reply.ts`. Het streamt tekst. Een chat `agentic` wordt daar geweigerd.
- Het model krijgt de volledige transcripten van de toegevoegde gesprekken, hun goedgekeurde verificatie-artefacten, en de naam, taal, context en kernbegrippen van het project. Er is geen ophaalstap en geen automatische keuze van gesprekken.
- Het contextbudget is 80% van 1.048.576 tokens, gedeeld door alle toegevoegde gesprekken (`MAX_CHAT_CONTEXT_LENGTH` in `packages/chats/src/tokens.ts`). Een gesprek dat er niet in past, wordt overgeslagen.
- Het bericht van de host wordt eerst bewaard en weer weggehaald als het antwoord mislukt. Het antwoord zelf wordt door het dashboard geschreven via de chat-BFF (`/api/v2/bff/chat-messages`) als de stream eindigt.
- Antwoorden draaien op de modelgroep `multi_modal_pro`. Chattitels en vervolgsuggesties draaien op `text_fast` (met denken uit voor titels).
- Eén antwoord mag 300 seconden duren.
- De poort voor het gratis niveau is `freeChats` in `packages/chats/src/free.ts`: de controle van het AI-budget (voorbeelden slaan die over) en de limiet voor voorbeeldprojecten uit `packages/chats/src/tiers.ts` (`FREE_TIER_MAX_SAMPLE_USER_TURNS`). Een mislukt antwoord haalt het bewaarde bericht weg (`undoTurn`).

## De assistent

### Hoe een beurt draait

1. Het dashboard maakt een run aan met `POST /api/agentic/runs`, of voegt een bericht toe met `POST /api/agentic/runs/:run_id/messages`. Deze routes schrijven alleen de kant van de host.
2. Het dashboard opent `POST /api/agentic/runs/:run_id/stream`. Voor een run in de wachtrij zet dat de taak `agentic.turn` in de wachtrij. Hooguit één taak per run en beurt staat in de wachtrij of draait, dus twee tabbladen of een nieuwe verbinding starten de beurt één keer.
3. De worker maakt van de taak een duurzame workflow. Elke modelstap wordt vastgelegd, dus een beurt waarvan de worker uitvalt, wordt elders hervat bij de eerste onafgemaakte stap.
4. De beurt voegt gebeurtenissen toe aan `project_agentic_run_event` en publiceert ze. De streamroute leest ze terug als server-sent events, dus een pagina die opnieuw verbindt, gaat verder vanaf het laatste volgnummer.
5. `POST /api/agentic/runs/:run_id/stop` stopt een run.

Alleen wie een run startte, kan die volgen, voortzetten of stoppen.

Eindigt een run en heeft niemand de chat open, dan krijgt wie de vraag stelde een melding in de app.

### De lus

- De agent is gebouwd op `streamText` van de AI SDK, in `packages/agentic/src/agent/agent.ts`.
- Die draait op de modelgroep die `AGENTIC_MODEL_GROUP` noemt, standaard `multi_modal_pro`.
- Eén beurt mag 600 seconden duren (`AGENTIC_RUN_TIMEOUT_SECONDS`). Een worker draait 8 beurten tegelijk (`AGENTIC_TURN_CONCURRENCY`). De planning `agentic.stuck-runs` houdt vastzittende runs in de gaten en geeft ze vrij als `RELEASE_STUCK_AGENT_RUNS` aan staat.
- Veiligheidsgrenzen: 150 toolaanroepen per beurt en 1.500 per run. De tools voor plan en voortgang tellen niet mee. De eigen herhalingsbewaking van de agent beëindigt een beurt die op hol slaat meestal eerder.
- Elke stap stuurt de beurt tot dan toe opnieuw mee. De assistent kort resultaten van minstens 4.000 tekens van vóór de laatste zoekactie in tot één regel met de tool, de argumenten, de deelnemer en de omvang van het resultaat. Plannen en voortgang melden tellen niet mee als zoekactie. Fragmenten behouden de citaten. De assistent kan elk ingekort resultaat per beurt twee keer opnieuw lezen. Het dashboard toont de volledige opgeslagen resultaten.
- Als een aanvraag na een zoekactie naar schatting meer dan `AGENTIC_READING_BUDGET_TOKENS` (standaard 60.000) invoertokens bevat, moet de assistent antwoorden met het beschikbare materiaal. Die aanroep krijgt geen tools. Stel de limiet in op `0` om hem uit te schakelen.
- Bij ondersteunde accounts kan `AGENTIC_LOOKUP_MODEL` (standaard `deepseek-v4.1-flash-1017`) de eerste tien stappen tools kiezen tot 30.000 invoertokens per aanvraag. Stel de waarde in op `off` om steeds het hoofdmodel van het account te gebruiken. Dat model verwerkt grotere en latere aanvragen en schrijft het antwoord. Begint het zoekmodel zelf te antwoorden, dan vervalt die tekst en herhaalt het hoofdmodel de stap. Bij een fout neemt de modelgroep het over.
- Geselecteerde gesprekken zijn een focus, geen vooraf geladen inhoud. De assistent leest wat die nodig heeft met tools, dus het contextbudget van gewone chat geldt niet.
- Het eerste bericht van een run bevat de projectnaam, de "Assistent-context" van de werkruimte, de context van het project en het doel van het project.

### De tools

De standaardset bestaat uit 46 tools, of 37 als canvassen uitstaan. Zie
`packages/agentic/src/agent/tools.ts`. Projecten die meedoen aan de proef en
waarvoor de rapportkaart aanstaat, krijgen twee extra tools. Bij elke aanroep
controleert de server de toegang tot de chat en het project, inclusief het recht
om rapporten te maken.

| Groep | Voorbeelden | Wat ze doen |
|---|---|---|
| Gesprekken | `listProjectConversations`, `findConversationsByKeywords`, `listConversationFullTranscript`, `grepConversationSnippets`, `getLiveConversationStatus` | Gesprekken, samenvattingen en transcripten opsommen, doorzoeken en lezen. Live opnames controleren. |
| Documentatie en skills | `listDocs`, `readDoc`, `grepDocs`, `readSkill` | De productdocumentatie en de eigen skillbestanden van de assistent lezen. |
| Project | `getProjectSettings`, `getProjectTags`, `getPortalLink`, `listReports`, `readReport`, `readGoal`, `readChat` | Instellingen, tags, de portallink, rapporten, het projectdoel en eerdere chats lezen. |
| Kaart | `readMap`, `proposeReport` | Per keer maximaal 20 goedgekeurde kernpunten lezen uit de geselecteerde gesprekken of het hele project. Bewerkbare weergaven voorstellen met de huidige bronversies. De host kiest of die de weergaven opslaat, een concept maakt of het rapport publiceert. |
| Voorstellen | `proposeProjectUpdate`, `proposeTagsUpdate`, `proposeCustomVerificationTopic`, `proposeGoal`, `navigateTo` | Een kaart tonen die de host accepteert of negeert. `navigateTo` toont een snelkoppeling naar een pagina. |
| Voortgang | `ack`, `updatePlan`, `sendProgressUpdate` | Het plan en de voortgangsberichten. Een plan heeft hooguit zes stappen. |
| Geheugen | `readMemory`, `remember`, `amendMemory`, `forgetMemory` | Notities over chats heen lezen en bewaren. |
| dembrane-team | `reachOutToDembraneSupport`, `noteInsight` | Opent een supportticket en geeft de link terug (`/support/<id>`), of stelt een notitie op voor het dembrane-team. |
| Canvas | `proposeCanvas`, `editCanvas`, `pauseCanvasLoop` | Canvassen voorstellen, lezen en wijzigen. Alleen als canvassen aan staan voor het project. |

Regels die voor elke tool gelden:

- Een tool handelt met de rechten van de persoon die chat. `packages/agentic/src/agent/data.ts` draait dezelfde serviceoperatie als de bijbehorende route `/api/agentic`, in hetzelfde proces, met de identiteit van de aanroeper.
- Projectinstellingen, tags, verificatieprompts, het projectdoel en een nieuw canvas veranderen alleen via een kaart die de host accepteert. Een kaart met instellingen accepteren vraagt `project:update`.
- Zonder kaart toegepast: de eigen geheugennotities van de assistent, bewerkingen aan een bestaand canvas, en een supportverzoek.
- De assistent heeft geen tool die een rapport genereert, een kaart start of een presentatie wijzigt.
- Oudere toolnamen werken nog als alias (`TOOL_NAME_RENAMES`).

### Geheugen

Geheugennotities staan in `agent_memory`, in drie bereiken: gebruiker, project en werkruimte. De assistent schrijft ze met de geheugentools. In het dashboard kan een host een notitie verwijderen, maar niet toevoegen of bewerken. Elke chat krijgt de 12 nieuwste notities, tot 3.000 tekens.

### Documentatie en skills

`packages/agentic/src/agent/knowledge.ts` geeft de assistent twee bronnen om alleen te lezen.

- Skillbestanden, in `packages/agentic/skills`. Die zitten in het worker-image en de worker controleert ze bij het opstarten.
- De productdocumentatie. Vanuit de broncode lezen de documentatietools de map `docs/` van de repository. Het corpus is optioneel: zonder corpus antwoorden de tools "No documentation corpus is available in this environment." en laat de prompt de aanwijzingen voor de documentatie weg.

## Waar je leest

| Bestand | Wat erin staat |
|---|---|
| `packages/chats/src/reply.ts`, `prompt.ts`, `service.ts` | Het gewone antwoord, de prompt, en gesprekken aan een chat toevoegen. |
| `packages/agentic/src/runs/routes.ts`, `service.ts` | De routes voor runs. |
| `packages/agentic/src/jobs.ts` | De taak `agentic.turn` en de registratie bij de worker. |
| `packages/agentic/src/runs/turn.ts` | Eén beurt: wat wordt bewaard, wat wordt gestreamd, wanneer die stopt. |
| `packages/agentic/src/agent/` | De lus, de tools, de prompt, de bewaking. |
| `packages/agentic/src/data/` | Wat de tools lezen en schrijven. |

## Gerelateerd

- [Chat en Stel vraag](../../features/chat-and-ask.nl-NL.md)
- [Achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md)
- [Het datamodel](./data-model.nl-NL.md)
- [Rollen en beleid in de code](./roles-and-policies.nl-NL.md)
- [MCP en toegang voor agents](../developer-external/mcp-and-byo-llm.nl-NL.md)
- [Configuratie en aanbieders van taalmodellen](../developer-external/configuration-and-llm-providers.nl-NL.md)
