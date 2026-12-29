# MFA restoration and final acceptance

Source baseline `5477b4a`. This is a static inventory. No hosted check is marked passed. Keep this list current whenever a checkpoint changes. Record each result on the restoration ticket with environment, commit, batch run and attempt, date, actor, check, expected and observed result, and redacted evidence. Never record a TOTP, recovery code, token, gate UUID or personal payload.

## Return to enforced operation

The private SQL singleton `site_mfa_private.site_mode` defaults to `required`.
Only a privileged SQL owner may explicitly set `temporary-pause`. The SQL
helper treats a missing row as required. This configuration is not yet connected
to action gates and does not change enforcement. Before activation, reconcile
the SQL setting with the server-side `AI_OPS_SITE_MFA_MODE` setting in each
environment. Restore both to required and verify effective gate behaviour with
real caller roles before final acceptance.

- [ ] Review the temporary change list and restore enforcement in every affected web, Worker, Edge and SQL path. Reverse configuration changes per environment and verify effective settings. Use forward migrations for deployed changes. Preserve existing factors, original access restrictions and audit history.
- [ ] Confirm enrolment and verification in Supabase Auth against local `supabase/config.toml` and both hosted project settings. Retest from a new session and a session issued before restoration. Unverified sessions must not retain elevated access.
- [ ] Run positive and negative cases locally with synthetic users, then on the exact staging deployment. After acceptance repeat safe production checks on that same promoted revision. Use controlled fixtures for irreversible actions. Record unverified cases explicitly and keep the ticket open until covered.

## Session and browser checks

- [ ] Test `/api/auth/sign-in`, `/mfa` and `/api/auth/mfa/enroll` with first enrolment and an existing verified factor. Verify factor selection, challenge, refresh, safe return and sign-out.
- [ ] Test `/api/auth/mfa/verify` and `/api/auth/mfa/aal2-probe`. Valid verification persists elevated assurance and records reauthentication. Wrong, expired or reused codes, invalid factor, stale session and cross-origin writes must fail without issuing elevation or a usable gate.
- [ ] Open a protected page directly before and after verification. Check `apps/web/app/(app)/layout.tsx`, `apps/web/lib/auth.ts`, server client, platform reads and Edge probe. No restricted data may render for an unauthorised session.

## Edge and action matrix

Check every row independently through the UI where available and the actual API or RPC. Names identify `supabase/functions/<slug>/index.ts`. For AAL2 operations require the allowed owner at elevated assurance. For one-time gates verify issuance after fresh MFA, successful use once, and rejection of missing, malformed, expired, reused, wrong-owner and wrong-action proofs with no side effects. A resumed request can use the original session cookie where the contract accepts a verified one-time gate. Test that a cookie alone cannot substitute for that proof.

