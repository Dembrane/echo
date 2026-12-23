import type { TwoStepStatus } from "./two-step";

/** The words of the access report's CSV files, in English or Dutch. */
const en = {
  yes: "yes",
  no: "no",
  twoStep: (status: TwoStepStatus, skipsLeft: number) =>
    ({
      app: "On",
      provider: "Set up with Microsoft",
      skipping: `${skipsLeft} ${skipsLeft === 1 ? "skip" : "skips"} left`,
      not_set_up: "Not set up",
    })[status],
  openProjects: "All projects that are not private",
  peopleColumns: [
    "Name",
    "Email",
    "Workspace",
    "Project",
    "Role",
    "Role type",
    "Extra permissions",
    "Access through",
    "Since",
    "Given by",
    "Invitation accepted",
    "Invited by",
    "Ends",
    "Last sign-in",
    "Two-step sign-in",
  ],
  invitationColumns: ["Email", "Workspace", "Project", "Role", "Invited by", "Invited", "Expires"],
  agentColumns: ["Name", "Email", "Agent", "Connected", "Last used", "Expires"],
  webhookColumns: ["Name", "Sends to", "Workspace", "Project", "Status", "Added by", "Added"],
  permissionColumns: {
    permission: "Permission",
    code: "Code",
    appliesTo: "Applies to",
    plan: "Needs plan",
  },
  roleKind: { builtIn: "built-in", custom: "custom" },
  scope: { workspace: "workspace", organisation: "organisation" },
  access: {
    organisation: "Organisation membership",
    direct: "Direct membership",
    inherited: "Organisation role",
    project_share: "Project share",
    support: "dembrane support visit",
  },
  roles: {
    observer: "Observer",
    external: "External",
    member: "Member",
    billing: "Billing",
    admin: "Admin",
    owner: "Owner",
  },
  permissions: {
    "project:read": "Open projects",
    "project:create": "Create projects",
    "project:update": "Edit projects",
    "project:delete": "Delete projects",
    "project:share": "Share private projects",
    "project:set_private": "Make projects private",
    "project:move": "Move projects",
    "conversation:read": "Read conversations",
    "conversation:delete": "Delete conversations",
    "chat:use": "Use chat",
    "report:view": "Read reports",
    "report:generate": "Create reports",
    "report:publish": "Publish reports",
    "report:delete": "Delete reports",
    "member:invite": "Invite members",
    "member:manage": "Manage members",
    "settings:manage": "Manage workspace settings",
    "workspace:view_usage": "See usage",
    "workspace:view_invoices": "See invoices",
    "workspace:update_payment": "Change payment details",
    "workspace:export": "Export workspace data",
    "workspace:set_private": "Make the workspace private",
    "workspace:whitelabel": "Use own branding",
    "workspace:webhooks": "Manage webhooks",
    "upgrade:request": "Request an upgrade",
    "account:read": "See the organisation account",
    "account:sign": "Sign agreements",
    "account:billing": "Manage billing details",
    "account:tasks": "Handle account tasks",
    "account:support": "Contact account support",
    "org:manage": "Manage organisation settings",
    "ai:read": "See which AI providers are used",
  },
};

type Text = typeof en;

const nl: Text = {
  yes: "ja",
  no: "nee",
  twoStep: (status, skipsLeft) =>
    ({
      app: "Aan",
      provider: "Ingesteld via Microsoft",
      skipping: `nog ${skipsLeft} keer overslaan`,
      not_set_up: "Niet ingesteld",
    })[status],
  openProjects: "Alle projecten die niet privé zijn",
  peopleColumns: [
    "Naam",
    "E-mail",
    "Werkruimte",
    "Project",
    "Rol",
    "Soort rol",
    "Extra rechten",
    "Toegang via",
    "Sinds",
    "Gegeven door",
    "Uitnodiging geaccepteerd",
    "Uitgenodigd door",
    "Eindigt",
    "Laatst ingelogd",
    "Tweestapsverificatie",
  ],
  invitationColumns: [
    "E-mail",
    "Werkruimte",
    "Project",
    "Rol",
    "Uitgenodigd door",
    "Uitgenodigd",
    "Verloopt",
  ],
  agentColumns: ["Naam", "E-mail", "Agent", "Gekoppeld", "Laatst gebruikt", "Verloopt"],
  webhookColumns: [
    "Naam",
    "Stuurt naar",
    "Werkruimte",
    "Project",
    "Status",
    "Toegevoegd door",
    "Toegevoegd",
  ],
  permissionColumns: {
    permission: "Recht",
    code: "Code",
    appliesTo: "Geldt voor",
    plan: "Vereist abonnement",
  },
  roleKind: { builtIn: "standaard", custom: "eigen" },
  scope: { workspace: "werkruimte", organisation: "organisatie" },
  access: {
    organisation: "Lidmaatschap van de organisatie",
    direct: "Direct lidmaatschap",
    inherited: "Rol in de organisatie",
    project_share: "Gedeeld project",
    support: "Supportbezoek van dembrane",
  },
  roles: {
    observer: "Waarnemer",
    external: "Extern",
    member: "Lid",
    billing: "Facturatie",
    admin: "Beheerder",
    owner: "Eigenaar",
  },
  permissions: {
    "project:read": "Projecten openen",
    "project:create": "Projecten aanmaken",
    "project:update": "Projecten bewerken",
    "project:delete": "Projecten verwijderen",
    "project:share": "Privéprojecten delen",
    "project:set_private": "Projecten privé maken",
    "project:move": "Projecten verplaatsen",
    "conversation:read": "Gesprekken lezen",
    "conversation:delete": "Gesprekken verwijderen",
    "chat:use": "Chat gebruiken",
    "report:view": "Rapporten lezen",
    "report:generate": "Rapporten maken",
    "report:publish": "Rapporten publiceren",
    "report:delete": "Rapporten verwijderen",
    "member:invite": "Leden uitnodigen",
    "member:manage": "Leden beheren",
    "settings:manage": "Werkruimte-instellingen beheren",
    "workspace:view_usage": "Gebruik bekijken",
    "workspace:view_invoices": "Facturen bekijken",
    "workspace:update_payment": "Betaalgegevens wijzigen",
    "workspace:export": "Werkruimtegegevens exporteren",
    "workspace:set_private": "De werkruimte privé maken",
    "workspace:whitelabel": "Eigen huisstijl gebruiken",
    "workspace:webhooks": "Webhooks beheren",
    "upgrade:request": "Een upgrade aanvragen",
    "account:read": "Het organisatieaccount bekijken",
    "account:sign": "Overeenkomsten ondertekenen",
    "account:billing": "Factuurgegevens beheren",
    "account:tasks": "Accounttaken afhandelen",
    "account:support": "Contact opnemen met accountsupport",
    "org:manage": "Organisatie-instellingen beheren",
    "ai:read": "Zien welke AI-aanbieders gebruikt worden",
  },
};

export function reportText(language: string | null) {
  const t = language?.toLowerCase().startsWith("nl") ? nl : en;
  return {
    ...t,
    permission: (key: string) => (t.permissions as Record<string, string>)[key] ?? key,
    role: (name: string) => (t.roles as Record<string, string>)[name] ?? name,
  };
}

/**
 * One CSV cell. Names and role names are typed by people, so a cell a spreadsheet would run
 * as a formula is prefixed with an apostrophe.
 */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** RFC 4180 with a byte order mark, which is how Excel knows the file is UTF-8. */
export function csvText(rows: readonly (readonly string[])[]): string {
  return `﻿${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}
