---
title: Tweestapsverificatie verplichten
description: Vraag iedereen in je organisatie om een tweede stap bij het inloggen, en laat ze die direct na het inloggen instellen.
audience: host
---

# Tweestapsverificatie verplichten

Je organisatie kan tweestapsverificatie verplichten. Dat geldt voor de organisatie en al haar
werkruimtes. Het staat uit totdat een eigenaar of beheerder het aanzet.

Open in dembrane de instellingen van je organisatie, kies "Beveiliging en privacy" en open
"Inloggen" in het menu.

## Hoe leden eraan voldoen

Onder "Hoe leden eraan voldoen" kies je uit twee opties. De tweede verschijnt zodra je
organisatie [inloggen met Microsoft](./sign-in-with-microsoft.nl-NL.md) heeft gekoppeld.

- **Authenticator-app of Microsoft**: de tweestapsverificatie van dembrane (een code van zes
  cijfers uit een authenticator-app, met herstelcodes), of een Microsoft-login die een tweede
  stap meldt. Niet elke Microsoft-login meldt dit. Dan gebruikt de persoon de
  tweestapsverificatie van dembrane.
- **Alleen Microsoft**: iedereen met een adres op je geverifieerde domeinen moet met Microsoft
  inloggen, zoals beschreven onder [Verplicht het](./sign-in-with-microsoft.nl-NL.md#verplicht-het).
  Leden met een ander e-mailadres, zoals gasten en externe adviseurs, gebruiken een
  authenticator-app.

Met "Onze Microsoft vereist tweestapsverificatie, dus elke Microsoft-login telt" telt elke
Microsoft-login. Vink dit alleen aan als jullie Microsoft iedereen om een tweede stap vraagt.
dembrane legt vast wie het heeft bevestigd en wanneer.

Voor "Alleen Microsoft" moet een domein geverifieerd zijn, je eigen testlogin geslaagd zijn en
moet dembrane weten dat jullie Microsoft om een tweede stap vraagt: het vakje is aangevinkt of
je testlogin meldde er een. De pagina zegt wat er nog ontbreekt.

Een Google-login, een code per e-mail of alleen een wachtwoord telt niet.

## Zet het aan

Zet eerst zelf tweestapsverificatie aan; de schakelaar vraagt erom als je dat nog niet hebt.
Kies daarna "Tweestapsverificatie is verplicht". Voordat je bevestigt, laat dembrane zien
hoeveel leden het nog niet hebben.

"Aantal keer dat een lid het instellen kan overslaan" bepaalt hoe vaak iemand het kan
uitstellen: nooit, of een tot vijf keer. Standaard is het twee keer. Overslaan geldt tot
middernacht, Midden-Europese tijd, op alle apparaten van die persoon.

De pagina "Inloggen" laat per lid zien: ingesteld, hoe vaak die het nog kan overslaan, of niet ingesteld.

## Wat leden zien

Na het inloggen ziet een lid zonder tweestapsverificatie de stappen om het in te stellen: een
QR-code scannen, de code uit de app invoeren en daarna de herstelcodes bewaren. Zolang er keren
over zijn, kunnen ze "Vandaag overslaan" kiezen.

Zijn die op, dan stellen ze het in voordat de organisatie opengaat. Ze blijven ingelogd en
kunnen hun accountinstellingen, hulp en andere organisaties gewoon openen.

Agents en API-sleutels volgen de persoon van wie ze zijn. Zij zien de stappen om in te stellen
nooit, dus telt voor hen elke dag als één keer overslaan, vanaf de dag dat de verplichting is
aangezet, of vanaf de dag dat de persoon erbij kwam als dat later is. Mag er twee keer worden
overgeslagen, dan werken ze die twee dagen en wachten ze daarna tot de persoon
tweestapsverificatie heeft ingesteld.

Deelnemers die zonder account opnemen, merken er niets van.

Wie inlogt met een code per e-mail of met Google en geen wachtwoord heeft, kan
tweestapsverificatie instellen binnen 10 minuten na het inloggen.

Zolang een organisatie het verplicht, kunnen haar leden het niet uitzetten.

## Iemand is de telefoon kwijt

Inloggen kan met een van de herstelcodes. Zijn die er niet, dan kan een eigenaar van de
organisatie "Resetten" kiezen naast de naam. Dit verwijdert de authenticator en de herstelcodes
en logt de persoon overal uit; bij de volgende keer inloggen stelt die het opnieuw in. De
persoon en alle eigenaren krijgen een e-mail.

Is de enige eigenaar van een organisatie zowel de telefoon als de herstelcodes kwijt, dan neemt
die contact op met dembrane support.

Wie ook bij een andere organisatie hoort, heeft geen knop "Resetten", omdat de
tweestapsverificatie daar ook wordt gebruikt. Vraag dembrane support om die te resetten.

## De bescherming verlagen

De verplichting uitzetten, vaker overslaan toestaan en elke Microsoft-login meetellen vragen je
om de naam van je organisatie te typen, vereisen een login van de afgelopen 10 minuten en sturen
alle eigenaren een e-mail.
Terug van "Alleen Microsoft" vraagt hetzelfde, met je geverifieerde domein om te typen.

Zet je de verplichting uit terwijl "Alleen Microsoft" is gekozen, dan blijft inloggen met
Microsoft verplicht. Stop dat met "Verplichting stoppen" onderaan de pagina.
