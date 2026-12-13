-- Run as the database owner against the approved target with psql.
-- Supply archive_role as a dedicated, time-limited login without other grants.
-- Keep it separate from APP_DB_ROLE and the people signing the review.
BEGIN;
GRANT USAGE ON SCHEMA public TO :"archive_role";

-- Locate the organisation and confirm the current administrator.
GRANT SELECT (id, name, deleted_at, is_partner)
  ON public.org TO :"archive_role";
GRANT SELECT (id, org_id, user_id, deleted_at, role)
  ON public.org_membership TO :"archive_role";
GRANT SELECT (id, directus_user_id)
  ON public.app_user TO :"archive_role";
GRANT SELECT (id, status)
  ON public.directus_users TO :"archive_role";
GRANT SELECT (id, email_verified)
  ON public.auth_user TO :"archive_role";

-- Verify the workspace, payer and access path.
GRANT SELECT (
  id, org_id, name, settings, visibility, deleted_at, billing_account_id, usage_context,
  handoff_status, handoff_target_team_id, partner_agreement_accepted_at,
  effective_client_team_id, billed_to_team_id, billed_to_workspace_id,
  data_owner_email, data_owner_org_name
) ON public.workspace TO :"archive_role";
GRANT SELECT (id, org_id, workspace_id, deleted_at, tier)
  ON public.billing_account TO :"archive_role";
GRANT SELECT (id, user_id, workspace_id, role, deleted_at, expires_at, source, custom_policies)
  ON public.workspace_membership TO :"archive_role";
GRANT SELECT (workspace_id)
  ON public.account_shared_workspace TO :"archive_role";
GRANT SELECT (org_id)
  ON public.partner_profile TO :"archive_role";
GRANT SELECT (id, client_org_id)
  ON public.partner_referral TO :"archive_role";

-- Reject originals already in the current document and signature registers.
GRANT SELECT (id, org_id, sha256, kind, reference)
  ON public.account_document TO :"archive_role";
GRANT SELECT (id, signed_pdf_sha256, evidence_sha256, sha256)
  ON public.account_signature TO :"archive_role";

-- File originals and record decisions. There is no delete or live update grant.
GRANT SELECT, INSERT ON public.account_archive_original, public.account_archive_source,
  public.account_archive_entry, public.account_archive_workspace TO :"archive_role";
GRANT UPDATE (published_at, published_by, withdrawn_at, withdrawn_by, withdrawal_reason)
  ON public.account_archive_entry TO :"archive_role";
COMMIT;
