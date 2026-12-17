---
title: De verwerkingspipeline
description: Wat er gebeurt tussen een geüpload audiostuk en een afgerond, samengevat gesprek. Duurzame workflows en herstelplanningen op de Postgres-wachtrij, hun stappen en nieuwe pogingen, en de media-app die het audiowerk doet.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:942a183c2798b7804b92afd949bcefa7ede94f955fe93f7e3a1d8408fd7b90f1
---

# De verwerkingspipeline

De pipeline is een set duurzame workflows en herstelplanningen (11 taken in totaal) op de takenwachtrij in Postgres. Elk neveneffect is een stap waarvan het resultaat wordt vastgelegd, dus een run die crasht, hervat bij de eerste onafgemaakte stap op elke worker. Het audiowerk (converteren, splitsen, samenvoegen) doet de app `media`, niet de worker.

De code staat in `dembrane/platform/packages/conversations/src/pipeline/`: `defs.ts` (de taken), `workflows.ts` (de volgorde van stappen en nieuwe pogingen), `steps.ts` (wat elke stap doet) en `worker.ts` (registratie en planningen).

## Van upload tot stuk

1. De client vraagt om een upload-URL: `POST /api/participant/conversations/:conversation_id/get-upload-url`. Het antwoord is een presigned formulierupload, met een limiet van 2 GB per bestand en een uur om af te ronden.
2. De client uploadt de bytes direct naar objectopslag.
3. De client bevestigt met `POST .../confirm-upload`. De API controleert dat het object bestaat en dat de sleutel die is die het voor dit gesprek en dit stuk uitgaf.
4. `createChunk` voegt de rij in `conversation_chunk` toe en zet de workflow `conversations.chunk` in dezelfde transactie in de wachtrij. Een stuk bestaat nooit zonder de verwerking ervan.

Getypte tekst komt binnen via `POST .../upload-text`. Dat maakt een stuk dat al een transcript heeft, dus er draait geen audioverwerking.

In de deelnemersportal wordt ruwe audio lokaal bewaard in een IndexedDB-outbox, tot op stukjes van 1 seconde, tot 7 dagen lang, en dat overleeft het verversen van pagina's en herstarten van apparaten. Het deelnemerstoken wordt naast de stukken in de wachtrij bewaard, zodat uploads op de achtergrond zich netjes aanmelden zodra het apparaat weer verbinding heeft.

Komt er audio binnen voor een gesprek dat al was afgerond en afgehandeld, dan wordt het gesprek teruggezet: niet afgerond, geen samenvatting, geen samengevoegde audio. De volgende afronding verwerkt alles opnieuw.

De velden van verzoek en antwoord staan op de pagina over de [deelnemers-API](../developer-external/participant-api.nl-NL.md).

## De workflows van de pipeline

| Taaknaam | Aanleiding | Wat die doet |
|---|---|---|
| `conversations.chunk` | Een nieuw audiostuk | `load`, `prepare`, `transcribe` voor elk deel, `hand-over` (20 tegelijk per worker). |
| `conversations.chunk-alone` | Partner kwam nooit aan, mislukt paar, of verwijderde partner | Transcribeert één live deel apart als het actieve profiel normaal twee delen per aanroep bundelt. |
| `conversations.finish` | De aanroep om af te ronden, of de sweep voor inactieve gesprekken | `claim`, `stamp-over-cap`, `hand-over` (10 tegelijk per worker). |
| `conversations.hand-over` | Er is een stuk weggehaald | Controleert of het afgeronde gesprek nergens meer op hoeft te wachten en zet `conversations.finalize` in de wachtrij. |
| `conversations.finalize` | Hand-over, als het gesprek is afgerond en er niets meer in afwachting is | `claim`, `merge`, `summarize`, `summarized-webhook`, `token-count`, `measure` (10 tegelijk per worker). |
| `conversations.final-transcript` | Ronde over de hele opname na het afhandelen | Transcribeert de hele opname opnieuw zodra het gesprek is afgehandeld, als een profiel een slotronde gebruikt. |
| `conversations.summarize` | De inhaalslag voor samenvattingen | `summarize`, `summarized-webhook` (5 tegelijk per worker). |

