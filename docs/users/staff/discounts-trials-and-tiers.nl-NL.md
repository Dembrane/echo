---
title: Abonnementen en kortingen
description: Hoe dembrane-medewerkers vanuit de accountacties het niveau van een account wijzigen, een korting instellen, een account een eigen AI-budget geven en een partnerorganisatie markeren, en de limieten van het gratis niveau wijzigen.
audience: staff
generated_by: docs generator
source_hash: sha256:c880a0c8151e57e8f69aa942e2fde7771f3293d4031449c66a8c47860755606f
---

# Abonnementen en kortingen

Een nieuwe klant koopt geen abonnement in het dashboard. Er is geen kassa, en een offerte
ondertekenen verandert het niveau niet. Jij stelt het niveau hier in. Op dezelfde plek staan de
korting, een eigen AI-budget voor een account en de partnermarkering. De waarden die elk gratis
account krijgt, staan onder [limieten van het gratis niveau](#limieten-van-het-gratis-niveau).

## De accountacties openen

1. Open "Gebruik en facturering" in de [staffconsole](./admin-panel-overview.nl-NL.md).
2. Zoek het account. Het zoekveld neemt de naam van een account, werkruimte of organisatie, of het
   e-mailadres van een werkruimtebeheerder.
3. Kies de knop met drie puntjes aan het eind van de rij.

## Het niveau wijzigen

1. Kies onder "Niveau wijzigen" het nieuwe niveau. Het scherm biedt Free en Changemaker.
2. Kies "Toepassen".
3. Bevestig met "Niveau wijzigen".

Wat de wijziging doet:

- Het niveau hoort bij het factuuraccount. Op een organisatieaccount verandert het elke interne
  werkruimte van die organisatie tegelijk.
- Een werkruimte die op een eigen account wordt gefactureerd, wijzig je via de eigen
  werkruimteacties. Klap de rij van het account open en gebruik de knop met drie puntjes bij de
  werkruimte.
- Naar Changemaker gaan zet het account op [beheerde facturatie](./managed-and-offline-billing.nl-NL.md).
  De bevestiging zegt: "Hiermee zet je het account op facturering die dembrane beheert: geen
  automatische Mollie-afschrijvingen en geen automatisch verlopen."
- Naar Free gaan: "Hiermee gaat het account terug naar standaard gratis facturering."

Omlaag gaan geldt meteen ("Een downgrade beperkt functies direct."):

- Privéprojecten, privéwerkruimtes en webhooks die er zijn, blijven. Nieuwe kunnen niet worden
  gemaakt.
- Het eigen logo van de werkruimte wordt weggehaald.
- De beheerders, eigenaren en leden met facturering van de werkruimte krijgen een melding in de app
  en de e-mail "{workspace_name} is overgezet naar {to_tier}". De werkruimte toont 7 dagen een
  banner.

> [!IMPORTANT]
> Je kunt het niveau niet wijzigen van een account dat met een kaartabonnement betaalt. Het scherm
> zegt: "Dit account heeft een actief abonnement. Vraag de klant om het op te zeggen via de
> factureringspagina voordat je het niveau aanpast."

## Een korting instellen

1. Kies onder "Korting" het "Type": "Beurs" of "Personeelskorting".
2. Vul het "Procent" in.
3. Kies "Korting opslaan".

De korting wordt bij het factuuraccount bewaard. Die geldt voor elke afschrijving van een
kaartabonnement, en de factuurpagina van de klant toont dan het percentage als toegepaste korting.
De prognose op "Gebruik en facturering" houdt er rekening mee.

## Het AI-budget van een account instellen

Een gratis account krijgt het standaard maandelijkse AI-budget uit de limieten van het gratis niveau
(EUR 5, tenzij staff het wijzigde). "AI-budget" in de accountacties geeft één account een eigen
bedrag, of geen limiet.

1. Vul onder "AI-budget" het "Bedrag per maand" in euro's in, of zet "Geen limiet" aan.
2. Kies eventueel "Tot", de laatste dag op dit budget. De dag die je kiest telt mee: het account
   gaat de dag erna om 00:00 UTC terug naar de standaard. De vroegste dag is vandaag in UTC, dus
   laat op de dag ten westen van UTC kan de kalender bij morgen beginnen.
3. Kies "AI-budget opslaan". "Wissen" zet het account meteen terug op de standaard.

Wat het doet:

- Het zit op het account dat betaalt. Voor een klantwerkruimte die het gratis tegoed van haar
  organisatie deelt, stel je het in op het organisatieaccount.
- Het geldt alleen zolang het account op het gratis abonnement zit. Betaalde accounts worden nooit
  beperkt.
- "Geen limiet" slaat alleen de controle van het budget over. De AI van het account wordt nog
  steeds vastgelegd en verschijnt op "AI-kosten" met "Geen limiet". Audio, project en de andere
  gratis limieten gelden nog steeds.
- Het bedrag gaat tot EUR 1.000 per maand. EUR 0 blokkeert alle AI voor het account.
- Het geldt bij de volgende AI-actie van het account. Elke keer opslaan en wissen staat in het
  auditspoor.

Gebruik het voor het project van een prospect in een salesgesprek, een pilot, of een account dat
deze maand wat meer nodig heeft.

## Limieten van het gratis niveau

"Free tier limits" (`/admin/free-tier-limits`) bevat "Limieten Free-abonnement", de waarden die elk
gratis account krijgt. Elke rij toont de waarde onder "Huidig", de "Standaard", wie hem het laatst
wijzigde, en een "Nieuwe waarde" met "Opslaan". Een wijziging bereikt elke server binnen een minuut.

| Limiet | Standaard | Opmerkingen |
|---|---|---|
| "Audio per maand" | 5 u | |
| "Audio per gesprek" | 1 u | |
| "Projecten" | 1 | |
| "Minimale popcorn-interval" | 5 min | Hoe vaak een gratis live popcornsessie mag analyseren. |
| "AI-budget per maand" | EUR 5,00 | In euro's, tot EUR 1.000. Bewaard in micro-euro's (EUR 1 = 1.000.000). |
| "AI-budget gehandhaafd" | Aan | De noodschakelaar, zie hieronder. |

Het AI-budget is wat een gratis account in een maand aan AI mag uitgeven, tegen de lijstprijzen van
de aanbieders. Het begint opnieuw op de 1e om 00:00 UTC. Klanten zien nooit euro's: hun kaart toont
"AI deze maand" als percentage. Is het budget op, dan stoppen AI-functies en nieuwe opnames voor dat
account tot de 1e, en krijgen de beheerders één e-mail.

> [!WARNING]
> "AI-budget gehandhaafd" op "Uit: kosten worden geregistreerd, niemand wordt geblokkeerd" zet
> binnen een minuut elke budgetcontrole voor elk gratis account uit. Kosten worden nog steeds
> vastgelegd en geprijsd. Klanten zien geen AI-banner zolang het uit staat; hun kaart toont nog
> steeds "AI deze maand". Gebruik het alleen als het budget mensen per vergissing blokkeert, en zet
> het daarna weer aan.

## Een partnerorganisatie markeren

Vink op een organisatieaccount "Partner" aan onder "Partnerorganisatie".

De markering is voor de eigen administratie van dembrane. Die verandert niet wat de organisatie kan:
elke eigenaar of beheerder van een organisatie kan een werkruimte aanmaken voor een externe
organisatie, met of zonder de markering. Zie
[werkruimtes voor externe klanten](../host-partner/external-client-workspaces.nl-NL.md).

## Een betaald niveau met een einddatum

Wil je een betaald niveau tot een datum laten lopen en dan laten stoppen, gebruik dan "{tier} houden
tot een datum" als je het account van beheerde facturatie haalt. Zie
[weg van beheerde facturatie](./managed-and-offline-billing.nl-NL.md#weg-van-beheerde-facturatie).

## Gerelateerd

- [Beheerde facturatie](./managed-and-offline-billing.nl-NL.md): wat een betaald niveau ingesteld door staff betekent voor de facturatie.
- [Gebruik, facturatie en betalingen](./usage-and-billing-rollup.nl-NL.md): de tabel waar deze acties opengaan.
- [Klantaccounts](./customer-accounts.nl-NL.md): de offerte die voor een wijziging van niveau komt.
- [AI-kosten](./usage-and-billing-rollup.nl-NL.md#ai-kosten): wat de AI van elk account kostte, en het budget.
- [Abonnementen en facturatie](../../features/tiers-and-billing.nl-NL.md): wat elk niveau bevat, voor de klant.
- [Partnerprogramma](../../features/partner-program.nl-NL.md): werkruimtes voor externe organisaties.
