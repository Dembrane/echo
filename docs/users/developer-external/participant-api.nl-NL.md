---
title: De deelnemers-API
description: De endpoints waarmee de deelnemersportal opneemt. Een gesprek starten, audio of tekst uploaden, afronden, en waar je wel en niet op kunt bouwen.
audience: developer-external
generated_by: docs generator
source_hash: sha256:d0076d3622eeaaf608527540da0e8e1619a4540bb5d1e7cdd451063e3efe06e3
---

# De deelnemers-API

Dit zijn de endpoints die de eigen portal van dembrane gebruikt om een gesprek in een project op te nemen. Een deelnemer heeft geen account, dus geen ervan vraagt een inlog. Bouw je je eigen recorder of kiosk, dan roep je deze aan.

> [!IMPORTANT]
> Waar je op kunt bouwen: de eigen portal van dembrane hangt af van deze paden, bodies en foutcodes, en v3 hield ze daarom gelijk. Waar je niet op kunt bouwen: ze zijn niet verklaard tot publiek contract. Er is geen versie om vast te zetten en geen naslag buiten deze pagina. Andere routes die de portal en het dashboard aanroepen, zoals die onder `/api/v2/bff/*`, zijn intern.

De API staat cross-origin-aanroepen vanuit de browser alleen toe vanaf het dashboard en de portal. Een recorder die in een browser op je eigen domein draait, kan de gehoste API niet direct aanroepen. Roep hem aan vanaf een server of een native app.

## De flow

```text
GET  /api/participant/projects/:project_id                          the project's portal settings
POST /api/participant/projects/:project_id/conversations/initiate   a conversation and its token
for each piece of audio:
  POST /api/participant/conversations/:conversation_id/get-upload-url
  POST <upload_url>                                                 the bytes, straight to storage
  POST /api/participant/conversations/:conversation_id/confirm-upload
POST /api/participant/conversations/:conversation_id/finish
```

### 1. Een gesprek starten

```http
POST /api/participant/projects/:project_id/conversations/initiate
Content-Type: application/json

{ "name": "Group 3", "pin": "" }
```

- `name` en `pin` zijn verplichte strings. De handler leest `pin` niet: stuur een lege string, zoals de portal doet.
- Optioneel: `email`, `user_agent`, `tag_id_list`, `source`, `visitor_id`. Een tag wordt alleen gekoppeld als die bij het project hoort.

De body van het antwoord is het gesprek. De antwoordheader `x-participant-token` bevat het token voor dit gesprek.

### 2. Het token bewaren

Stuur het token terug in de requestheader `x-participant-token` bij elke latere aanroep voor dit gesprek. Een aanroep met een verkeerd token wordt geweigerd met `403` en de code `participant.token_invalid`.

- De eigen portal van dembrane bewaart het token in `sessionStorage` onder `portal:token:<conversationId>` (met een terugval in het geheugen als opslag niet beschikbaar is) en wist het bij afronden, afsluiten of `403`.
- Zet de portal ruwe audio offline in de wachtrij in de IndexedDB-outbox (stukjes van 1 seconde, tot 7 dagen op het apparaat bewaard), dan bewaart die het deelnemerstoken naast de stukken in de wachtrij, zodat uploads op de achtergrond zich na een verversing of nieuwe verbinding nog kunnen aanmelden.
- Nieuwere routes voor deelnemers (zoals landscape, handoff en public intake) dwingen een strikte controle af (`ParticipantTokens.require`), ongeacht `PARTICIPANT_TOKEN_REQUIRED`: een ontbrekende header geeft `401` en een ongeldig of niet-passend token geeft `403`. Bestaande opnameroutes houden de soepele controle.

### 3. Audio uploaden

Vraag om een upload-URL:

```http
POST /api/participant/conversations/:conversation_id/get-upload-url
Content-Type: application/json

{ "filename": "chunk-1.webm", "content_type": "audio/webm", "conversation_id": "<conversation id>" }
```

Het antwoord heeft `chunk_id`, `upload_url`, `fields` en `file_url`. Dit is een presigned formulierupload, geen presigned PUT. Stuur een formulier-POST naar `upload_url`: voeg eerst elke regel van `fields` toe, en daarna als laatste het bestand in een veld met de naam `file`.

Bevestig daarna de upload:

```http
POST /api/participant/conversations/:conversation_id/confirm-upload
Content-Type: application/json

{ "chunk_id": "<chunk_id>", "file_url": "<file_url>", "timestamp": "2026-10-13T09:30:00Z" }
```

`file_url` moet de URL zijn die je kreeg voor dit gesprek en dit stuk. Een optionele `source` is standaard `PORTAL_AUDIO`. Bevestigen maakt het stuk aan en start de transcriptie ervan.

### 4. Of getypte tekst sturen

```http
POST /api/participant/conversations/:conversation_id/upload-text
Content-Type: application/json

{ "timestamp": "2026-10-13T09:30:00Z", "content": "What the participant typed." }
```