Runs voor stukken wachten op het taalmodel, dus er draaien er veel tegelijk. Het ffmpeg-werk dat ze aan de media-app geven, schaalt daar.

### Wat elke stap doet

| Stap | Wat die doet |
|---|---|
| `prepare` | Een bestand dat geen mp3 is, wordt door de media-app omgezet naar mp3. Een bestand boven 15 MB wordt in delen van gelijke duur geknipt. Slechte bytes (te klein, te groot, of afgewezen door ffprobe) markeren het stuk als niet afspeelbaar en de run gaat door. |
| `transcribe` | Gestuurd door `TRANSCRIPTION_PROFILE`. Het standaardprofiel voor Vertex, `dembrane-26-12-gemini`, bundelt twee live portaldelen van 30 seconden in één Gemini-aanroep op `multi_modal_pro` (live tekst komt ongeveer eens per minuut binnen); `dembrane-26-10-gemini` gaat terug naar één deel per aanroep. Bij een fout die opnieuw mag, valt het terug op `multi_modal_fast`. De `language` van het project en de kernbegrippen (`default_conversation_transcript_prompt`) gaan mee. Het resultaat wordt bewaard in `conversation_chunk.transcript`, met `diarization.schema` op `Dembrane-26-07-gemini`. |
| `hand-over` | De ene plek die beslist dat een gesprek klaar is. Die vergrendelt de rij van het gesprek, controleert dat het gesprek is afgerond en dat er geen stuk in afwachting is, en zet `conversations.finalize` in dezelfde transactie in de wachtrij. De run voor het stuk en de run voor het afronden roepen het allebei aan, dus wie als laatste commit, ziet het werk van de ander. |
| `claim` in finish | Zet `is_finished`. Van twee afrondingen tegelijk gaat er precies één door. |
| `stamp-over-cap` | Doet niets. De urenblokkade voor de hele levensduur is uitgefaseerd, en de stap blijft zodat duurzame runs op volgorde opnieuw afspelen. Die zet `is_over_cap` niet meer. |
| `claim` in finalize | Zet `is_all_chunks_transcribed` één keer, en zet de webhooks `conversation.transcribed` in dezelfde commit in de wachtrij. |
| `merge` | Voegt elk stuk met audio, op tijdvolgorde, samen tot één mp3. Zet `merged_audio_path` en `duration`. Geeft het samenvoegen het op, dan wordt het samengevoegde bestand op aanvraag gebouwd als een host het gesprek afspeelt. |
| `summarize` | Eén modelaanroep op `multi_modal_pro`. Daarna zet `summarized-webhook` de webhook `conversation.summarized` in de wachtrij. |
| `measure` | Vult `duration` door stukken te onderzoeken als het samenvoegen er geen achterliet. |

Anonimiseert het project transcripten, dan anonimiseert de transcriptie ook. Een ronde met reguliere expressies vervangt e-mailadressen, IBAN's, telefoonnummers, Nederlandse postcodes en getallen van 8 tot 9 cijfers door plaatshouders. Een tweede ronde met een model verbetert en anonimiseert daarna, met de audio en het eerste transcript.

Geaccepteerde audioformaten zijn aac, wav, mp3, ogg, flac, webm, opus, m4a, mp4 en mpeg (`ACCEPTED_AUDIO_FORMATS` in `packages/audio/src/formats.ts`).

### De vlaggen om op te vertrouwen

| Vlag | Gezet door | Betekent |
|---|---|---|
| `conversation.is_finished` | De claim bij het afronden | Er wordt geen audio meer verwacht. |
| `conversation.is_all_chunks_transcribed` | De claim bij het afhandelen | Elk stuk heeft een transcript of een fout. |
| `conversation_chunk.error` | Prepare of transcribe | Dit stuk is klaar en heeft geen bruikbaar transcript. |

Een stuk is in afwachting zolang het geen transcript en geen fout heeft. Een stuk met een bewaarde fout telt als klaar, dus één slecht stuk houdt het gesprek niet tegen.

Elke afgeronde of mislukte stap schrijft een rij in `processing_status`. De verwerkingstijdlijn in het dashboard leest die rijen.

## Nieuwe pogingen

Nieuwe pogingen horen bij de stappen, niet bij de taak. `RETRIES` in `workflows.ts` bevat de waarden.

