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
