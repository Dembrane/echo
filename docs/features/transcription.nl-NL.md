---
title: Transcriptie
description: Hoe dembrane audio omzet in tekst. Wat de taal van het project doet, kernbegrippen, anonimiseren, opnieuw transcriberen en hoe een mislukt stuk eruitziet.
audience: all
generated_by: docs generator
source_hash: sha256:d2bb46c02041cb20890f1dcab1ff0ac6d0d50f9304c6a65dc5c3c8f0d0719bc9
---

# Transcriptie

Transcriptie gaat vanzelf. De portal verstuurt audio in stukken van 30 seconden, en elk stuk gaat
in de wachtrij voor transcriptie zodra het binnenkomt. Je hoeft niets te starten. Tekst die in de
portal wordt getypt, slaat deze stap over, omdat die al het transcript is.

Terwijl audio wordt opgenomen of getranscribeerd, toont "Gesprekken" in de zijbalk van het project
een kleine voortgangsring. Is het werk klaar, dan krijg je "Transcriptie klaar", of "Transcriptie
mislukt" als een gesprek niet kon worden getranscribeerd.

## Wat het werk doet

dembrane stuurt de audio naar een Gemini-taalmodel op Google Vertex AI, via het Europese eindpunt
voor dataopslag. Het model krijgt de opdracht precies op te schrijven wat er gezegd wordt, en tekst
liever weg te laten dan te gokken. Er kunnen twee markeringen in een transcript staan: `[unclear]`
en `[crosstalk]`. Een stuk zonder spraak toont "[Nothing to transcribe]".

## De taal van het project is een hint

De "Taal" die je kiest in de [portaalbewerker](./portal-editor.nl-NL.md), gaat alleen als hint naar de
transcriptie. Het model krijgt de opdracht de audio te vertrouwen en alle spraak te transcriberen
die het kan verstaan, ook andere talen. Een Nederlands gesprek in een project dat op Engels staat,
wordt niet in het Engels geduwd.

De taal bepaalt wel twee andere dingen: de taal waarin de portal opent, en de taal van
samenvattingen en gegenereerde titels.

## Kernbegrippen

Kernbegrippen vertellen de transcriptie hoe de namen en woorden die belangrijk zijn in je project
gespeld moeten worden. Zonder kernbegrippen komt een naam die het model niet kent vaak verkeerd
gespeld uit, en dat werkt door in samenvattingen, chats en rapporten.

Voeg de mensen, plaatsen, organisaties en vaktaal toe die je verwacht te horen. Dat kan bij het
aanmaken van het project (onder "Meer opties" of met "Kernbegrippen voorstellen"), of later onder
"Kernbegrippen" in "[Projectbriefing](./project-brief.nl-NL.md)". Druk na elke term op Enter, of scheid
meerdere termen met komma's.

> [!TIP]
> Voeg kernbegrippen toe voor de sessie. Ze gelden voor audio die wordt getranscribeerd nadat je ze
> toevoegt. Voor een gesprek dat al is getranscribeerd, transcribeer je opnieuw.

## Anonimiseren

"Transcripten anoniem maken" (bèta) is een schakelaar op de pagina "Privacy" van de
portaalbewerker. Staat die aan, dan worden persoonsgegevens in nieuwe transcripten vervangen door
plaatshouders zoals `<redacted_name>`, `<redacted_email>`, `<redacted_phone>` en
`<redacted_address>`.

Wat je moet weten voordat je hem aanzet:

- Beslis voordat je gaat verzamelen. Het werkt op nieuwe transcripten, en kan niet worden
  teruggedraaid voor gesprekken die al zijn verwerkt.
- Bij een geanonimiseerd gesprek staan audio afspelen, audio downloaden en opnieuw transcriberen
  uit in het dashboard.
- Namen worden vervangen, ook als ze in je kernbegrippen staan.
- Deelnemers krijgen het te horen. Het opnamescherm zegt dat het transcript wordt geanonimiseerd en
  dat de host niet naar de opname kan luisteren.
- Antwoorden van Verkennen en resultaten van Verifiëren worden op dezelfde manier geanonimiseerd.

## Opnieuw transcriberen

Bij het transcript van een gesprek maakt de ronde pijl "Hertranscriptie gesprek" (bèta) een nieuw
gesprek van dezelfde audio, met een nieuwe transcriptie. Het origineel blijft zoals het is, en de
twee zijn aan elkaar gekoppeld.

Je geeft het nieuwe gesprek een naam en kunt "Transcript anonimiseren" voor deze ronde aan- of
uitzetten. Heeft het origineel goedgekeurde resultaten, dan kopieert "Geverifieerde artefacten
toevoegen" die naar het nieuwe gesprek.

Opnieuw transcriberen vraagt een rol die het project kan bewerken. Het kan niet bij geanonimiseerde
gesprekken.

## Als een stuk mislukt

Een mislukte transcriptie wordt tot 6 keer opnieuw geprobeerd, verspreid over ongeveer 15 minuten,
voordat het stuk als mislukt wordt gemarkeerd. Een mislukt stuk houdt de rest niet tegen: het
gesprek wordt toch samengevoegd en samengevat uit de stukken die wel lukten.

| Waar | Wat je ziet |
|---|---|
| In het transcript | Het stuk toont "Kan dit fragment niet verwerken" |
| In de lijsten met gesprekken | Een rood label "Transcriptiefout" |
| Op de [monitor](./live-monitor.nl-NL.md) | Een rood icoon "Fout" en de teller "# met fouten" |

De opname zelf is bewaard. Wat je daarna kunt proberen, staat bij
[problemen met transcripten en samenvattingen oplossen](../users/host/troubleshooting-transcripts-and-summaries.nl-NL.md).

## Op het gratis abonnement

Elk gesprek wordt getranscribeerd en samengevat, op elk abonnement. Het gratis abonnement beperkt
hoeveel audio er binnenkomt: 5 uur per maand voor het account, en 1 uur per gesprek. Niets wat is
opgenomen wordt verborgen. Zie [opnemen](./recording.nl-NL.md).

Transcriptie, samenvattingen, titels en tags gebruiken het maandtegoed voor taalmodellen van het
account (getoond als "AI deze maand" in de gebruiksinstellingen). Audio die al is ontvangen, wordt
altijd getranscribeerd en samengevat, ook als het tegoed onderweg opraakt. Is het op, dan stoppen
nieuwe opnames en opent "Hertranscriptie" tot de 1e de upgrade-pop-up.

## Gerelateerd

- [Opnemen](./recording.nl-NL.md): waar de audio vandaan komt.
- [Projectbriefing](./project-brief.nl-NL.md): kernbegrippen, projectcontext en doel.
- [De portaalbewerker](./portal-editor.nl-NL.md): taal en anonimiseren.
- [Gesprekken en transcripten](./conversations-and-transcripts.nl-NL.md): het resultaat lezen en
  downloaden.
- [Data-eigendom en compliance](./data-ownership-and-compliance.nl-NL.md): waar data wordt verwerkt en
  bewaard.
- [Problemen met transcripten en samenvattingen oplossen](../users/host/troubleshooting-transcripts-and-summaries.nl-NL.md).
