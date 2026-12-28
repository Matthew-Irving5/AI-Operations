import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { scopesForGoogleRole } from "./google-account-config.ts";
import { getGoogleMailboxAccessToken, GoogleSyncError } from "./google-sync.ts";

Deno.test("Google mailbox rejects wrong accounts and scopes before credential access", async () => {
  const base = {
    id: "11111111-1111-4111-8111-000000000001",
    account_role: "ai_operations_mailbox",
    environment: "production",
    account_label: "matthew.irving.ai@gmail.com",
    status: "connected",
    scopes: [...scopesForGoogleRole("ai_operations_mailbox")],
  };
  for (
    const connection of [
      { ...base, account_label: "other@example.test" },
      { ...base, account_role: "ai_operations_mailbox_staging" },
      { ...base, environment: "staging" },
      {
        ...base,
        scopes: [...base.scopes, "https://www.googleapis.com/auth/tasks"],
      },
      { ...base, scopes: base.scopes.slice(0, -1) },
    ]
  ) {
    const requests: string[] = [];
    const db = createClient("https://fixture.invalid", "fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input) => {
          requests.push(String(input));
          return Promise.resolve(Response.json(connection));
        },
      },
    });
    let providerCalls = 0;
    const error = await assertRejects(
      () =>
        getGoogleMailboxAccessToken(
          db,
          "ai_operations_mailbox",
          "production",
          () => {
            providerCalls++;
            return Promise.resolve(Response.json({}));
          },
        ),
      GoogleSyncError,
      "connection_unavailable",
    );
    assertEquals(error.message, "connection_unavailable");
    assertEquals(requests.length, 1);
    const url = new URL(requests[0]);
    assertEquals(url.pathname, "/rest/v1/connections");
    assertEquals(
      url.searchParams.get("account_role"),
      "eq.ai_operations_mailbox",
    );
    assertEquals(url.searchParams.get("environment"), "eq.production");
    assertEquals(providerCalls, 0);
  }
});
