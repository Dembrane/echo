---
title: Webhooks en koppelingen
description: Webhooks per project onder Beheren, Geavanceerd. Wie ze kan gebruiken, welk abonnement ze vragen, de vier gebeurtenissen, en hoe je er een toevoegt en test.
audience: all
generated_by: docs generator
source_hash: sha256:8b4170d8307fce84694453290f0ee99071f00a8b710a904bfcbda28d3faf0656
---

# Webhooks en koppelingen

Een webhook stuurt een bericht naar een webadres van jou als er iets in een project gebeurt,
bijvoorbeeld als een gesprek is samengevat. Je eigen systeem, of een tool zoals Zapier of Make,
ontvangt het bericht en doet er iets mee. Je stelt webhooks in onder "Beheren", "Geavanceerd" in
elk project.

## Wie het kan gebruiken

- Webhooks van een project staan onder "Beheren", "Geavanceerd" in de zijbalk van het project,
  alleen voor werkruimtebeheerders en eigenaren. Andere rollen kunnen webhooks niet beheren.
- De werkruimte moet op Changemaker of hoger zitten. Daaronder toont de pagina een vraag om te
  upgraden. Zie [abonnementen en facturatie](./tiers-and-billing.nl-NL.md).
- Een webhook hoort bij één project.

## De vier gebeurtenissen

| Gebeurtenis | Technische sleutel | Verstuurd als |
|---|---|---|
| "Gesprek gestart" | `conversation.started` | Een deelnemer een nieuw gesprek begint |
| "Gesprek getranscribeerd" | `conversation.transcribed` | Alle audio is omgezet naar tekst |
| "Gesprek samengevat" | `conversation.summarized` | De samenvatting is gegenereerd |
| "Rapport gegenereerd" | `report.generated` | Er een rapport is gegenereerd |

Een bericht over een gesprek bevat de naam en het e-mailadres van de deelnemer, de tags,
tijdstempels en duur, de naam van het project, en een link naar het gesprek in het dashboard. Het
transcript zit erin zodra het gesprek is getranscribeerd, en de samenvatting zodra het is
samengevat. Op de pagina legt "Wat zijn webhooks? (2 min lezen)" dit uit, en "Voorbeeld payload
bekijken" toont een volledig voorbeeld.

Wil je één gebeurtenis, neem dan "Gesprek samengevat": dat bericht bevat al het transcript en de
samenvatting.

## Een webhook toevoegen en testen

1. Open "Beheren", dan "Geavanceerd" in de zijbalk van het project, en kies onder "Webhooks"
   "Webhook toevoegen".
2. Kies "Beginnen vanaf nul". Of kies "Klonen vanuit een ander project" om het adres en de
   gebeurtenissen van een webhook in een ander project dat je beheert te kopiëren. Een geheim wordt
   niet gekopieerd.
3. Vul "Naam" en "Webhook URL" in. Het adres moet beginnen met http:// of https://, en een adres op
   een privé- of intern netwerk wordt geweigerd.
4. Controleert je ontvanger handtekeningen, vul dan "Geheim" in. Elk bericht wordt dan ondertekend,
   zodat je systeem kan controleren dat het van dembrane komt.
5. Vink de gebeurtenissen aan onder "Te volgen gebeurtenissen" en kies "Webhook toevoegen".

Een nieuwe webhook staat meteen aan. In de lijst kun je:

- een voorbeeldbericht sturen met de afspeelknop, "Webhook testen";
- hem pauzeren en hervatten met de schakelaar "Ingeschakeld";
- hem wijzigen met "Bewerken" of weghalen met "Verwijder".

## Bezorging

- Een bericht dat je systeem weigert, wordt niet opnieuw verstuurd.
- Een bericht dat om een andere reden mislukt, zoals een time-out of een serverfout, wordt tot drie
  keer opnieuw geprobeerd.
- Hetzelfde bericht kan meer dan eens aankomen, dus zorg dat je ontvanger herhalingen aankan.

Na een overstap naar lager dan Changemaker blijven bestaande webhooks afgaan. Ze beheren vraagt dan
weer Changemaker.

De handtekening, het precieze berichtformaat en de timing van nieuwe pogingen staan op de pagina
voor ontwikkelaars over [webhooks](../users/developer-external/webhooks.nl-NL.md).

## Andere manieren om te koppelen

- [MCP](./mcp-and-bring-your-own-llm.nl-NL.md) laat een assistent zoals Claude of ChatGPT je gesprekken
  en transcripten lezen.
- [Export](./export-and-data-portability.nl-NL.md) behandelt de downloads in het dashboard.

dembrane heeft geen API-sleutels of persoonlijke toegangstokens voor je eigen scripts. Webhooks en
MCP zijn de twee manieren om een ander systeem te koppelen.

## Gerelateerd

- [Webhooks voor ontwikkelaars](../users/developer-external/webhooks.nl-NL.md): ondertekenen, payloads en
  nieuwe pogingen.
- [MCP en je eigen taalmodel](./mcp-and-bring-your-own-llm.nl-NL.md): een assistent koppelen.
- [Export en dataportabiliteit](./export-and-data-portability.nl-NL.md): downloads.
- [Abonnementen en facturatie](./tiers-and-billing.nl-NL.md) en
  [rollen en rechten](./roles-and-permissions.nl-NL.md): het abonnement en de rol die dit vraagt.
