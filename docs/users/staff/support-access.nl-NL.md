---
title: Supporttoegang
description: Hoe dembrane-medewerkers in de werkruimte van een klant komen om te helpen, door binnen te komen als de klant dat toestaat of door toegang te vragen, wat een sessie kan, en hoe die eindigt.
audience: staff
generated_by: docs generator
source_hash: sha256:71ffee125e7efb4fb612ab1c3f59b27c798c08fb1bd9c247f7c1d1d52eb4fabf
---

# Supporttoegang

Je kunt de projecten van een klant niet openen vanuit de staffconsole. Om in een werkruimte te
kijken, start je een supportsessie, en alleen de klant kan die toestaan. Een sessie duurt 24 uur,
en de klant ziet elke stap.

Er zijn drie manieren om een sessie te starten:

1. **Binnenkomen terwijl de schakelaar van de werkruimte aan staat** (alleen lezen), vanaf de accountkaart of "Gebruik en facturering".
2. **Toegang vragen** aan een beheerder van de werkruimte (kan bewerken na goedkeuring).
3. **Binnenkomen vanuit een supportticket** als een werkruimtebeheerder bij het openen van het ticket het aanbod van 24 uur supporttoegang aan liet staan (kan bewerken zolang het aanbod loopt).

## Een sessie starten

1. Open de kaart van de organisatie onder "Accounts" in de [staffconsole](./admin-panel-overview.nl-NL.md)
   (zie [klantaccounts](./customer-accounts.nl-NL.md)).
2. Zoek de werkruimte onder "Supporttoegang". Elke rij heeft één status, de volgende stap als knop,
   en de rest onder de knop met drie puntjes. Op een telefoon staat de status onder de naam van de
   werkruimte, en blijft de volgende stap een knop.

| Status | Het betekent | Volgende stap | Onder de knop met drie puntjes |
|---|---|---|---|
| "Geen toegang" | Supporttoegang staat uit en je hebt niets gevraagd. | "Toegang vragen". Een beheerder van de werkruimte beslist. | |
| "Verzoek verstuurd" | Je vroeg erom en de beheerders hebben nog niet geantwoord. De regel onder de naam zegt wanneer het verzoek verloopt. | "Verzoek intrekken" trekt het terug. | "Meelezen", zolang de schakelaar aan staat |
| "Lezen staat aan" | De klant heeft supporttoegang aangezet. | "Meelezen". Je bezoek begint meteen. | "Vragen om te bewerken" |
| "Alleen lezen" | Je bent binnen om te lezen, tot de tijd onder de naam. Vroeg je om te bewerken, dan zegt de regel dat dat verzoek is verstuurd. | "Open" | "Vragen om te bewerken" (of "Verzoek intrekken"), "Bezoek met 24 uur verlengen", "Bezoek nu beëindigen" |
| "Kan bewerken" | Een beheerder keurde je verzoek goed. Je kunt bewerken tot de tijd onder de naam. | "Open" | "Bezoek met 24 uur verlengen" (zolang de schakelaar aan staat), "Bezoek nu beëindigen" |
| "Democoncept" | De werkruimte bevat een demo die nog niet is gepubliceerd. | Niets. Open het concept vanaf de pagina van de demo. | |

Een groene status betekent dat je nu in de werkruimte bent. Blauw betekent dat je verzoek op de
beheerders wacht.

Dezelfde stappen staan nog in "Gebruik en facturering", onder hun oudere namen: klap het account
open, kies de knop met drie puntjes bij de werkruimte en kijk onder "Aansluiten voor support".
Binnenkomen heet daar "Aansluiten voor support (24 uur)", verlengen "24 uur verlengen" en beëindigen
"Nu verlaten".

### Binnenkomen

Na "Meelezen" zegt de rij "Alleen lezen", met onder de naam de tijd waarop je bezoek eindigt. Kies
"Open" om naar binnen te gaan.

De beheerders van de werkruimte krijgen een melding en de e-mail "dembrane-medewerker heeft toegang
tot {workspace_name} voor ondersteuning".

### Toegang vragen

1. Kies "Toegang vragen". Kun je al lezen, dan heet de stap "Vragen om te bewerken" onder de knop
   met drie puntjes; die verstuurt hetzelfde verzoek.
2. Schrijf waarvoor je toegang nodig hebt. De notitie is optioneel, en de beheerders van die
   werkruimte lezen die. Bijvoorbeeld: "onderzoek naar het probleem met het rapport waarover je
   mailde".
3. Kies "Verzoek versturen".

De beheerders van de werkruimte krijgen een melding en de e-mail "dembrane-medewerker heeft toegang
gevraagd tot {workspace_name}". In hun werkruimte opent een venster met je naam, de werkruimte en
je notitie, met "Goedkeuren voor 24 uur" en "Weigeren".

- Terwijl je wacht, zegt de rij "Verzoek verstuurd" en "Verzoek intrekken".
- Keurt een beheerder het goed, dan begint je bezoek meteen en kun je 24 uur bewerken.
- Je kunt ook vragen terwijl je binnen bent om te lezen. Keurt een beheerder het goed, dan kan
  hetzelfde bezoek 24 uur bewerken vanaf de goedkeuring.
