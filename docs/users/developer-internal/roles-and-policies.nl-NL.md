---
title: Rollen en beleid in de code
description: Hoe het package access beslist wie wat mag. Rollen, sets policies, poorten per niveau, hoe een rol wordt bepaald voor een werkruimte of een project, rechten van staff, en hoe je een policy toevoegt.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:078d9516b8af55483d37bba54adb82c0813362ecec2bb1b34ace7e354cf129ba
---

# Rollen en beleid in de code

Een rol is een naam op een lidmaatschapsrij. Wat die toestaat, is een set policies, en code die een actie bewaakt, vraagt om één policy op naam. Alles staat in `dembrane/platform/packages/access/src`.

Wat elke rol kan, in gewone woorden, lees je bij [rollen en rechten](../../features/roles-and-permissions.nl-NL.md).

## De bestanden

| Bestand | Wat erin staat |
|---|---|
| `policies.ts` | De rollen in een werkruimte, elke policy, de rolpresets (`ROLE_POLICIES`) en de poorten per niveau (`TIER_REQUIRED`). |
| `org.ts` | De rollen in een organisatie en de policies voor klantaccounts. |
| `resolve.ts` | Welke rol iemand heeft in een werkruimte of project. |
| `authorize.ts` | De klasse `Access`: de enige manier waarop een service toegang krijgt. |
| `staff.ts` | De benoemde rechten van staff en hun auditspoor. |
| `store.ts`, `drizzle.ts`, `memory.ts` | De rijen die een beslissing leest: een interface, de implementatie in Drizzle, en een tweeling in het geheugen voor tests. |

## Rollen in een werkruimte en hun policies

De rollen in een werkruimte zijn `observer`, `external`, `member`, `billing`, `admin` en `owner`. Een bewaarde `viewer` is een oude naam en wordt gelezen als `member`. Het dashboard toont `owner` als "Beheerder".

De presets zijn gebouwd uit vier groepen:

| Groep | Policies |
|---|---|
| Lezen | `project:read`, `conversation:read`, `report:view` |
| Bijdragen | `project:update`, `chat:use`, `report:generate` |
| Beheren | Projecten verwijderen, delen en verplaatsen, een project privé maken, rapporten verwijderen, `member:invite`, `member:manage`, `settings:manage`, en de werkruimtefuncties zoals `workspace:set_private`, `workspace:whitelabel` en `workspace:webhooks` |
| Facturering | `workspace:view_usage`, `workspace:view_invoices`, `workspace:update_payment`, `upgrade:request` |

| Rol | Heeft |
|---|---|
| `observer` | Lezen |
| `external` | Lezen, Bijdragen |
| `member` | Lezen, Bijdragen, plus `project:create`, `conversation:delete`, `report:publish`, `workspace:view_usage` |
| `billing` | Alleen Facturering. Helemaal geen projectdata, ook geen privéproject dat met diegene is gedeeld. |
| `admin` | Lezen, Bijdragen, Beheren, Facturering, plus `project:create`, `conversation:delete`, `report:publish` |
| `owner` | Elke policy |

`ROLE_POLICIES` in `policies.ts` is de precieze lijst. Lees die voordat je op een detail bouwt.

Een lidmaatschap kan ook extra policies hebben in de kolom `custom_policies`. Alleen bekende namen van policies tellen, dus een losse waarde kan de toegang nooit verbreden. Er is geen interface om ze in te stellen.

### De rangorde is geen lijst met rechten

`ROLE_RANK` ordent de rollen: observer 0, external 1, member 2, billing 3, admin 4, owner 5. Die wordt alleen gebruikt om te voorkomen dat iemand een rol geeft die hoger is dan de eigen rol. `billing` staat boven `member` en kan veel minder.

## Poorten per niveau

Sommige policies vragen ook dat het factuuraccount van de werkruimte op een bepaald niveau zit. De niveaus zijn, op volgorde, `free`, `innovator`, `changemaker` en `guardian`.