| Soort stap | Pogingen | Eerste wachttijd | Terugval |
|---|---|---|---|
| Transcriberen | 6 | 30 s | verdubbelend |
| Media (ffmpeg) | 8 | 15 s | verdubbelend |
| Modelaanroep (samenvatting) | 6 | 15 s | verdubbelend |
| Database | 5 | 2 s | verdubbelend |

- Een herstelbare fout bij het transcriberen (geen spraak, slechte audio, afgekapte uitvoer) wordt op het stuk bewaard als `error` en de run gaat door. Andere fouten worden opnieuw geprobeerd en alleen bij de laatste poging bewaard.
- Eén run is begrensd op 6 uur voor stukken en afhandelen, en op 1 uur voor afronden en samenvatten.
- Elke stap is zo geschreven dat die veilig twee keer kan draaien. Houd dat zo als je er een wijzigt.
- De volgorde of het aantal stappen in een workflow wijzigen, vraagt een ophoging van `WORKFLOW_VERSION`. Zie [achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md).

## De media-app

De media-app is een HTTP-schil rond ffmpeg: `POST /probe`, `/probe-url`, `/convert`, `/split`, `/merge`, en `GET /health`. De ffmpeg-code zelf staat in `packages/audio`.

- Die heeft geen database, geen inloggegevens voor buckets en geen geheimen. Aanroepers geven die presigned URL's om uit te lezen en naar te schrijven.
- Die draait één conversie tegelijk per instantie.
- De pipeline van de worker roept die aan via HTTP. De API roept die aan voor de duur van een upload en voor downloads van samengevoegde audio.
- Die draait los van de API en de worker omdat audio converteren zwaar native werk voor de CPU is. Een crash daar beëindigt één conversie, niet de API of de worker.
- Is `MEDIA_URL` niet ingesteld, dan draait dezelfde code ffmpeg binnen het aanroepende proces. Dan moet ffmpeg op de `PATH` van de API en de worker staan. Zo werkt lokaal ontwikkelen.

## Planningen die het gaande houden

| Taaknaam | Elke | Wat die doet |
|---|---|---|
| `conversations.finish-idle` | 2 minuten | Rondt gesprekken af waar 5 minuten niemand iets aan toevoegde. Een gesprek zonder enig stuk wacht 30 minuten, en blijft open zolang de portal nog pingt. |
| `conversations.summary-catch-up` | 5 minuten | Vat getranscribeerde gesprekken zonder samenvatting samen, wat hun oude stempel `is_over_cap` ook zegt. |
| `conversations.stranded-chunks` | 5 minuten | Draait runs voor stukken die zonder resultaat eindigden opnieuw, of geeft ze op. |
| `conversations.stuck-conversations` | 10 minuten | Telt afgeronde gesprekken die vastzitten, en geeft ze vrij als `RELEASE_STUCK_CONVERSATIONS` aan staat (standaard `false`). |

## Rapporten en chat

- Een rapport is één duurzame workflow, `reports.generate`, in `packages/reports/src/jobs.ts`. Een worker draait er 4 tegelijk. Het promptbudget is `REPORT_MAX_CONTEXT_TOKENS`.
- Chatantwoorden worden door de API gestreamd. Een beurt van de assistent draait in de worker als de taak `agentic.turn`. Zie [chat en de assistent](./chat-and-agent.nl-NL.md).

## Modellen

Functies vragen om een modelgroep, nooit om de modelnaam van een leverancier. De groepen zijn `text_fast`, `multi_modal_fast` en `multi_modal_pro`, en elke groep is een geordende lijst Vertex-model-ID's met terugval in die volgorde. Lichtere aanroepen zoals titels van gesprekken en concepttags draaien op `text_fast` met denken uit. Het package `llm` bevat de logica. [Configuratie en aanbieders van taalmodellen](../developer-external/configuration-and-llm-providers.nl-NL.md) behandelt de instellingen.

## Gerelateerd

- [Achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md)
- [Het datamodel](./data-model.nl-NL.md)
- [Chat en de assistent](./chat-and-agent.nl-NL.md)
- [Deelnemers-API](../developer-external/participant-api.nl-NL.md)
- [Webhooks](../developer-external/webhooks.nl-NL.md)
- [Transcriptie](../../features/transcription.nl-NL.md)