| Check | Surface and Edge handler                                                     | Expected proof                                                                                                                                                                    |
| ----- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ ]   | Data Sources Apple setup `apple-bridge-device` POST                          | `apple_bridge_create`                                                                                                                                                             |
| [ ]   | Apple revocation `apple-bridge-device` DELETE                                | `revoke_apple_bridge_device` checks `connection_revoke` in 20260904150000. Verify the active definition. The separate allowed key `apple_bridge_revoke` does not establish usage. |
| [ ]   | Data Sources Google connection `google-oauth-start`, `google-oauth-callback` | AAL2 start, bound and single-use callback state. Do not infer a fresh challenge from an audit label.                                                                              |
| [ ]   | `google-connection-sync`                                                     | AAL2 user path                                                                                                                                                                    |
| [ ]   | `google-connection-sources`                                                  | AAL2 and `connection_scope_change`                                                                                                                                                |
| [ ]   | `google-connection-revoke`                                                   | AAL2 and `connection_revoke`                                                                                                                                                      |
| [ ]   | Test Gmail notification `notification-test`                                  | `gmail_test_notification` using a controlled recipient                                                                                                                            |
| [ ]   | Devices `device-register`                                                    | `worker_device_register`                                                                                                                                                          |
| [ ]   | Devices `device-revoke`                                                      | `worker_device_revoke`                                                                                                                                                            |
| [ ]   | Digital Estate `digital-scan-create`                                         | `digital_scan_create` including the resumed scan cookie                                                                                                                           |
| [ ]   | Digital Estate `digital-plan-approve`                                        | AAL2 and plan identity. Check actual freshness separately.                                                                                                                        |
| [ ]   | Finance `finance-control`                                                    | `finance_configure`                                                                                                                                                               |
| [ ]   | Finance `finance-import`                                                     | `finance_import`                                                                                                                                                                  |
| [ ]   | Career `github-career-sync`                                                  | `github_sync` via inline verification                                                                                                                                             |
| [ ]   | Automations `schedule-update`                                                | AAL2 and `schedule_update`                                                                                                                                                        |
| [ ]   | Personal `personal-profile`                                                  | AAL2 profile edits                                                                                                                                                                |
| [ ]   | Approvals `approval-decide`                                                  | AAL2 and applicable SQL freshness check                                                                                                                                           |
| [ ]   | On-demand `workflow-launch`, `workflow-cancel`                               | AAL2 for each operation                                                                                                                                                           |
| [ ]   | `agent-runtime-contracts`, `prompt-governance`                               | AAL2 for each user operation                                                                                                                                                      |
| [ ]   | Settings `onboarding-update`, `onboarding-accept`                            | Manifest declares user JWT. Verify checklist, TOTP state and actual assurance before relying on audit labels.                                                                     |

## Database and policy checks

- [ ] Check `is_allowed_aal2`, all affected RLS read and write policies, owner checks and grants, including the insert policy on `mfa_reauthentication_events`. Test owner with and without AAL2, different owner and anonymous caller. Use actual roles, never a service-only test as proof of browser access.
- [ ] Verify `create_mfa_action_gate` checks recent reauthentication (one minute in 20261014133817), action allowlist and owner. Verify `consume_mfa_action_gate`, Apple and Worker gate RPCs, `update_google_source_selection` and revocations. Test concurrent reuse and expiry.
- [ ] Test stale and fresh events for `decide_approval`, `add_model_pricing` (eight arguments in 20261106134300), and policy-dependent `record_canonical_action_policy_decision`, `claim_canonical_action_execution` and `load_canonical_action_execution_request`. Include the five-minute boundary wherever defined and verify rejected requests do not execute.
- [ ] Check `supabase/tests/rls.sql`, `supabase/tests/rpc_security.sql`, `supabase/functions/_shared/auth-assurance_test.ts`, web enrolment, challenge, factor selection, page job and probe tests. Exercise expired sessions and both desktop and mobile return flows.

## Repeatable inventory refresh

From the repository root run these read-only searches. Compare both the page job parser and inline verify handler with the SQL action list. Include new services and provider settings in the review.

```sh
git grep -niE 'aal[12]|mfa|totp|assurancelevel|reauthentication' -- apps packages supabase infrastructure
git grep -niE 'authMode.*(aal2|mfa)' -- supabase/functions/_shared/auth-manifest.json
git grep -niE 'action_key|mfaGateId|MFA_PAGE_JOBS' -- apps/web supabase/functions supabase/migrations
```

Use the following read-only queries in each authorised database to enumerate active checks. Attach the names to the ticket and test each returned operation or policy. Resolve differences between applied schema and source history before sign-off.

```sql
select schemaname, tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and concat_ws(' ', qual, with_check) ~* '(aal[12]|mfa|totp|reauthentication)'
order by tablename, policyname;

select p.oid::regprocedure as operation
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f'
  and concat_ws(' ', p.proname, p.prosrc) ~* '(aal[12]|mfa|totp|reauthentication)'
order by 1;
```