- Een verzoek waar niemand op antwoordt, verloopt na 7 dagen.
- Zet de klant supporttoegang aan terwijl je wacht, dan wordt het verzoek geannuleerd en kun je
  direct binnenkomen.

### Binnenkomen vanuit een supportticket

Opent een werkruimtebeheerder een ticket, dan ziet die een schakelaar "dembrane support toegang
geven tot deze werkruimte" (standaard uit; beschikbaar voor werkruimtebeheerders). Zet die hem aan,
dan draagt het ticket een aanbod van 24 uur supporttoegang tot die werkruimte.

1. Open het ticket in [Ondersteuning](./support-tickets.nl-NL.md) (`/admin/support`) en open het paneel "Context".
2. Controleer onder "Aansluiten voor support" de tijd in `"The customer let dembrane support in until ..."`.
3. Kies "Aansluiten voor support (24 uur)".

Je bezoek van 24 uur begint meteen, ook als de schakelaar voor supporttoegang van de werkruimte uit
staat, zonder aparte goedkeuring. Is het aanbod van 24 uur verlopen, gebruik dan de schakelaar van
de werkruimte of stuur een toegangsverzoek.

## Wat een sessie je laat doen

| Hoe die begon | Wat je kunt |
|---|---|
| Je kwam binnen terwijl supporttoegang aan stond | Projecten, gesprekken, rapporten en gebruik bekijken. Verder niets. |
| Een beheerder keurde je verzoek goed, voordat je binnenkwam of terwijl je meelas | Wat een werkruimtebeheerder kan, behalve mensen uitnodigen, leden beheren, werkruimte-instellingen wijzigen, of projecten, rapporten en gesprekken verwijderen. |
| Je kwam binnen vanuit een supportticket terwijl het aanbod van 24 uur liep | Dezelfde bewerkrechten als bij een goedgekeurd verzoek, voor het bezoek van 24 uur. |

Geen enkele sessie kan supporttoegang aan- of uitzetten, een supportverzoek goedkeuren of weigeren,
goedkeuren wie bij de werkruimte komt, leden verwijderen, rollen wijzigen, projecten delen of de
werkruimte verwijderen.

Je staat niet onder "Leden" van de werkruimte en neemt geen plek in.

## Een bezoek verlengen of beëindigen

Open de knop met drie puntjes van de rij. De regel onder de naam van de werkruimte zegt tot wanneer
je bezoek loopt.

- "Bezoek met 24 uur verlengen" begint de 24 uur opnieuw en geeft de beheerders een melding. Die
  staat er zolang de klant supporttoegang aan heeft. Het verlengt het recht om te bewerken niet:
  dat eindigt nog steeds 24 uur na de goedkeuring, en de rest van het bezoek is alleen lezen. Staat
  de schakelaar uit, dan is er geen verlengstap: als het bezoek eindigt, stuur je een nieuw verzoek.
- "Bezoek nu beëindigen" beëindigt je bezoek. Beëindig het als je klaar bent.
- Eindigt een bezoek, dan eindigt ook een goedkeuring om te bewerken. Kom je later opnieuw binnen,
  dan lees je alleen, tot een beheerder een nieuw verzoek goedkeurt.

## Hoe het eindigt

- Elke sessie eindigt vanzelf na 24 uur.
- Eindigt de laatste sessie in een werkruimte, dan zet de supportschakelaar van de klant zichzelf
  uit. De beheerders krijgen "Ondersteuningstoegang tot {workspace_name} uitgeschakeld". Om terug
  te komen, moet de schakelaar weer aan, of heb je een nieuw verzoek nodig.
- Zet de klant de schakelaar uit, dan eindigt elke open sessie meteen.

> [!TIP]
> Is jouw sessie de enige open sessie, dan zet "Bezoek nu beëindigen" ook de schakelaar van de
> klant uit. Rond af waarvoor je kwam voordat je het beëindigt.

## Wat de klant ziet

De beheerders en eigenaren van de werkruimte vinden "Toegangsgeschiedenis" in hun
werkruimte-instellingen. Die toont elke stap met je naam en het tijdstip, bijvoorbeeld
"dembrane-medewerker heeft toegang aangevraagd", "dembrane-medewerker is erbij gekomen voor
support", "dembrane-medewerker heeft de sessie verlengd" en "dembrane-medewerker is vertrokken".

Ze krijgen een e-mail als je toegang vraagt en als je binnenkomt, en een melding als je verlengt of
vertrekt.

## Gerelateerd

- [Supporttickets](./support-tickets.nl-NL.md): direct in een werkruimte komen vanuit het ticket van een klant.
- [Supporttoegang voor staff](../../features/staff-support-access.nl-NL.md): hetzelfde vanuit de klant bekeken.
- [Klantaccounts](./customer-accounts.nl-NL.md): de accountkaart, waar "Supporttoegang" staat.
- [Gebruik, facturatie en betalingen](./usage-and-billing-rollup.nl-NL.md): de andere tabel waar de werkruimteacties opengaan.
- [De staffconsole](./admin-panel-overview.nl-NL.md): wat de console toont en wat niet.
- [Rollen en rechten](../../features/roles-and-permissions.nl-NL.md): wat een werkruimtebeheerder kan.
