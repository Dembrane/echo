---
title: Webhooks
description: De vier gebeurtenissen die dembrane verstuurt, de payloads, de header X-Webhook-Signature en hoe je die controleert, nieuwe pogingen, en waar een host een webhook instelt.
audience: developer-external
generated_by: docs generator
source_hash: sha256:0a636c573e7fcd242ab4086ec6a91130c6d40f88ef9d0ac212958f2e4294677c
---

# Webhooks

dembrane stuurt een HTTP POST met een JSON-body naar je URL als er iets in een project gebeurt. Je hoeft niet te pollen.

Een webhook hoort bij één project. Een host voegt hem toe onder "Beheren", "Geavanceerd" in de zijbalk van het project, met "Webhook toevoegen". Er gelden twee voorwaarden:

- De persoon is beheerder of eigenaar van de werkruimte. Alle anderen lezen "Alleen werkruimtebeheerders kunnen projectautomatisering beheren."
- De werkruimte zit op het Changemaker-abonnement of hoger. Zie [abonnementen en facturatie](../../features/tiers-and-billing.nl-NL.md).

Het formulier vraagt om een "Naam", een "Webhook URL", een optioneel "Geheim" en de "Te volgen gebeurtenissen". "Klonen vanuit een ander project" kopieert de instellingen van een webhook die je elders beheert.

## Gebeurtenissen

| Gebeurtenis | Verstuurd als |
|---|---|
| `conversation.started` | Een deelnemer een gesprek begint. |
| `conversation.transcribed` | Het gesprek is afgerond en elk stuk ervan is getranscribeerd. |
| `conversation.summarized` | De samenvatting van het gesprek is geschreven. |
| `report.generated` | Een rapport klaar is met genereren. |

Wil je het afgeronde gesprek, abonneer je dan alleen op `conversation.summarized`. De payload bevat al het transcript en de samenvatting, dus je hoeft geen tweede aanroep te doen.

## Het verzoek

| Header | Waarde |
|---|---|
| `Content-Type` | `application/json` |
| `User-Agent` | `Dembrane-Webhook/1.0` |
| `X-Webhook-Event` | De naam van de gebeurtenis. |
| `X-Webhook-Signature` | `sha256=<hex>`. Alleen aanwezig als de webhook een geheim heeft. |

Een gebeurtenis over een gesprek:

```json
{
  "event": "conversation.summarized",
  "timestamp": "<ISO time of the event>",
  "conversation": {
    "id": "...",
    "created_at": "...",
    "updated_at": "...",
    "participant_name": "...",
    "duration": 120,
    "source": "PORTAL_AUDIO",
    "is_finished": true,
    "is_all_chunks_transcribed": true,
    "tags": ["..."],
    "emails_csv": "",
    "transcript": "...",
    "summary": "..."
  },
  "project": { "id": "...", "name": "...", "language": "..." },
  "dashboardUrl": "<dashboard>/<locale>/w/<workspace id>/projects/<project id>/conversations/<conversation id>/overview"
}
```

- `transcript` zit in `conversation.transcribed` en `conversation.summarized`.
- `summary` zit alleen in `conversation.summarized`.
- `conversation.started` heeft geen van beide.
- `emails_csv` is er altijd. Het is een lege string als er geen e-mailadressen zijn.

Een gebeurtenis over een rapport:

```json
{
  "event": "report.generated",
  "timestamp": "...",
  "report": { "id": 1, "status": "...", "language": "...", "date_created": "..." },
  "project": { "id": "...", "name": "...", "language": "..." },
  "dashboardUrl": "<dashboard>/<locale>/w/<workspace id>/projects/<project id>/report"
}
```

## De handtekening controleren

Stel een geheim in en controleer `X-Webhook-Signature` bij elke bezorging. Zonder geheim is de bezorging niet ondertekend.

De handtekening is HMAC-SHA256, met je geheim als sleutel, over de payload geschreven als compacte JSON met gesorteerde sleutels. Die wordt niet berekend over de ruwe body van het verzoek. De body wordt verstuurd met spaties na `,` en `:` en met de sleutels in hun oorspronkelijke volgorde, dus de ruwe bytes hashen geeft een ander resultaat.

Dus: parse de body, schrijf hem opnieuw in de canonieke vorm, en vergelijk dan.

