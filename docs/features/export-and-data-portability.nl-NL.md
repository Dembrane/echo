---
title: Export en dataportabiliteit
description: Alle manieren om je data uit dembrane te halen. Transcripten als Markdown, audio als MP3, en webhooks of MCP voor andere systemen. Er is geen export naar CSV, Excel of pdf voor transcripten.
audience: all
generated_by: docs generator
source_hash: sha256:7ee9c7fe907f201ecab1230a9a0e3d83496106e6921dfefb66c803734a14e835
---

# Export en dataportabiliteit

Transcripten verlaten dembrane als Markdown-bestanden en audio als MP3. Iedereen die de gesprekken
van een project kan lezen, kan ze downloaden.

## Wat je kunt downloaden

| Wat | Waar | Wat je krijgt |
|---|---|---|
| Alle transcripten van een project | "Beheren", dan "Exporteer", dan "Alle transcripties downloaden" | Een zip-bestand met de naam van het project, met één Markdown-bestand per gesprek |
| Eén transcript | De gesprekspagina, "Transcript downloaden". Je kunt een "Aangepaste bestandsnaam" geven | Eén Markdown-bestand |
| Eén transcript of samenvatting als tekst | Het kopieericoon bij het transcript, of "Samenvatting kopiëren" | Tekst op je klembord |
| De audio van één gesprek | "Download audio" op de gesprekspagina of bij de rij | Eén MP3-bestand van het hele gesprek |
| De QR-code | "QR code downloaden" op het "Overzicht" van het project | Een PNG-bestand |
| De hostgids | "Printversies voor het evenement downloaden" | Het printvenster van je browser, waar je als pdf kunt bewaren |

Goed om te weten:

- De zip laat gesprekken zonder transcripttekst weg.
- Elk bestand in de zip krijgt de datum en tijd, de naam van de deelnemer en het begin van het ID
  van het gesprek als naam, zodat de bestanden op tijd sorteren.
- "Download audio" kan niet bij geanonimiseerde gesprekken of gesprekken met alleen tekst.

## Wat er niet is

- Geen export van gesprekken naar CSV of Excel.
- Geen pdf-download van een transcript.
- Geen knop om alles te downloaden wat aan je eigen account vastzit. Daarvoor, of om
  persoonsgegevens te laten wissen, vraag je het aan dembrane.

Rapporten hebben eigen manieren om te delen. Zie [rapporten](./reports.nl-NL.md).

## Data naar een ander systeem sturen

- [Webhooks](./webhooks-and-integrations.nl-NL.md), onder "Beheren", "Geavanceerd" in het product,
  sturen een bericht naar je eigen systeem als er iets in een project gebeurt. Het bericht voor een
  samengevat gesprek bevat het transcript en de samenvatting.
- [MCP](./mcp-and-bring-your-own-llm.nl-NL.md) laat een assistent zoals Claude of ChatGPT de gesprekken
  en transcripten lezen die jij kunt zien.

Ontwikkelaars vinden de technische kant bij
[export en koppelingen](../users/developer-external/export-and-integrations.nl-NL.md).

## Gerelateerd

- [Gesprekken en transcripten](./conversations-and-transcripts.nl-NL.md): waar de downloadknoppen staan.
- [Rapporten](./reports.nl-NL.md): een rapport delen en printen.
- [Webhooks en koppelingen](./webhooks-and-integrations.nl-NL.md) en
  [MCP](./mcp-and-bring-your-own-llm.nl-NL.md): data naar andere systemen.
- [Data-eigendom en compliance](./data-ownership-and-compliance.nl-NL.md): wie eigenaar is van de data
  en waar die wordt bewaard.