| Policy | Vraagt minstens |
|---|---|
| `project:share`, `project:set_private`, `workspace:set_private` | Innovator |
| `workspace:whitelabel`, `workspace:webhooks` | Changemaker |

De tabel in de code is `TIER_REQUIRED`. Het niveau is het niveau van het factuuraccount dat voor de werkruimte betaalt. Het is geen kolom op de werkruimte.

## Hoe een controle loopt

Voor een werkruimte of project leest een service niet zelf een lidmaatschapsrij. Die roept de klasse `Access` aan, meestal via `projectFor` of `workspaceFor` uit `@dembrane/http`, en noemt de policy die nodig is. De aanroep heeft deze vorm:

```ts
const access = await projectFor(deps.access, who, projectId, "report:generate");
```

`Access` doet dan drie dingen:

1. Die bepaalt de rol van de aanroeper op het project of de werkruimte. Is er geen, dan gooit die een fout dat het niet is gevonden, zodat niet wordt bevestigd dat de resource bestaat.
2. Die controleert de policy tegen de preset van de rol en de extra policies van het lidmaatschap. Een ontbrekende policy is een 403 met de code `access.forbidden`.
3. Die controleert de poort voor het niveau, als de policy er een heeft. Een te laag niveau is een 403 met de code `billing.tier_required`, en de fout noemt het vereiste niveau.

De helpers in `@dembrane/http` pakken dit in en zetten de weigering die elk oppervlak van de API stuurt. Zit een werkruimte onder het niveau dat een policy vraagt, dan meldt `projectFor` eerst de poort voor het niveau, welke rol het ook is, omdat dat de upgrade is die het dashboard aanbiedt.

## Hoe een rol wordt bepaald

`resolveWorkspace` en `resolveProject` in `resolve.ts` lezen alleen de store, dus je kunt ze testen met die in het geheugen.

Voor een werkruimte:

1. Een direct, niet verlopen lidmaatschap wint altijd, ook als de rol in de organisatie meer zou geven.
2. Anders wordt de rol afgeleid van de rol in de organisatie. Een `owner` van de organisatie is beheerder in elke werkruimte van de organisatie. Een `admin` van de organisatie is beheerder in werkruimtes die open zijn voor de organisatie. Een `member` van de organisatie krijgt alleen een rol in werkruimtes die nog een oude erfvlag hebben. De rol `billing` in de organisatie geeft niets.
3. Iemand die uit een werkruimte is verwijderd, komt niet terug via de rol in de organisatie. Terugkomen gaat via een nieuwe uitnodiging.

Voor een project:

1. De aanroeper heeft een rol in de werkruimte nodig die `project:read` heeft. Daarom krijgt `billing` in de werkruimte geen projectdata.
2. Een project dat zichtbaar is voor de werkruimte, staat open voor die rol.
3. Een privéproject staat open voor beheerders en eigenaren van de werkruimte, en voor anderen alleen met een gedeelde toegang in `project_membership`. Delen gaat nooit over werkruimtes heen.

Een gebruiker die de onboarding niet afrondde, heeft geen rij in `app_user` en komt in geen enkele werkruimte.

## Rollen in een organisatie

De rollen in een organisatie zijn `member`, `billing`, `admin` en `owner`. Er is geen extern of waarnemer op het niveau van de organisatie.

Acties op een organisatie worden gecontroleerd op de naam van de rol, met `requireOrgRole` in `packages/tenancy/src/service/orgs.ts`. De enige policies op het niveau van de organisatie zijn de vijf voor het klantaccount: `account:read`, `account:sign`, `account:billing`, `account:tasks` en `account:support`. De rollen `billing`, `admin` en `owner` hebben ze alle vijf. Een gewone `member` heeft er geen.

Bewakingen die het waard zijn om te kennen als je aan code voor lidmaatschap werkt:

- Niemand kan een rol geven die hoger is dan de eigen rol.
- De laatste beheerder of eigenaar kan niet worden teruggezet, en de laatste eigenaar kan niet worden verwijderd.
- Iemand zit in een organisatie of erbuiten, nooit allebei. Wie `external` is in een werkruimte, kan geen beheerder of eigenaar van de organisatie worden.

