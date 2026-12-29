# AI-165 local disposable device

Use the local Supabase project configured in `supabase/config.toml` and a local test account with an `app_users` row. The helper connects only to the named local Docker database. It refuses remote Docker endpoints and never calls a hosted API. The fixture is an offline synthetic device with no usable worker credential. Existing device IDs are never updated.

From the repository root, substitute the local test account UUID for `USER_UUID`.

```powershell
corepack pnpm exec tsx infrastructure/scripts/ai165-local-device-fixture.ts prove USER_UUID
corepack pnpm exec tsx infrastructure/scripts/ai165-local-device-fixture.ts create USER_UUID
```

The proof executes the revoke RPC and checks its result, stored state and audit in a transaction that rolls back. Creation fails if the fixture ID already exists. Sign in as the same local account and open `/devices`. Locate **AI-165 disposable revocation fixture** and confirm its device ID is `16500000-0000-4000-8000-000000000001` before using Revoke and completing fresh MFA. A pass shows the confirmed revocation message and removes only this card after refresh. A failure leaves the card visible and reports the failure. Other devices must remain unchanged.

Remove the fixture after testing, including if the manual check was cancelled.

```powershell
corepack pnpm exec tsx infrastructure/scripts/ai165-local-device-fixture.ts remove USER_UUID
```

Removal matches the fixture ID, owner, label and synthetic public key. Audit events from a manual revoke remain in the local audit log. The helper cannot provision a staging or production device. Those environments require an operator-owned worker registration and pairing through the existing MFA flow.