Een optionele `source` is standaard `PORTAL_TEXT`. De tekst wordt een stuk dat al een transcript heeft. Stopt het project met reacties aannemen terwijl een gesprek loopt, dan wordt de tekst nog even geaccepteerd, en bevat het antwoord dan `recording_stop: "ai_budget"`: stop met versturen en rond af. Na die speling, of voor een gesprek dat al was afgerond en verwerkt, wordt de aanroep geweigerd met `402` en de code `billing.tier_limit`, hetzelfde antwoord dat `initiate` geeft voor een getypte start.

### 5. Afronden

```http
POST /api/participant/conversations/:conversation_id/finish
```

Is het gesprek afgerond en elk stuk getranscribeerd, dan voegt dembrane de audio samen en schrijft de samenvatting. Een gesprek dat 5 minuten geen nieuw stuk krijgt, wordt vanzelf afgerond. Audio of tekst die daarna binnenkomt, opent het gesprek opnieuw, en de volgende afronding verwerkt het opnieuw. De uitzondering: neemt het project geen opnames aan omdat het maandelijkse AI-budget van het account op is, dan worden audio en tekst voor een gesprek dat al is afgerond en verwerkt geweigerd met `402` en de code `billing.tier_limit`, in plaats van het gesprek opnieuw te openen.

Wil je het resultaat volgen, abonneer je dan op [webhooks](./webhooks.nl-NL.md) voor `conversation.transcribed` en `conversation.summarized`.

## Limieten

| Limiet | Waarde |
|---|---|
| Upload-URL's | 40 per minuut per gesprek |
| Bestandsgrootte | 2 GB per bestand |
| Tijd om één upload af te ronden | 1 uur |
| Audioformaten | aac, wav, mp3, ogg, flac, webm, opus, m4a, mp4, mpeg |
| Antwoorden aan deelnemers | 20 per minuut per gesprek |
| Abonnementen op rapporten | 20 per 10 minuten per adres |

- `get-upload-url` antwoordt `500` met de code `upload.url_failed` als de limiet is bereikt en als het project dicht is. Het antwoordt geen `429`.
- Een bestand onder 1024 bytes wordt bewaard als stuk dat als niet afspeelbaar is gemarkeerd, behalve dat het net als andere audio wordt geweigerd voor een afgerond gesprek als het AI-budget op is.
- Een project dat dicht is voor nieuwe gesprekken, weigert de andere aanroepen van deelnemers met `403` en de code `conversation.not_open`.

## Alle endpoints

| Methode en pad | Wat het doet |
|---|---|
| `GET /api/participant/projects/:project_id` | De portalinstellingen van een open project: taal, tags, portalteksten, de schakelaars voor verifiëren en antwoorden, rechtsgrondslag, URL van het privacybeleid, naam van de organisator, logo. |
| `POST /api/participant/projects/:project_id/conversations/initiate` | Start een gesprek en geeft het token terug. |
| `GET /api/participant/projects/:project_id/conversations/:conversation_id` | Het gesprek zoals de deelnemer het ziet. |
| `GET /api/participant/projects/:project_id/conversations/:conversation_id/chunks` | De stukken van het gesprek, de nieuwste eerst. |
| `GET /api/participant/projects/:project_id/conversations/:conversation_id/replies` | Antwoorden bij het gesprek. |
| `DELETE /api/participant/projects/:project_id/conversations/:conversation_id/chunks/:chunk_id` | Haalt één stuk weg. |
| `POST /api/participant/conversations/:conversation_id/check-s3` | Geeft `probe_url` terug, een presigned URL die de portal voor het opnemen probeert om te weten of de opslag bereikbaar is. |
| `POST /api/participant/conversations/:conversation_id/get-upload-url` | Een presigned formulierupload voor één nieuw stuk. |
| `POST /api/participant/conversations/:conversation_id/confirm-upload` | Bevestigt de upload en maakt het stuk aan. |
| `POST /api/participant/conversations/:conversation_id/upload-text` | Voegt getypte tekst toe. |
| `POST /api/participant/conversations/:conversation_id/finish` | Het signaal om af te ronden. |
| `POST /api/participant/conversations/:conversation_id/ping` | Een levensteken voor de live monitor van de host. |
| `POST /api/conversations/:conversation_id/get-reply` | Streamt een antwoord aan de deelnemer. Body: `language`. |
| `GET /api/participant/:project_id/report/latest` en de andere routes `/api/participant/.../report/...` | Het rapport voor de deelnemer, de weergaven en cijfers, aanmelden en afmelden. |

Er is geen multipart-route `upload-chunk`. Audio gaat alleen via de presigned upload.

## Gerelateerd

- [Authenticatie](./authentication.nl-NL.md)
- [Webhooks](./webhooks.nl-NL.md)
- [Het deelnemersportaal](../../features/portal-and-participant-experience.nl-NL.md)
- [De portaalbewerker](../../features/portal-editor.nl-NL.md)
- [De verwerkingspipeline](../developer-internal/processing-pipeline.nl-NL.md)
