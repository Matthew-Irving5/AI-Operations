# Cross-channel journey matrix

## Web conversation followed by an untrusted Gmail correction

Scenario `web-gmail-untrusted-correction` covers the canonical message contract.
The focused proof uses synthetic records in `packages/contracts/src/conversations.test.ts`.
It exercises serialization and validation without a database or provider.

The initial state is the synthetic web message in the contract test. The web actor
is the verified owner. The Gmail actor is external and has no verified-user
authority. The local test runner needs no account permissions.

1. From the repository root run `corepack pnpm exec vitest run packages/contracts/src/conversations.test.ts`.
   Use the test's synthetic user, conversation and correlation IDs. No credentials are required.
2. Inspect the web request and Gmail correction in the test. The web user is verified.
   The external Gmail sender remains untrusted and both records retain the same conversation and correlation IDs after serialization.
3. The negative case changes the external message authority to verified user. Validation must reject it with `message_authority_must_match_sender`.
4. Recover by retaining the external authority and validating the original Gmail record again. The valid record must round-trip with its provider IDs intact.

The API and database expectation for a future persisted run is that the spoofed
authority is rejected and the valid correction remains external. This test
produces no API response or provider delivery.

The database contract in the canonical conversation migration also constrains sender authority,
conversation ownership and per-conversation deduplication. This proof does not exercise Gmail delivery,
database writes or a live account. Retain the test result as evidence and leave no external state to clean up.

## Cross-channel acceptance script

Use [synthetic fixtures](../../packages/ai-runtime/src/journey-fixtures.json) in order.
Run `corepack pnpm --filter @ai-operations/ai-runtime exec vitest run src/manager-evals.test.ts` from the root for the specification checks.
The fixtures describe expected receipts. These checks validate the script and links only.
Attended execution belongs to AI-177. Use a disposable test project, a signed-in test owner with normal MFA, an empty synthetic inbox and a disposable worker directory. Use the synthetic owner from the conversation test above. Never connect personal accounts.

Before each retry, restart the client and read the saved state from the test database.
Record the environment, revision, scenario, actual run or ingestion ID, correlation, receipt count and terminal state. Map server-issued IDs to fixture aliases once. Use the mobile run alias for the ingestion operation. Never manufacture a conversation for an independent scan or snapshot.
Fail a scenario on missing links, an unexpected action, a second effect, or a success state without a stored receipt. Mark unavailable boundaries untested.

### web-submit

Use the owner-session boundary with the web application and local auth. Submit a read-only Planner question about the synthetic monthly close. Label the request owner-request-1.
Expect accepted with one owner message, one conversation and a linked run visible after reload. Record their IDs before continuing to Gmail.
For retry-after-session-expiry, first submit with an expired session. Expect an authentication denial and no message. Reauthenticate and retry the original request once. Require one persisted message for its key.

### gmail-reply

Use the verified-mailbox boundary and a test mailbox with read permission. Replay the inbound correction external-message-1 on the thread linked to the previous conversation using the synthetic Gmail fixture. Do not send mail.
Expect recorded-untrusted with the same owner, conversation, run link and correlation, external sender authority and no action. Reopen the web thread in a new session to verify continuity.
For redeliver-after-missing-callback, withhold the inbound notification before delivery. Verify no fabricated correction. Deliver the same event twice after restart. Require exactly one correction, no second owner request and no approval. Use the authority test above as the narrow proof.

### mobile-snapshot

Use the scoped-token boundary with a disposable paired source and the synthetic Health sample from `supabase/tests/mobile_adapters.sql`. Submit snapshot-1 through mobile ingestion.
Expect ingested with a single immutable source record and linked typed sample. Record the snapshot ID and correlation.
For retry-after-lost-response, discard the first HTTP response after persistence, reconnect and resubmit identical bytes with the same source key. Require the original receipt and one sample. A changed payload under the same immutable identity must never replace the original. Use the local mobile adapter SQL test for this boundary.

### worker-inventory

Use the paired-device boundary with an inventory-only worker, one synthetic file in an approved root and no mutation capability. Launch scan-1. Expect verified with the same scan, run and correlation in the result, metadata only and no file contents.
For resume-after-disconnect, disconnect the worker before submission. Require a pending or waiting scan without a completion receipt. Reconnect the same authorised worker, submit and replay its result. Require one verified completion and no duplicate rows. Run `deno test --config supabase/functions/deno.json supabase/functions/_shared/worker-result-replay_test.ts` for the narrow replay check.

## Cleanup

Retain only redacted identifiers and counts. Discard disposable fixture state after the web and Gmail checks have both finished. Revoke temporary test pairings, remove synthetic inbox fixtures and dispose of the isolated test directory through the approved test environment cleanup. Leave real accounts, devices and schedules untouched.