## Staff

De rechten van staff hebben namen, en elk gebruik wordt in `staff_audit_event` geschreven voordat de actie draait. `requireStaff` in `staff.ts` doet beide.

- Er zijn 13 rechten voor staff: `staff:billing`, `staff:set_tier`, `staff:workspaces`, `staff:support_join`, `staff:support`, `staff:support_open`, `staff:training`, `staff:feedback`, `staff:accounts`, `staff:announcements`, `staff:privacy`, `staff:webhooks` en `staff:grant`.
- Iemand met de rol `Administrator` heeft ze allemaal. Niemand anders heeft er een.
- Een API-sleutel voor staff is een sessie van staff met een vaste lijst van deze rechten, gemaakt vanaf de commandline met `bun run accounts:staff-key`. Een sleutel zorgt nooit voor een e-mail aan een klant: een offerte versturen met `notify`, een bericht versturen of een demo publiceren met de uitnodiging om in te loggen, antwoordt voor een sleutel 403 `staff.key_cannot_email` en verandert niets. Een offerte zonder `notify` mailt niemand, dus een sleutel mag die versturen; het antwoord bevat `customer_links` voor de eigen e-mail van de eigenaar van de deal. Een ingelogde persoon verstuurt vanaf de pagina's voor staff. `assertPersonSends` in het package accounts is de enige plek die dat beslist.
- Geen enkele route kan iemand staff maken. Dat gebeurt vanaf de commandline met toegang tot de database: `bun run staff:access list`, `grant <email> --by <staff-email>` of `revoke <email> --by <staff-email>`.
- Rechten van staff lezen nooit projectdata van klanten. Staff komt daar alleen bij via een supportsessie, een lidmaatschap van de werkruimte dat net als elk ander wordt bepaald. Een sessie die de klant opende met de vaste schakelaar, is alleen lezen (`SUPPORT_READ_ONLY`). Een sessie die via een verzoek is goedgekeurd, mag als beheerder handelen, maar nooit op leden, instellingen of verwijderen (`SUPPORT_APPROVED`). De goedkeuring duurt 24 uur en eindigt met de sessie: elk pad dat een supportlidmaatschap beëindigt, roept `endSupportApprovals` aan, omdat een terugkerende medewerker dezelfde rij terugkrijgt en met alleen lezen moet beginnen.
- Een demo die staff bouwde, is geen projectdata van een klant. Met `staff:accounts` opent staff de presentatie via het ID van de demo, zolang die een concept of gepubliceerd is (`demoDeck` in het package accounts). De route neemt geen project- of sessie-ID en levert alleen de sessie die de bouw van de demo vulde.

[Supporttoegang voor staff](../../features/staff-support-access.nl-NL.md) beschrijft dit vanuit de klant.

## Een policy toevoegen

1. Voeg de naam toe aan `POLICIES` in `policies.ts`. `owner` heeft die meteen, omdat de preset voor de eigenaar elke policy is.
2. Voeg die toe aan de groep of de rolpresets die hem moeten hebben.
3. Voeg die toe aan `TIER_REQUIRED` als een niveau hem bewaakt.
4. Vraag erom in de service, via `projectFor` of `workspaceFor`.
5. Breid de tests in `packages/access/test` uit.
6. Werk [rollen en rechten](../../features/roles-and-permissions.nl-NL.md) bij in dezelfde pull request.

## Gerelateerd

- [Rollen en rechten](../../features/roles-and-permissions.nl-NL.md)
- [Abonnementen en facturatie](../../features/tiers-and-billing.nl-NL.md)
- [Supporttoegang voor staff](../../features/staff-support-access.nl-NL.md)
- [Het datamodel](./data-model.nl-NL.md)
- [Architectuur](./architecture.nl-NL.md)
- [Authenticatie](../developer-external/authentication.nl-NL.md)
