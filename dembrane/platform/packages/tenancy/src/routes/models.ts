import { p } from "@dembrane/legacy-shape";

/**
 * The request models of the tenancy routes, field for field as the old API's pydantic
 * models declared them (order matters: pydantic reports errors in declaration order).
 */
const optStr = (opts: { min?: number; max?: number } = {}) =>
  p.optional(p.nullable(p.str(opts)), null);
const optBool = () => p.optional(p.nullable(p.bool()), null);

export const CreateWorkspace = p.model({
  name: p.required(p.str({ min: 1, max: 100 })),
  org_id: optStr(),
  visibility: p.optional(
    p.literal("open_to_organisation", "invite_only", "private"),
    "open_to_organisation",
  ),
  // Accepted for old clients and ignored: org members no longer inherit access.
  inherit_organisation_members: p.optional(p.bool(), false),
  data_owner_org_name: optStr({ max: 255 }),
  data_owner_email: p.optional(p.nullable(p.email()), null),
  partner_agreement_accepted: p.optional(p.bool(), false),
});

/** Legacy pilot and pioneer are refused here: they disabled every paid feature (spec L-17). */
export const SetTier = p.model({
  tier: p.required(p.literal("free", "innovator", "changemaker", "guardian")),
  reason: p.required(p.str({ min: 1, max: 500 })),
});

export const PreviewDowngradeQuery = {
  to_tier: p.required(p.literal("pilot", "pioneer", "innovator", "changemaker", "guardian")),
};

/** `refresh` bypassed a cache the platform does not keep; it is still validated. */
export const UsageQuery = {
  refresh: p.optional(p.bool(), false),
  month_offset: p.optional(p.int(), 0),
};

export const HandoffInitiate = p.model({
  target_organisation_id: p.required(p.str()),
  message: optStr({ max: 1000 }),
});

export const UpdateSettings = p.model({
  name: optStr(),
  description: optStr(),
  context: optStr(),
  logo_url: optStr(),
  visibility: p.optional(
    p.nullable(p.literal("open_to_organisation", "invite_only", "private")),
    null,
  ),
  // Accepted and ignored: org members no longer inherit workspace access.
  inherit_organisation_members: optBool(),
  allow_support_access: optBool(),
  legal_basis: p.optional(
    p.nullable(p.literal("client-managed", "consent", "dembrane-events")),
    null,
  ),
  privacy_policy_url: optStr(),
});

export const DataOwnership = p.model({
  usage_context: p.optional(p.nullable(p.literal("internal", "external")), null),
  data_owner_org_name: optStr(),
  data_owner_email: optStr(),
  partner_agreement_accepted: optBool(),
});

export const ChangeRole = p.model({ role: p.required(p.str()) });

/** A built-in role, or one of the organisation's own by id. */
export const ChangeWorkspaceRole = p.model({ role: optStr(), custom_role_id: optStr() });

export const SaveRole = p.model({
  name: p.required(p.str({ max: 80 })),
  description: optStr({ max: 500 }),
  policies: p.required(p.list(p.str(), { max: 100 })),
});

export const AccessReportQuery = { language: optStr({ max: 10 }) };

/** Both always sent; null leaves that limit off. The bounds are the table's checks. */
export const SessionPolicyBody = p.model({
  idle_minutes: p.required(p.nullable(p.int({ ge: 5, le: 1440 }))),
  absolute_minutes: p.required(p.nullable(p.int({ ge: 60, le: 10080 }))),
});

export const TwoStepBody = p.model({
  required: p.required(p.bool()),
  skips_allowed: p.required(p.int({ ge: 0, le: 5 })),
});

export const TwoStepProviderBody = p.model({ confirmed: p.required(p.bool()) });

export const ProjectListQuery = {
  search: optStr(),
  offset: p.optional(p.int({ ge: 0 }), 0),
  limit: p.optional(p.int({ ge: 1, le: 100 }), 15),
};

export const CreateProject = p.model({
  name: p.optional(p.str(), "New Project"),
  language: p.optional(p.str(), "en"),
  // A key from @dembrane/projects' template registry; without one, the project starts bare
  // as it always did (old clients, the iOS app before it sends one).
  template_key: optStr({ max: 64 }),
  // Settings the host accepted from the setup suggestions (ECHO-1043), written over the
  // preset in the same transaction. Only preset fields; @dembrane/projects validates them.
  overrides: p.optional(p.nullable(p.dict()), null),
  // What the host kept from the context digest (ECHO-1055): context, key terms, tags, the
  // name box label, Verify topics, an Explore prompt, host script steps and the goal.
  // @dembrane/projects holds it to its allow-list.
  digest: p.optional(p.nullable(p.dict()), null),
});

export const SupportEventsQuery = {
  page: p.optional(p.int({ ge: 1 }), 1),
  limit: p.optional(p.int({ ge: 1, le: 100 }), 20),
};

export const AddShare = p.model({ email: p.required(p.email()) });

export const CreateOrg = p.model({ name: p.required(p.str({ min: 1, max: 100 })) });

export const UpdateOrg = p.model({
  name: optStr({ min: 1, max: 100 }),
  description: optStr({ max: 2000 }),
  logo_url: optStr(),
});

export const PendingInvitesQuery = { workspace_id: optStr() };

export const InviteToOrg = p.model({
  email: p.required(p.email()),
  role: p.optional(p.literal("member", "admin", "billing", "owner"), "member"),
});

export const SaveSignIn = p.model({
  tenant_id: p.required(p.str({ min: 1, max: 100 })),
  client_id: p.required(p.str({ min: 1, max: 100 })),
  client_secret: optStr({ max: 500 }),
  secret_expires_on: optStr({ max: 10 }),
});

export const AddSignInDomain = p.model({ domain: p.required(p.str({ min: 1, max: 253 })) });

export const StartSignInSetup = p.model({
  domain: p.required(p.str({ min: 1, max: 253 })),
  tenant_id: p.required(p.str({ min: 1, max: 100 })),
});

export const OpenSetupLink = p.model({ token: p.required(p.str({ min: 1, max: 100 })) });

export const UseSetupLink = p.model({
  token: p.required(p.str({ min: 1, max: 100 })),
  client_id: p.required(p.str({ min: 1, max: 100 })),
  client_secret: p.required(p.str({ min: 1, max: 500 })),
  secret_expires_on: p.required(p.str({ min: 1, max: 10 })),
});

export const SetSignInEnforcement = p.model({
  enforced: optBool(),
  owners_keep_password: optBool(),
});