```python
import hashlib
import hmac
import json


def is_valid(body: bytes, signature_header: str, secret: str) -> bool:
    payload = json.loads(body)
    canonical = json.dumps(payload, separators=(",", ":"), sort_keys=True)
    digest = hmac.new(secret.encode(), canonical.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest("sha256=" + digest, signature_header)
```

Maak in een andere taal dezelfde canonieke vorm voordat je hasht:

- sleutels gesorteerd op codepunt, op elk niveau;
- `,` en `:` zonder spaties;
- alleen ASCII, met elk ander teken geschreven als escape `\uXXXX`;
- getallen geschreven zoals Python ze print.

## Bezorging en nieuwe pogingen

| Jouw antwoord | Wat dembrane doet |
|---|---|
| `2xx` | Klaar. |
| `4xx` | Ziet het als weigering. Er volgt geen nieuwe poging. |
| Iets anders, een time-out of een netwerkfout | Probeert het 3 keer opnieuw. De eerste wachttijd is 5 seconden en elke wachttijd verdubbelt. |

- Een bezorging verloopt na 40 seconden. Antwoord snel en doe het werk daarna.
- Redirects worden niet gevolgd. Een antwoord `3xx` telt als mislukt en wordt opnieuw geprobeerd.
- Bezorging gebeurt minstens één keer. Zorg dat je ontvanger veilig twee keer met dezelfde gebeurtenis kan worden aangeroepen.
- Een nieuwe poging stuurt dezelfde body als de eerste. De URL en het geheim worden gelezen op het moment van versturen, dus een wijziging geldt ook voor bezorgingen die al wachten.
- Alleen een webhook met de status `published` krijgt bezorgingen. Een nieuwe webhook is gepubliceerd.

## De URL

De URL moet beginnen met `http://` of `https://` en naar een publiek adres verwijzen. Een URL die verwijst naar een loopback-, privé- of ander intern adres wordt geweigerd met de code `webhook.target_not_allowed`.

## Testen

"Webhook testen" op de automatiseringspagina stuurt een voorbeeld naar je URL en meldt of die antwoordde. Het voorbeeld heeft de vorm van een samengevat gesprek met `event` op `webhook.test`, en is ondertekend zoals een echte bezorging. Gebruik het om je code voor de handtekening te controleren voordat er een echte gebeurtenis binnenkomt.

## Webhooks beheren via de API

Deze routes vragen een ingelogde sessie van een persoon die de webhooks van het project mag beheren. Zie [authenticatie](./authentication.nl-NL.md) voor wat dat betekent voor scripts.

| Methode en pad | Wat het doet |
|---|---|
| `GET /api/projects/:project_id/webhooks` | Toont de webhooks van het project: `id`, `name`, `url`, `events`, `status`, `date_created`, `date_updated`. Het geheim komt nooit terug. |
| `GET /api/projects/:project_id/webhooks/copyable` | Toont webhooks van je andere projecten, om instellingen van te kopiëren. |
| `POST /api/projects/:project_id/webhooks` | Maakt er een aan. Body: `name`, `url`, `events` (verplicht) en `secret` (optioneel). Antwoordt `201`. |
| `PATCH /api/projects/:project_id/webhooks/:webhook_id` | Werkt `name`, `url`, `secret`, `events` of `status` bij. |
| `DELETE /api/projects/:project_id/webhooks/:webhook_id` | Verwijdert hem. Antwoordt `204`. |
| `POST /api/projects/:project_id/webhooks/:webhook_id/test` | Stuurt het voorbeeld en geeft `success`, `status_code` en `message` terug. |

`status` is `published`, `draft` of `archived`.

## Als je dembrane zelf draait

`ENABLE_WEBHOOKS` is de algemene schakelaar. Die staat standaard aan. `WEBHOOKS_ALLOW_PRIVATE_TARGETS` laat een URL naar een privéadres verwijzen. Dat is alleen voor lokale ontwikkeling.

## Gerelateerd

- [Webhooks en koppelingen (functie)](../../features/webhooks-and-integrations.nl-NL.md)
- [Export en koppelingen](./export-and-integrations.nl-NL.md)
- [MCP en je eigen taalmodel](./mcp-and-byo-llm.nl-NL.md)
- [Authenticatie](./authentication.nl-NL.md)
- [Abonnementen en facturatie](../../features/tiers-and-billing.nl-NL.md)
